//! Phone access on the local network for an isolated data directory, as `apps/daemon/src/lan-host.cjs` serves it:
//! `GET /v1/hello` names the host, `/v1/phone?id=<hostId>` upgrades to a WebSocket that carries the relay's phone
//! protocol, and the pairings are the Node daemon's own (`milagre_remote::node_profile`), so a phone Node paired
//! connects here without pairing again. Requests (`req`) are answered 503 and live sockets refused: this owner has
//! no HTTP bridge yet.
use crate::handler::DataLock;
use base64::{engine::general_purpose::STANDARD, Engine};
use milagre_remote::{
    admission::Source,
    channel::DesktopAccess,
    policy::{Limits, PolicyError, Session, TemporaryAuthority},
    Error as WireError,
};
use rand_core::OsRng;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{ErrorKind, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread::{self, JoinHandle},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tungstenite::{
    handshake::derive_accept_key,
    protocol::{Role, WebSocketConfig},
    Message, WebSocket,
};

const MAX_PHONES: usize = 16;
const MAX_PER_ADDRESS: usize = 4;
const MAX_CONNECTIONS: usize = 64;
const MAX_FRAME: usize = 4 * 1024 * 1024;
const MAX_HELLO: usize = 4 * 1024;
const MAX_HEAD: usize = 16 * 1024;
const MAX_ORIGINS: usize = 1024;
const MAX_ABANDONED: usize = 64;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
const HEADERS_TIMEOUT: Duration = Duration::from_secs(5);
const HELLO_TIMEOUT: Duration = Duration::from_secs(15);
const PING_INTERVAL: Duration = Duration::from_secs(30);
const NOT_FOUND: &[u8] =
    b"HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n";
const UNSERVED: &str =
    r#"{"v":1,"error":{"message":"This computer's Rust owner doesn't serve phone requests yet"}}"#;

/// The `--phone-lan ADDRESS` argument, taken out of `serve`'s arguments before they are parsed.
pub fn take_argument(args: Vec<String>) -> Result<(Vec<String>, Option<SocketAddr>), String> {
    let mut rest = Vec::with_capacity(args.len());
    let mut address = None;
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        let value = if arg == "--phone-lan" {
            Some(
                iter.next()
                    .ok_or("Option '--phone-lan <address>' argument missing")?,
            )
        } else {
            arg.strip_prefix("--phone-lan=").map(str::to_owned)
        };
        match value {
            Some(value) => {
                address = Some(
                    value
                        .parse::<SocketAddr>()
                        .map_err(|_| format!("Pass --phone-lan as host:port, not '{value}'"))?,
                );
            }
            None => rest.push(arg),
        }
    }
    Ok((rest, address))
}

/// A running LAN phone host. Closing it (or dropping it) stops the listener and drops every phone.
pub struct PhoneLan {
    address: SocketAddr,
    host_id: String,
    shared: Arc<Shared>,
    accept: Option<JoinHandle<()>>,
}

struct Shared {
    authority: Mutex<TemporaryAuthority>,
    data_lock: DataLock,
    host_id: String,
    stopping: AtomicBool,
    clock: AtomicU64,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    next: u64,
    connections: HashMap<u64, TcpStream>,
    workers: HashMap<u64, JoinHandle<()>>,
    phones: usize,
    per_address: HashMap<IpAddr, usize>,
    origins: HashMap<IpAddr, u64>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl PhoneLan {
    /// Serves the pairings Node keeps in `data_dir` on `bind`. Refused when phone access or its local network switch
    /// is off in that profile, or its pairing store can't be read.
    pub(crate) fn start(
        data_dir: &Path,
        data_lock: DataLock,
        bind: SocketAddr,
    ) -> Result<Self, String> {
        let authority = TemporaryAuthority::open_node_profile(
            data_dir,
            DesktopAccess::Disabled,
            Limits::default(),
            &mut OsRng,
        )
        .map_err(|error| format!("Phone access can't start: {error}"))?;
        let profile = authority
            .node_profile()
            .ok_or("Phone access can't start: no pairing store")?;
        if !profile.lan {
            return Err("Phone access on the local network is off for this data directory".into());
        }
        let host_id = profile.identity.host_id().to_owned();
        let listener =
            TcpListener::bind(bind).map_err(|error| format!("Can't listen on {bind}: {error}"))?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        let shared = Arc::new(Shared {
            authority: Mutex::new(authority),
            data_lock,
            host_id: host_id.clone(),
            stopping: AtomicBool::new(false),
            clock: AtomicU64::new(0),
            state: Mutex::new(State::default()),
        });
        let accepting = shared.clone();
        let accept = thread::Builder::new()
            .name("phone-lan".into())
            .spawn(move || accept_loop(&accepting, &listener))
            .map_err(|error| error.to_string())?;
        Ok(Self {
            address,
            host_id,
            shared,
            accept: Some(accept),
        })
    }

    pub fn address(&self) -> SocketAddr {
        self.address
    }

    pub fn host_id(&self) -> &str {
        &self.host_id
    }

    pub fn close(mut self) {
        self.stop();
    }

    fn stop(&mut self) {
        let Some(accept) = self.accept.take() else {
            return;
        };
        self.shared.stopping.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&wake_address(self.address), Duration::from_secs(1));
        let _ = accept.join();
        let workers: Vec<JoinHandle<()>> = {
            let mut state = locked(&self.shared.state);
            for stream in state.connections.values() {
                let _ = stream.shutdown(std::net::Shutdown::Both);
            }
            state.workers.drain().map(|(_, worker)| worker).collect()
        };
        for worker in workers {
            let _ = worker.join();
        }
    }
}

