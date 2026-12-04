//! The endpoint's loopback server: plain threads, one per connection, as small as main's `http` + `ws` pair.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use tungstenite::protocol::frame::coding::CloseCode;
use tungstenite::protocol::{CloseFrame, Role, WebSocketConfig};
use tungstenite::{Message, WebSocket};

use super::{Bridge, MAX_MESSAGE, Out, random_hex, refusal, safe_integer};

const MAX_HEAD: usize = 16 * 1024;
const MAX_FILE: u64 = 4 * 1024 * 1024 * 1024;
/// How long a client's socket waits for a message before passing on what the pages said.
const TICK: Duration = Duration::from_millis(10);

struct Shared {
    bridge: Arc<Bridge>,
    port: u16,
    prefix: String,
    browser_id: String,
    product: String,
    stop: AtomicBool,
    uploads: Mutex<Option<PathBuf>>,
}

/// A running endpoint. Dropping it stops the server, closes its clients and deletes what they uploaded.
pub struct Endpoint {
    shared: Arc<Shared>,
}

impl Endpoint {
    /// Listens on a free loopback port, answering as `product`.
    pub fn start(bridge: Arc<Bridge>, product: &str) -> io::Result<Endpoint> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let token = random_hex(24);
        let id = random_hex(16);
        let browser_id = format!("{}-{}-{}-{}-{}", &id[..8], &id[8..12], &id[12..16], &id[16..20], &id[20..]);
        let shared = Arc::new(Shared {
            bridge,
            port,
            prefix: format!("/{token}"),
            browser_id,
            product: product.to_owned(),
            stop: AtomicBool::new(false),
            uploads: Mutex::new(None),
        });
        let serving = shared.clone();
        std::thread::Builder::new().name("browser-devtools".into()).spawn(move || {
            for stream in listener.incoming() {
                if serving.stop.load(Ordering::Relaxed) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let shared = serving.clone();
                drop(std::thread::Builder::new().name("browser-devtools-client".into()).spawn(move || handle(&shared, stream)));
            }
        })?;
        Ok(Endpoint { shared })
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    /// `/<token>`: every path starts with it.
    pub fn prefix(&self) -> String {
        self.shared.prefix.clone()
    }

    /// `http://127.0.0.1:<port>/<token>`, what a client puts before `/json/version`.
    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}{}", self.shared.port, self.shared.prefix)
    }
}

impl Drop for Endpoint {
    fn drop(&mut self) {
        self.shared.stop.store(true, Ordering::Relaxed);
        drop(TcpStream::connect(("127.0.0.1", self.shared.port)));
        self.shared.bridge.set_pages(Vec::new());
        if let Some(folder) = self.shared.uploads.lock().unwrap_or_else(PoisonError::into_inner).take() {
            drop(std::fs::remove_dir_all(folder));
        }
    }
}

struct Head {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    rest: Vec<u8>,
}

fn read_head(stream: &mut TcpStream) -> Option<Head> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let end = loop {
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break end;
        }
        if buf.len() > MAX_HEAD {
            return None;
        }
        let n = stream.read(&mut chunk).ok().filter(|n| *n > 0)?;
        buf.extend_from_slice(&chunk[..n]);
    };
    let text = std::str::from_utf8(&buf[..end]).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, path) = (first.next()?.to_owned(), first.next()?.to_owned());
    let headers =
        lines.filter_map(|line| line.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned())).collect();
    Some(Head { method, path, headers, rest: buf[end + 4..].to_vec() })
}

fn from_loopback(host: Option<&String>) -> bool {
    host.and_then(|host| host.strip_prefix("127.0.0.1:"))
        .is_some_and(|port| (1..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit()))
}

fn respond(stream: &mut TcpStream, status: u16, value: &Value) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        413 => "Payload Too Large",
        _ => "Internal Server Error",
    };
    let body = value.to_string();
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: application/json; charset=utf-8\r\ncache-control: no-store\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    );
    drop(stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(body.as_bytes())));
}

