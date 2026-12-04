//! The Browser panel's DevTools endpoint, as main's `cdp-proxy.cjs` and `browser-panel-pages.cjs` serve its webviews:
//! a loopback HTTP and WebSocket server behind a random token that answers like a browser started with
//! `--remote-debugging-port` (`/json/version`, `/json/list`, `/devtools/page/<id>`), offering only the panel's pages.
//!
//! Agents (`browser_*` tools), the phone's viewer and paired computers reach a page through it once the host knows
//! the endpoint: [`publication`] is main's `browser:panel-pages` request, and [`DISCOVERY_FILE`] keeps it in the app's
//! state folder. Chromium's own debugging port stays closed: like Electron's `webContents.debugger`, every message
//! goes through the engine's DevTools API ([`Bridge`]), so a client can't reach cookies, other targets or the
//! browser itself.
//!
//! The [`Bridge`] is the only thing the page host touches: it lists the pages, takes what the clients sent and hands
//! back what the pages said. The server's threads never call the engine.

mod server;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::{Value, json};

pub use server::Endpoint;

use super::Waker;

/// The file in the app's state folder that names the endpoint and its pages, written whenever either changes.
pub const DISCOVERY_FILE: &str = "browser-panel-pages.json";
/// Pages offered at once (`browsers.cjs` refuses more).
pub const MAX_PAGES: usize = 128;
/// The largest message a client may send (`MAX_MESSAGE`).
pub const MAX_MESSAGE: usize = 4 * 1024 * 1024;

/// A page the endpoint offers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageInfo {
    /// 32 uppercase hex characters, random for the page's life.
    pub id: String,
    /// The Chat whose panel shows it.
    pub chat: String,
    pub title: String,
    pub url: String,
}

/// What the endpoint tells a client.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Out {
    Text(String),
    Close(u16, &'static str),
}

struct Socket {
    page: String,
    tx: Sender<Out>,
}

#[derive(Default)]
struct Inner {
    pages: Vec<PageInfo>,
    outbox: Vec<(String, String)>,
    routes: HashMap<i64, (u64, Value)>,
    sockets: HashMap<u64, Socket>,
    viewports: HashMap<String, Option<(u32, u32)>>,
    next_id: i64,
    next_socket: u64,
}

/// Between the endpoint's threads and the page host.
pub struct Bridge {
    inner: Mutex<Inner>,
    wake: Waker,
}