impl Drop for PhoneLan {
    fn drop(&mut self) {
        self.stop();
    }
}

fn wake_address(address: SocketAddr) -> SocketAddr {
    match address.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => SocketAddr::from(([127, 0, 0, 1], address.port())),
        IpAddr::V6(ip) if ip.is_unspecified() => {
            SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, address.port()))
        }
        _ => address,
    }
}

fn accept_loop(shared: &Arc<Shared>, listener: &TcpListener) {
    for stream in listener.incoming() {
        if shared.stopping.load(Ordering::SeqCst) {
            return;
        }
        let Ok(stream) = stream else { continue };
        let Ok(peer) = stream.peer_addr() else {
            continue;
        };
        let mut state = locked(&shared.state);
        state.workers.retain(|_, worker| !worker.is_finished());
        if state.connections.len() >= MAX_CONNECTIONS {
            continue;
        }
        let Ok(handle) = stream.try_clone() else {
            continue;
        };
        state.next += 1;
        let id = state.next;
        state.connections.insert(id, handle);
        let serving = shared.clone();
        let spawned = thread::Builder::new()
            .name("phone-lan-conn".into())
            .spawn(move || {
                serve(&serving, stream, peer.ip());
                locked(&serving.state).connections.remove(&id);
            });
        match spawned {
            Ok(worker) => {
                state.workers.insert(id, worker);
            }
            Err(_) => {
                state.connections.remove(&id);
            }
        }
    }
}

struct Head {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
    rest: Vec<u8>,
}

impl Head {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(known, _)| known == name)
            .map(|(_, value)| value.as_str())
    }

    fn lists(&self, name: &str, token: &str) -> bool {
        self.header(name).is_some_and(|value| {
            value
                .split(',')
                .any(|part| part.trim().eq_ignore_ascii_case(token))
        })
    }

    fn param(&self, name: &str) -> Option<String> {
        self.query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (decode(key) == name).then(|| decode(value))
        })
    }
}

fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = (bytes[i] == b'%')
            .then(|| bytes.get(i + 1..i + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        match (escaped, bytes[i]) {
            (Some(byte), _) => {
                out.push(byte);
                i += 2;
            }
            (None, b'+') => out.push(b' '),
            (None, byte) => out.push(byte),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn read_head(stream: &mut TcpStream) -> Option<Head> {
    stream.set_read_timeout(Some(HEADERS_TIMEOUT)).ok()?;
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 2048];
    let end = loop {
        if let Some(at) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break at;
        }
        if buffer.len() > MAX_HEAD {
            return None;
        }
        let count = stream.read(&mut chunk).ok()?;
        if count == 0 {
            return None;
        }
        buffer.extend_from_slice(&chunk[..count]);
    };
    let text = std::str::from_utf8(&buffer[..end]).ok()?;
    let mut lines = text.split("\r\n");
    let mut request = lines.next()?.split(' ');
    let method = request.next()?.to_owned();
    let target = request.next()?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let headers = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_owned()))
        .collect();
    Some(Head {
        method,
        path: path.to_owned(),
        query: query.to_owned(),
        headers,
        rest: buffer[end + 4..].to_vec(),
    })
}

fn serve(shared: &Shared, mut stream: TcpStream, ip: IpAddr) {
    let Some(head) = read_head(&mut stream) else {
        return;
    };
    if head.header("upgrade").is_none() {
        let response = if head.method == "GET" && head.path == "/v1/hello" {
            let body = json!({ "v": 1, "hostId": shared.host_id }).to_string();
            format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncache-control: no-store\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            )
            .into_bytes()
        } else {
            NOT_FOUND.to_vec()
        };
        let _ = stream.write_all(&response);
        return;
    }
    let Some(_phone) = admit(shared, &head, ip) else {
        let _ = stream.write_all(NOT_FOUND);
        return;
    };
    let Some(key) = head.header("sec-websocket-key") else {
        let _ = stream.write_all(NOT_FOUND);
        return;
    };
    let accepted = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n",
        derive_accept_key(key.as_bytes())
    );
    if stream.write_all(accepted.as_bytes()).is_err() {
        return;
    }
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_FRAME))
        .max_frame_size(Some(MAX_FRAME));
    let mut socket = WebSocket::from_partially_read(stream, head.rest, Role::Server, Some(config));
    let origin = origin_of(shared, ip);
    if let Some(session) = hello(shared, &mut socket, origin) {
        run(shared, &mut socket, session);
    }
    let _ = socket.close(None);
    let _ = socket.flush();
}