fn forbid_upgrade(stream: &mut TcpStream) {
    drop(stream.write_all(b"HTTP/1.1 403 Forbidden\r\n\r\n"));
    drop(stream.shutdown(Shutdown::Both));
}

fn handle(shared: &Arc<Shared>, mut stream: TcpStream) {
    drop(stream.set_read_timeout(Some(Duration::from_secs(10))));
    let Some(head) = read_head(&mut stream) else { return };
    let loopback = from_loopback(head.headers.get("host"));
    let origin = head.headers.contains_key("origin");
    let prefix = shared.prefix.as_str();
    if head.headers.get("upgrade").is_some_and(|value| value.eq_ignore_ascii_case("websocket")) {
        let page = head.path.strip_prefix(prefix).and_then(|rest| rest.strip_prefix("/devtools/page/")).filter(|id| page_shaped(id));
        let key = head.headers.get("sec-websocket-key");
        match (page, key) {
            (Some(page), Some(key)) if loopback && !origin => upgrade(shared, stream, page, key),
            _ => forbid_upgrade(&mut stream),
        }
        return;
    }
    if !loopback {
        return respond(&mut stream, 403, &json!({ "error": "forbidden" }));
    }
    if head.method == "PUT"
        && !origin
        && let Some(name) = head.path.strip_prefix(prefix).and_then(|rest| rest.strip_prefix("/files/"))
    {
        let (status, value) = receive(shared, &mut stream, &head, name);
        return respond(&mut stream, status, &value);
    }
    if head.method != "GET" {
        return respond(&mut stream, 403, &json!({ "error": "forbidden" }));
    }
    let host = format!("127.0.0.1:{}", shared.port);
    let path = head.path.strip_prefix(prefix);
    match path {
        Some("/json/version") => respond(
            &mut stream,
            200,
            &json!({
                "Browser": shared.product,
                "Protocol-Version": "1.3",
                "webSocketDebuggerUrl": format!("ws://{host}{prefix}/devtools/browser/{}", shared.browser_id),
            }),
        ),
        Some("/json/list" | "/json") => {
            let pages: Vec<Value> = shared
                .bridge
                .pages()
                .into_iter()
                .map(|page| {
                    json!({
                        "id": page.id,
                        "type": "page",
                        "title": page.title,
                        "url": page.url,
                        "webSocketDebuggerUrl": format!("ws://{host}{prefix}/devtools/page/{}", page.id),
                    })
                })
                .collect();
            respond(&mut stream, 200, &Value::Array(pages));
        }
        _ => respond(&mut stream, 404, &json!({ "error": "not found" })),
    }
}

fn page_shaped(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b))
}

fn upgrade(shared: &Arc<Shared>, mut stream: TcpStream, page: &str, key: &str) {
    let (tx, rx) = channel();
    let Some(socket) = shared.bridge.attach(page, tx) else { return forbid_upgrade(&mut stream) };
    let accept = tungstenite::handshake::derive_accept_key(key.as_bytes());
    let answer =
        format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n");
    if stream.write_all(answer.as_bytes()).is_err() || stream.set_read_timeout(Some(TICK)).is_err() {
        return shared.bridge.detach(socket);
    }
    let config = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    let ws = WebSocket::from_raw_socket(stream, Role::Server, Some(config));
    serve(shared, ws, socket, &rx);
    shared.bridge.detach(socket);
}