impl Bridge {
    /// A bridge that calls `wake` whenever a client sent something for the host to pass on.
    pub fn new(wake: Waker) -> Arc<Bridge> {
        Arc::new(Bridge { inner: Mutex::default(), wake })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The pages offered now. A client of a page no longer listed is closed, as main's `proxy.drop` does.
    pub fn set_pages(&self, mut pages: Vec<PageInfo>) {
        pages.truncate(MAX_PAGES);
        let mut inner = self.lock();
        let gone: Vec<u64> =
            inner.sockets.iter().filter(|(_, socket)| !pages.iter().any(|page| page.id == socket.page)).map(|(id, _)| *id).collect();
        for id in &gone {
            if let Some(socket) = inner.sockets.remove(id) {
                drop(socket.tx.send(Out::Close(1001, "page closed")));
            }
        }
        inner.routes.retain(|_, (socket, _)| !gone.contains(socket));
        let live: HashSet<&str> = pages.iter().map(|page| page.id.as_str()).collect();
        inner.viewports.retain(|page, _| live.contains(page.as_str()));
        inner.pages = pages;
    }

    pub fn pages(&self) -> Vec<PageInfo> {
        self.lock().pages.clone()
    }

    /// The messages clients sent since the last call, each for its page, ready for the engine's DevTools API.
    pub fn take_outbox(&self) -> Vec<(String, String)> {
        std::mem::take(&mut self.lock().outbox)
    }

    /// The pages with a client attached: the host listens to their DevTools messages while this holds them.
    pub fn watched(&self) -> HashSet<String> {
        self.lock().sockets.values().map(|socket| socket.page.clone()).collect()
    }

    /// The viewport a viewer asked a page for (`Emulation.setDeviceMetricsOverride`), while one is attached: main
    /// sizes the panel's page to it instead of letting the client resize the page.
    pub fn viewport(&self, page: &str) -> Option<(u32, u32)> {
        self.lock().viewports.get(page).copied().flatten()
    }

    /// A message the engine sent for `page`: a reply goes to the client that asked, under its own id; an event goes
    /// to every client of the page.
    pub fn deliver(&self, page: &str, message: &[u8]) {
        let Ok(mut message) = serde_json::from_slice::<Value>(message) else { return };
        let mut inner = self.lock();
        if let Some(id) = message.get("id").and_then(Value::as_i64) {
            let Some((socket, asked)) = inner.routes.remove(&id) else { return };
            message["id"] = asked;
            if let Some(socket) = inner.sockets.get(&socket) {
                drop(socket.tx.send(Out::Text(message.to_string())));
            }
            return;
        }
        if message.get("sessionId").is_some() {
            return;
        }
        let Some(method) = message.get("method").and_then(Value::as_str) else { return };
        let event = json!({ "method": method, "params": message.get("params").cloned().unwrap_or_else(|| json!({})) }).to_string();
        for socket in inner.sockets.values().filter(|socket| socket.page == page) {
            drop(socket.tx.send(Out::Text(event.clone())));
        }
    }

    fn attach(&self, page: &str, tx: Sender<Out>) -> Option<u64> {
        let mut inner = self.lock();
        if !inner.pages.iter().any(|item| item.id == page) {
            return None;
        }
        inner.next_socket += 1;
        let id = inner.next_socket;
        inner.sockets.insert(id, Socket { page: page.to_owned(), tx });
        drop(inner);
        (self.wake)();
        Some(id)
    }

    fn detach(&self, socket: u64) {
        let mut inner = self.lock();
        let Some(gone) = inner.sockets.remove(&socket) else { return };
        inner.routes.retain(|_, (owner, _)| *owner != socket);
        if !inner.sockets.values().any(|other| other.page == gone.page) {
            inner.viewports.remove(&gone.page);
        }
        drop(inner);
        (self.wake)();
    }

    fn view(&self, socket: u64, viewport: Option<(u32, u32)>) {
        let mut inner = self.lock();
        if let Some(page) = inner.sockets.get(&socket).map(|socket| socket.page.clone()) {
            inner.viewports.insert(page, viewport);
        }
        drop(inner);
        (self.wake)();
    }

    fn forward(&self, socket: u64, asked: Value, method: &str, params: Value) {
        let mut inner = self.lock();
        let Some(page) = inner.sockets.get(&socket).map(|socket| socket.page.clone()) else { return };
        inner.next_id += 1;
        let id = inner.next_id;
        inner.routes.insert(id, (socket, asked));
        inner.outbox.push((page, json!({ "id": id, "method": method, "params": params }).to_string()));
        drop(inner);
        (self.wake)();
    }
}

/// Main's `browser:panel-pages` request for these pages at `endpoint`: what the host needs to offer them to agents,
/// the phone and paired computers. No pages means none, without an endpoint.
pub fn publication(endpoint: Option<&Endpoint>, pages: &[PageInfo]) -> Value {
    let list: Vec<Value> = pages
        .iter()
        .map(|page| {
            json!({
                "id": page.id,
                "chatId": page.chat,
                "title": page.title.chars().take(300).collect::<String>(),
                "url": page.url.chars().take(2048).collect::<String>(),
            })
        })
        .collect();
    match endpoint {
        Some(endpoint) if !list.is_empty() => json!({ "port": endpoint.port(), "prefix": endpoint.prefix(), "pages": list }),
        _ => json!({ "pages": [] }),
    }
}

/// Who hears each new publication besides the discovery file: the live window sends it to the host.
pub type Publisher = Box<dyn Fn(&Value) + Send + Sync>;

static PUBLISHER: Mutex<Option<Publisher>> = Mutex::new(None);

pub fn set_publisher(publisher: Publisher) {
    *PUBLISHER.lock().unwrap_or_else(PoisonError::into_inner) = Some(publisher);
}

/// Hands a new publication to the publisher, when one is set.
pub fn announce(publication: &Value) {
    if let Some(publisher) = PUBLISHER.lock().unwrap_or_else(PoisonError::into_inner).as_ref() {
        publisher(publication);
    }
}

/// Writes `publication` to the discovery file in `state`, readable by this user only.
pub fn write_discovery(state: &Path, publication: &Value) -> std::io::Result<()> {
    let path = state.join(DISCOVERY_FILE);
    crate::platform::write_json(&path, publication)?;
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))
}

/// `n` random bytes as lowercase hex, from the system's generator.
pub fn random_hex(n: usize) -> String {
    let mut bytes = vec![0u8; n];
    let filled = std::fs::File::open("/dev/urandom").and_then(|mut file| file.read_exact(&mut bytes));
    if filled.is_err() {
        let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
        for (i, byte) in bytes.iter_mut().enumerate() {
            *byte = (seed >> ((i % 16) * 8)) as u8 ^ (i as u8).wrapping_mul(151);
        }
    }
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A page id as main makes them: 16 random bytes in uppercase hex.
pub fn page_id() -> String {
    random_hex(16).to_ascii_uppercase()
}

fn safe_integer(value: &Value) -> bool {
    const MAX: i64 = (1 << 53) - 1;
    value.as_i64().is_some_and(|id| (-MAX..=MAX).contains(&id))
}

/// Why a client's message isn't passed on, in main's words; `None` passes it.
fn refusal(message: &Value) -> Option<String> {
    let method = message.get("method").and_then(Value::as_str).unwrap_or_default();
    if message.get("sessionId").is_some() {
        return Some("Sessions are not available on a Browser panel page.".to_owned());
    }
    let out_of_page = ["Target.", "Browser.", "SystemInfo.", "Tethering.", "Storage."].iter().any(|domain| method.starts_with(domain));
    let cookies = matches!(
        method,
        "Network.getCookies"
            | "Network.getAllCookies"
            | "Network.setCookie"
            | "Network.setCookies"
            | "Network.deleteCookies"
            | "Network.clearBrowserCookies"
    );
    (out_of_page || cookies).then(|| format!("{method} is not available on a Browser panel page."))
}
