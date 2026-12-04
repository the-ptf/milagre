use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use tungstenite::Message;
use tungstenite::stream::MaybeTlsStream;

use super::*;

const PAGE: &str = "0123456789ABCDEF0123456789ABCDEF";
const OTHER: &str = "FEDCBA9876543210FEDCBA9876543210";

fn page(id: &str, chat: &str) -> PageInfo {
    PageInfo { id: id.into(), chat: chat.into(), title: "Vite App".into(), url: "http://localhost:5173/".into() }
}

fn started() -> (Arc<Bridge>, Endpoint, Arc<AtomicUsize>) {
    let woken = Arc::new(AtomicUsize::new(0));
    let counter = woken.clone();
    let bridge = Bridge::new(Arc::new(move || {
        counter.fetch_add(1, Ordering::Relaxed);
    }));
    bridge.set_pages(vec![page(PAGE, "/fixture/app:chat-1"), page(OTHER, "/fixture/app:chat-2")]);
    let endpoint = Endpoint::start(bridge.clone(), "Milagre Browser panel (test)").unwrap();
    (bridge, endpoint, woken)
}

fn http(endpoint: &Endpoint, method: &str, path: &str, extra: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", endpoint.port())).unwrap();
    let host = format!("127.0.0.1:{}", endpoint.port());
    write!(stream, "{method} {path} HTTP/1.1\r\nhost: {host}\r\n{extra}\r\n").unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    let status = answer.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let body = answer.split_once("\r\n\r\n").map(|(_, body)| body.to_owned()).unwrap_or_default();
    (status, body)
}

type Client = tungstenite::WebSocket<MaybeTlsStream<TcpStream>>;

fn connect(endpoint: &Endpoint, page: &str) -> Client {
    let url = format!("ws://127.0.0.1:{}{}/devtools/page/{page}", endpoint.port(), endpoint.prefix());
    let (client, _) = tungstenite::connect(url).unwrap();
    if let MaybeTlsStream::Plain(stream) = client.get_ref() {
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    }
    client
}

fn receive(client: &mut Client) -> Value {
    loop {
        match client.read().unwrap() {
            Message::Text(text) => return serde_json::from_str(text.as_str()).unwrap(),
            Message::Close(frame) => return json!({ "closed": frame.map(|f| u16::from(f.code)) }),
            _ => {}
        }
    }
}

fn wait_for<T>(mut probe: impl FnMut() -> Option<T>) -> T {
    let start = Instant::now();
    loop {
        if let Some(value) = probe() {
            return value;
        }
        assert!(start.elapsed() < Duration::from_secs(5), "timed out");
        std::thread::yield_now();
    }
}

#[test]
fn it_answers_like_a_debugging_port_behind_its_token() {
    let (_bridge, endpoint, _) = started();
    let prefix = endpoint.prefix();
    assert!(prefix.len() == 49 && prefix[1..].bytes().all(|b| b.is_ascii_hexdigit()), "main's /<48 hex> prefix");

    let (status, body) = http(&endpoint, "GET", &format!("{prefix}/json/version"), "");
    assert_eq!(status, 200);
    let version: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(version["Protocol-Version"], "1.3");
    assert_eq!(version["Browser"], "Milagre Browser panel (test)");
    let browser = version["webSocketDebuggerUrl"].as_str().unwrap();
    assert!(browser.starts_with(&format!("ws://127.0.0.1:{}{prefix}/devtools/browser/", endpoint.port())));

    let (status, body) = http(&endpoint, "GET", &format!("{prefix}/json/list"), "");
    assert_eq!(status, 200);
    let list: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 2);
    assert_eq!(list[0]["id"], PAGE);
    assert_eq!(list[0]["type"], "page");
    assert_eq!(list[0]["webSocketDebuggerUrl"], format!("ws://127.0.0.1:{}{prefix}/devtools/page/{PAGE}", endpoint.port()));
    assert_eq!(http(&endpoint, "GET", &format!("{prefix}/json"), "").0, 200);

    assert_eq!(http(&endpoint, "GET", "/json/version", "").0, 404, "nothing without the token");
    assert_eq!(http(&endpoint, "POST", &format!("{prefix}/json/version"), "").0, 403);
    let mut stream = TcpStream::connect(("127.0.0.1", endpoint.port())).unwrap();
    write!(stream, "GET {prefix}/json/version HTTP/1.1\r\nhost: evil.example:{}\r\n\r\n", endpoint.port()).unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    assert!(answer.starts_with("HTTP/1.1 403"), "a page in a browser can't rebind its way in");
}