struct Phone<'a> {
    shared: &'a Shared,
    ip: IpAddr,
}

impl Drop for Phone<'_> {
    fn drop(&mut self) {
        let mut state = locked(&self.shared.state);
        state.phones -= 1;
        if let Some(count) = state.per_address.get_mut(&self.ip) {
            *count -= 1;
            if *count == 0 {
                state.per_address.remove(&self.ip);
            }
        }
    }
}

fn admit<'a>(shared: &'a Shared, head: &Head, ip: IpAddr) -> Option<Phone<'a>> {
    let upgrade = head.method == "GET"
        && head.path == "/v1/phone"
        && head.param("id").as_deref() == Some(shared.host_id.as_str())
        && head.lists("upgrade", "websocket")
        && head.lists("connection", "upgrade")
        && head.header("sec-websocket-version") == Some("13");
    if !upgrade {
        return None;
    }
    let mut state = locked(&shared.state);
    let here = state.per_address.get(&ip).copied().unwrap_or(0);
    if state.phones >= MAX_PHONES || here >= MAX_PER_ADDRESS {
        return None;
    }
    state.phones += 1;
    state.per_address.insert(ip, here + 1);
    Some(Phone { shared, ip })
}

fn origin_of(shared: &Shared, ip: IpAddr) -> u64 {
    let mut state = locked(&shared.state);
    let next = state.origins.len() as u64 + 1;
    match state.origins.get(&ip) {
        Some(origin) => *origin,
        None if state.origins.len() < MAX_ORIGINS => {
            state.origins.insert(ip, next);
            next
        }
        None => 0,
    }
}

impl Shared {
    fn now(&self) -> u64 {
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as u64)
            .unwrap_or(0);
        self.clock.fetch_max(wall, Ordering::SeqCst).max(wall)
    }

    fn owned(&self) -> bool {
        locked(&self.data_lock)
            .as_ref()
            .is_some_and(|guard| guard.verify().is_ok())
    }
}

enum Refusal {
    Code(Value),
    Close,
}

fn refusal(error: &PolicyError) -> Refusal {
    let code = |code: &str| Refusal::Code(json!({ "t": "error", "code": code }));
    match error {
        PolicyError::Protocol(WireError::BadToken) => code("bad-token"),
        PolicyError::Protocol(WireError::UnknownPhone) => code("unknown-phone"),
        PolicyError::Protocol(_) => code("bad-hello"),
        PolicyError::Denied => {
            Refusal::Code(json!({ "t": "error", "code": "bad-hello", "reason": "kind" }))
        }
        _ => Refusal::Close,
    }
}

fn hello(shared: &Shared, socket: &mut WebSocket<TcpStream>, origin: u64) -> Option<Session> {
    let _ = socket.get_ref().set_read_timeout(Some(HELLO_TIMEOUT));
    let bytes = loop {
        match socket.read().ok()? {
            Message::Binary(bytes) if bytes.len() > MAX_HELLO => return None,
            Message::Binary(bytes) => break bytes,
            Message::Text(_) => {
                let _ = socket.close(Some(tungstenite::protocol::CloseFrame {
                    code: 1003.into(),
                    reason: "".into(),
                }));
                return None;
            }
            Message::Close(_) => return None,
            _ => continue,
        }
    };
    let accepted = {
        let mut authority = locked(&shared.authority);
        if !shared.owned() {
            return None;
        }
        let now = shared.now();
        let _ = authority.expire(now);
        authority
            .begin(Source::Direct(origin), &bytes, now, &mut OsRng)
            .and_then(|ticket| authority.complete(ticket, || shared.now()))
    };
    match accepted {
        Ok(session) => {
            let reply = session.reply().ok()?.to_vec();
            socket.send(Message::Binary(reply.into())).ok()?;
            Some(session)
        }
        Err(error) => {
            if let Refusal::Code(message) = refusal(&error) {
                let mut frame = vec![0x04];
                frame.extend_from_slice(message.to_string().as_bytes());
                let _ = socket.send(Message::Binary(frame.into()));
            }
            None
        }
    }
}