fn serve(shared: &Shared, mut ws: WebSocket<TcpStream>, socket: u64, rx: &Receiver<Out>) {
    loop {
        if shared.stop.load(Ordering::Relaxed) {
            drop(ws.close(Some(CloseFrame { code: CloseCode::Away, reason: "closing".into() })));
            drop(ws.flush());
            return;
        }
        for out in rx.try_iter() {
            let sent = match out {
                Out::Text(text) => ws.write(Message::text(text)),
                Out::Close(code, reason) => ws.close(Some(CloseFrame { code: CloseCode::from(code), reason: reason.into() })),
            };
            if sent.is_err() {
                return;
            }
        }
        match ws.flush() {
            Ok(()) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
        match ws.read() {
            Ok(Message::Text(text)) => {
                if let Some(reply) = take(shared, socket, text.as_str()) {
                    drop(ws.write(Message::text(reply)));
                }
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
    }
}

/// One client message: refused, answered here, or passed to the page. Returns the reply to send at once.
fn take(shared: &Shared, socket: u64, text: &str) -> Option<String> {
    let message: Value = serde_json::from_str(text).ok()?;
    let id = message.get("id").filter(|id| safe_integer(id))?.clone();
    let method = message.get("method").and_then(Value::as_str)?.to_owned();
    if let Some(reason) = refusal(&message) {
        return Some(json!({ "id": id, "error": { "code": -32601, "message": reason } }).to_string());
    }
    let params = message.get("params").filter(|params| params.is_object()).cloned().unwrap_or_else(|| json!({}));
    match method.as_str() {
        "Emulation.setDeviceMetricsOverride" => {
            let size = |key: &str| params.get(key).and_then(Value::as_u64).and_then(|v| u32::try_from(v).ok());
            shared.bridge.view(socket, size("width").zip(size("height")));
            Some(json!({ "id": id, "result": {} }).to_string())
        }
        "Emulation.clearDeviceMetricsOverride" => {
            shared.bridge.view(socket, None);
            Some(json!({ "id": id, "result": {} }).to_string())
        }
        _ => {
            shared.bridge.forward(socket, id, &method, params);
            None
        }
    }
}

fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn upload_folder(shared: &Shared) -> io::Result<PathBuf> {
    use std::os::unix::fs::DirBuilderExt;
    let mut slot = shared.uploads.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(folder) = slot.as_ref() {
        return Ok(folder.clone());
    }
    let folder = std::env::temp_dir().join(format!("milagre-browser-uploads-{}", random_hex(6)));
    std::fs::DirBuilder::new().mode(0o700).create(&folder)?;
    *slot = Some(folder.clone());
    Ok(folder)
}

/// `PUT <prefix>/files/<name>`: a file another computer sends for a page here to upload (`browser_upload`).
fn receive(shared: &Shared, stream: &mut TcpStream, head: &Head, name: &str) -> (u16, Value) {
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    let Some(size) = head.headers.get("content-length").and_then(|v| v.parse::<u64>().ok()).filter(|size| *size <= MAX_FILE) else {
        return (413, json!({ "error": "too large" }));
    };
    let name = percent_decode(name).unwrap_or_default();
    let named = (1..=200).contains(&name.chars().count()) && !name.contains(['/', '\\', '\0']);
    if !named || name == "." || name == ".." {
        return (400, json!({ "error": "bad file name" }));
    }
    let folder = match upload_folder(shared).map(|root| root.join(random_hex(8))) {
        Ok(folder) => folder,
        Err(error) => return (500, json!({ "error": error.to_string() })),
    };
    if let Err(error) = std::fs::DirBuilder::new().mode(0o700).create(&folder) {
        return (500, json!({ "error": error.to_string() }));
    }
    let file = folder.join(&name);
    let written = (|| -> io::Result<()> {
        let mut out = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&file)?;
        let first = head.rest.len().min(usize::try_from(size).unwrap_or(usize::MAX));
        out.write_all(&head.rest[..first])?;
        let left = size - first as u64;
        let copied = io::copy(&mut Read::by_ref(stream).take(left), &mut out)?;
        if copied != left {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "The upload ended early."));
        }
        Ok(())
    })();
    match written {
        Ok(()) => (200, json!({ "path": file })),
        Err(error) => {
            drop(std::fs::remove_dir_all(&folder));
            (400, json!({ "error": error.to_string() }))
        }
    }
}