#[test]
fn a_client_drives_its_page_through_the_bridge_under_its_own_ids() {
    let (bridge, endpoint, woken) = started();
    let mut client = connect(&endpoint, PAGE);
    assert_eq!(bridge.watched(), HashSet::from([PAGE.to_owned()]));
    let before = woken.load(Ordering::Relaxed);

    client.send(Message::text(r#"{"id":7,"method":"Runtime.evaluate","params":{"expression":"1+1"}}"#)).unwrap();
    let (target, sent) = wait_for(|| bridge.take_outbox().pop());
    assert!(woken.load(Ordering::Relaxed) > before, "the host is woken to pass it on");
    assert_eq!(target, PAGE);
    let sent: Value = serde_json::from_str(&sent).unwrap();
    assert_eq!(sent["method"], "Runtime.evaluate");
    assert_eq!(sent["params"]["expression"], "1+1");
    let engine_id = sent["id"].as_i64().unwrap();

    bridge.deliver(PAGE, br#"{"method":"Page.frameNavigated","params":{"frame":{"id":"x"}}}"#);
    assert_eq!(receive(&mut client), json!({ "method": "Page.frameNavigated", "params": { "frame": { "id": "x" } } }));
    bridge.deliver(PAGE, br#"{"method":"Runtime.consoleAPICalled","params":{},"sessionId":"S"}"#);
    bridge.deliver(OTHER, br#"{"method":"Page.loadEventFired","params":{}}"#);
    bridge.deliver(PAGE, format!(r#"{{"id":{engine_id},"result":{{"result":{{"type":"number","value":2}}}}}}"#).as_bytes());
    assert_eq!(
        receive(&mut client),
        json!({ "id": 7, "result": { "result": { "type": "number", "value": 2 } } }),
        "no child-session or other-page news first"
    );

    drop(client);
    wait_for(|| bridge.watched().is_empty().then_some(()));
}

#[test]
fn what_reaches_past_the_page_is_refused_as_main_refuses_it() {
    let (bridge, endpoint, _) = started();
    let mut client = connect(&endpoint, PAGE);
    for (id, method) in [(1, "Network.getAllCookies"), (2, "Target.getTargets"), (3, "Browser.close"), (4, "Storage.clearDataForOrigin")] {
        client.send(Message::text(json!({ "id": id, "method": method }).to_string())).unwrap();
        let reply = receive(&mut client);
        assert_eq!(reply["id"], id);
        assert_eq!(reply["error"]["code"], -32601);
        assert_eq!(reply["error"]["message"], format!("{method} is not available on a Browser panel page."));
    }
    client.send(Message::text(r#"{"id":5,"method":"Runtime.enable","sessionId":"abc"}"#)).unwrap();
    assert_eq!(receive(&mut client)["error"]["message"], "Sessions are not available on a Browser panel page.");

    client.send(Message::text(r#"{"id":6,"method":"Emulation.setDeviceMetricsOverride","params":{"width":390,"height":844}}"#)).unwrap();
    assert_eq!(receive(&mut client), json!({ "id": 6, "result": {} }));
    assert_eq!(bridge.viewport(PAGE), Some((390, 844)), "the viewer sizes the panel's page instead of resizing it itself");
    client.send(Message::text(r#"{"id":"x","method":"Runtime.enable"}"#)).unwrap();
    client.send(Message::text(r#"{"id":8,"method":"Emulation.clearDeviceMetricsOverride"}"#)).unwrap();
    assert_eq!(receive(&mut client), json!({ "id": 8, "result": {} }));
    assert_eq!(bridge.viewport(PAGE), None);
    assert!(bridge.take_outbox().is_empty(), "nothing refused or answered here reaches the page");
}

#[test]
fn a_closed_page_closes_its_clients_and_unknown_pages_are_refused() {
    let (bridge, endpoint, _) = started();
    let mut client = connect(&endpoint, OTHER);
    bridge.set_pages(vec![page(PAGE, "/fixture/app:chat-1")]);
    assert_eq!(receive(&mut client), json!({ "closed": 1001 }));
    let url = format!("ws://127.0.0.1:{}{}/devtools/page/{OTHER}", endpoint.port(), endpoint.prefix());
    assert!(tungstenite::connect(url).is_err());
    let url = format!("ws://127.0.0.1:{}/devtools/page/{PAGE}", endpoint.port());
    assert!(tungstenite::connect(url).is_err(), "no token, no page");
}

#[test]
fn another_computer_can_hand_a_page_a_file() {
    let (_bridge, endpoint, _) = started();
    let body = "a,b\n1,2\n";
    let mut stream = TcpStream::connect(("127.0.0.1", endpoint.port())).unwrap();
    write!(
        stream,
        "PUT {}/files/report%20one.csv HTTP/1.1\r\nhost: 127.0.0.1:{}\r\ncontent-length: {}\r\n\r\n{body}",
        endpoint.prefix(),
        endpoint.port(),
        body.len()
    )
    .unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    let reply: Value = serde_json::from_str(answer.split_once("\r\n\r\n").unwrap().1).unwrap();
    let path = std::path::PathBuf::from(reply["path"].as_str().unwrap());
    assert_eq!(path.file_name().unwrap(), "report one.csv");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), body);
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    let (status, _) = http(&endpoint, "PUT", &format!("{}/files/..", endpoint.prefix()), "content-length: 0\r\n");
    assert_eq!(status, 400);
    drop(endpoint);
    assert!(!path.exists(), "uploads go with the endpoint");
}

#[test]
fn the_publication_is_mains_panel_pages_request() {
    let (bridge, endpoint, _) = started();
    let published = publication(Some(&endpoint), &bridge.pages());
    assert_eq!(published["port"], endpoint.port());
    assert_eq!(published["prefix"], endpoint.prefix());
    assert_eq!(
        published["pages"][0],
        json!({ "id": PAGE, "chatId": "/fixture/app:chat-1", "title": "Vite App", "url": "http://localhost:5173/" })
    );
    assert_eq!(publication(Some(&endpoint), &[]), json!({ "pages": [] }));
    assert_eq!(publication(None, &bridge.pages()), json!({ "pages": [] }));

    let state = std::env::temp_dir().join(format!("milagre-rune-cdp-{}", std::process::id()));
    write_discovery(&state, &published).unwrap();
    let file = state.join(DISCOVERY_FILE);
    let read: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(read, published);
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
    drop(std::fs::remove_dir_all(state));
    let id = page_id();
    assert!(id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase()));
    assert_ne!(id, page_id());
}