fn run(shared: &Shared, socket: &mut WebSocket<TcpStream>, mut session: Session) {
    let _ = socket.get_ref().set_read_timeout(Some(PING_INTERVAL));
    let mut waiting = false;
    let mut abandoned = HashSet::new();
    loop {
        if session.is_revoked() {
            return;
        }
        let message = match socket.read() {
            Ok(message) => message,
            Err(tungstenite::Error::Io(error))
                if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) =>
            {
                if waiting || socket.send(Message::Ping(Vec::new().into())).is_err() {
                    return;
                }
                waiting = true;
                continue;
            }
            Err(_) => return,
        };
        waiting = false;
        let bytes = match message {
            Message::Binary(bytes) => bytes,
            Message::Text(_) => {
                let _ = socket.close(Some(tungstenite::protocol::CloseFrame {
                    code: 1003.into(),
                    reason: "".into(),
                }));
                return;
            }
            Message::Close(_) => return,
            _ => continue,
        };
        let Ok(plain) = session.open_encoded(&bytes) else {
            return;
        };
        {
            let mut authority = locked(&shared.authority);
            if !shared.owned() {
                return;
            }
            authority.heard(&mut session, shared.now());
        }
        let Some(reply) = answer(&plain, &mut abandoned) else {
            return;
        };
        if let Some(reply) = reply {
            let Ok(sealed) = session.seal_encoded(reply.to_string().as_bytes()) else {
                return;
            };
            if socket.send(Message::Binary(sealed.into())).is_err() {
                return;
            }
        }
    }
}

fn safe_id(value: Option<&Value>) -> Option<&Value> {
    let value = value?;
    let number = value.as_f64()?;
    (number.fract() == 0.0 && number.abs() <= MAX_SAFE_INTEGER).then_some(value)
}

fn answer(plain: &[u8], abandoned: &mut HashSet<String>) -> Option<Option<Value>> {
    let message: Value = serde_json::from_slice(plain).ok()?;
    let message = message.as_object()?;
    match message.get("t").and_then(Value::as_str)? {
        "ping" => Some(Some(json!({ "t": "pong" }))),
        "req" => {
            let id = safe_id(message.get("id"))?;
            message.get("chunk")?.as_str()?;
            let more = message.get("more")?.as_bool()?;
            let key = id.to_string();
            if more {
                if !abandoned.contains(&key) && abandoned.len() >= MAX_ABANDONED {
                    return None;
                }
                abandoned.insert(key);
                return Some(None);
            }
            abandoned.remove(&key);
            Some(Some(json!({
                "t": "res",
                "id": id,
                "status": 503,
                "headers": { "content-type": "application/json" },
                "chunk": STANDARD.encode(UNSERVED),
                "more": false,
            })))
        }
        "live-open" => Some(Some(
            json!({ "t": "live-close", "id": message.get("id"), "code": 1011 }),
        )),
        "live" | "live-close" => Some(None),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_phone_lan_argument() {
        let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        let (rest, address) = take_argument(args(&[
            "serve",
            "--phone-lan",
            "127.0.0.1:0",
            "--data-dir",
            "/d",
        ]))
        .unwrap();
        assert_eq!(rest, args(&["serve", "--data-dir", "/d"]));
        assert_eq!(address, Some("127.0.0.1:0".parse().unwrap()));
        let (_, address) = take_argument(args(&["--phone-lan=[::1]:8798"])).unwrap();
        assert_eq!(address, Some("[::1]:8798".parse().unwrap()));
        assert!(take_argument(args(&["--phone-lan", "nowhere"])).is_err());
        assert!(take_argument(args(&["--phone-lan"])).is_err());
    }

    #[test]
    fn decodes_query_values_as_url_search_params_do() {
        assert_eq!(decode("a%2Bb+c"), "a+b c");
        assert_eq!(decode("100%"), "100%");
        assert_eq!(decode("%zz"), "%zz");
        assert_eq!(decode("%4"), "%4");
    }

    #[test]
    fn answers_pings_and_refuses_requests() {
        let mut abandoned = HashSet::new();
        assert_eq!(
            answer(br#"{"t":"ping"}"#, &mut abandoned),
            Some(Some(json!({ "t": "pong" })))
        );
        assert_eq!(
            answer(
                br#"{"t":"req","id":7,"chunk":"","more":true}"#,
                &mut abandoned
            ),
            Some(None)
        );
        let reply = answer(
            br#"{"t":"req","id":7,"chunk":"","more":false}"#,
            &mut abandoned,
        )
        .unwrap()
        .unwrap();
        assert_eq!(reply["status"], 503);
        assert!(abandoned.is_empty());
        assert_eq!(
            answer(
                br#"{"t":"req","id":1.5,"chunk":"","more":false}"#,
                &mut abandoned
            ),
            None
        );
        assert_eq!(answer(br#"{"t":"nope"}"#, &mut abandoned), None);
        assert_eq!(answer(b"[]", &mut abandoned), None);
    }
}
