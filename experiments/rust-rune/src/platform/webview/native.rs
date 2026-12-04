//! The native host: one WKWebView per page through `wry`, a child of the window's content view.
//!
//! A page is locked down as main's `browser-guests.cjs` locks its `<webview>`s: only http(s) and the blank page
//! load, `mailto:` goes to the system, a new window becomes a tab, and ⌘L, ⌘R and ⌘W come back to the window.
//! WebKit reports neither a failed load nor in-page history changes, so [`NativeHost::drain`] reads each page's
//! address, loading flag and history and reports what changed, and a load that stops without committing is
//! classified by trying the address itself (main's "Nothing is answering at …" and "… could not be found").

use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::HashMap;
use std::net::{TcpStream, ToSocketAddrs};
use std::rc::Rc;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use objc2::msg_send;
use objc2::runtime::AnyObject;
use wry::dpi::{LogicalPosition, LogicalSize};
use wry::http::{Request, Response, header};
use wry::{
    NewWindowResponse, PageLoadEvent, ProxyConfig, ProxyEndpoint, Rect, WebView, WebViewBuilder, WebViewBuilderExtDarwin, WebViewExtDarwin,
    WebViewExtMacOS,
};

use super::{Host, PageCommand, PageEvent, PageKey, Session, WebSource, WebSpec};
use crate::workspace::panel::browser::address::{host_label, is_page_url};

/// The custom protocol agent-written pages load from.
pub const ARTIFACT_SCHEME: &str = "milagre-artifact";
/// `ARTIFACT_CSP` (`shared/artifact-document.mjs`): inline scripts and styles, https assets, nothing else.
pub const ARTIFACT_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; form-action 'none'; base-uri 'none'";

/// Hands ⌘L, ⌘R and ⌘W back to the window, as the guest's `before-input-event` does.
const KEYS_SCRIPT: &str = r#"addEventListener("keydown", (e) => {
  if (!e.metaKey || e.altKey || e.shiftKey || e.ctrlKey) return;
  const key = e.key.toLowerCase();
  if (key !== "l" && key !== "r" && key !== "w") return;
  e.preventDefault();
  e.stopPropagation();
  window.ipc.postMessage(JSON.stringify({ t: "key", key }));
}, true);"#;

type Inbox = Rc<RefCell<Vec<PageEvent>>>;
/// Wakes the app so its poll drains the pages' news; callable from any thread.
pub type Waker = Arc<dyn Fn() + Send + Sync>;

struct Page {
    view: WebView,
    applied: WebSpec,
    /// What the last read of the view said: address, loading, back, forward.
    reported: (String, bool, bool, bool),
    /// A load was asked for and no page has committed since.
    pending: Option<String>,
    committed: Rc<RefCell<bool>>,
    html: Arc<Mutex<String>>,
}

/// The pages of the app's window.
pub struct NativeHost {
    pages: HashMap<String, Page>,
    inbox: Inbox,
    wake: Waker,
    failures: (Sender<PageEvent>, Receiver<PageEvent>),
}

impl NativeHost {
    pub fn new(wake: Waker) -> NativeHost {
        NativeHost { pages: HashMap::new(), inbox: Rc::default(), wake, failures: channel() }
    }

    fn create(&self, spec: &WebSpec) -> Option<Page> {
        let mut built = None;
        crate::platform::window::with(|window| {
            built = window.with_raw_handle(|handle| self.build(spec, &handle)).ok().flatten();
        });
        built
    }

    fn build(&self, spec: &WebSpec, handle: &rune::raw_window_handle::WindowHandle<'_>) -> Option<Page> {
        let id = spec.id.clone();
        let committed = Rc::new(RefCell::new(false));
        let html = Arc::new(Mutex::new(String::new()));
        let event = {
            let (inbox, wake) = (self.inbox.clone(), self.wake.clone());
            move |e: PageEvent| {
                inbox.borrow_mut().push(e);
                wake();
            }
        };
        let event = Rc::new(event);
        let mut builder = WebViewBuilder::new()
            .with_id(&spec.id)
            .with_bounds(rect(spec.rect))
            .with_visible(spec.visible)
            .with_accept_first_mouse(true)
            .with_back_forward_navigation_gestures(true)
            .with_clipboard(true)
            .with_initialization_script_for_main_only(KEYS_SCRIPT, true)
            .with_navigation_handler({
                let event = event.clone();
                move |url| {
                    if is_page_url(&url) || url.starts_with(ARTIFACT_SCHEME) {
                        return true;
                    }
                    if url.to_ascii_lowercase().starts_with("mailto:") {
                        event(PageEvent::External { url });
                    }
                    false
                }
            })
            .with_new_window_req_handler({
                let (event, id) = (event.clone(), id.clone());
                move |url, _| {
                    if is_page_url(&url) && url != "about:blank" {
                        event(PageEvent::NewWindow { id: id.clone(), url });
                    } else if url.to_ascii_lowercase().starts_with("mailto:") {
                        event(PageEvent::External { url });
                    }
                    NewWindowResponse::Deny
                }
            })
            .with_on_page_load_handler({
                let (wake, committed) = (self.wake.clone(), committed.clone());
                move |kind, _| {
                    if matches!(kind, PageLoadEvent::Started) {
                        *committed.borrow_mut() = true;
                    }
                    wake();
                }
            })
            .with_document_title_changed_handler({
                let (event, id) = (event.clone(), id.clone());
                move |title| event(PageEvent::Title { id: id.clone(), title })
            })
            .with_ipc_handler({
                let (event, id) = (event.clone(), id.clone());
                move |request: Request<String>| {
                    let key = serde_json::from_str::<serde_json::Value>(request.body())
                        .ok()
                        .and_then(|v| v.get("key").and_then(|k| k.as_str()).map(str::to_owned));
                    let key = match key.as_deref() {
                        Some("l") => PageKey::Address,
                        Some("r") => PageKey::Reload,
                        Some("w") => PageKey::Close,
                        _ => return,
                    };
                    event(PageEvent::Key { id: id.clone(), key });
                }
            })
            .with_on_web_content_process_terminate_handler({
                let (event, id) = (event.clone(), id.clone());
                move || event(PageEvent::Gone { id: id.clone() })
            });
        if let Some(store) = spec.session.store() {
            builder = builder.with_data_store_identifier(store);
        } else {
            builder = builder.with_incognito(true);
        }
        if let Some(port) = spec.session.proxy {
            builder = builder.with_proxy_config(ProxyConfig::Socks5(ProxyEndpoint { host: "127.0.0.1".into(), port: port.to_string() }));
        }
        let pending = match &spec.source {
            WebSource::Url(url) => {
                builder = builder.with_url(url);
                Some(url.clone())
            }
            WebSource::Html(text) => {
                text.clone_into(&mut html.lock().unwrap_or_else(PoisonError::into_inner));
                let served = html.clone();
                builder = builder
                    .with_transparent(true)
                    .with_custom_protocol(ARTIFACT_SCHEME.into(), move |_, _| {
                        artifact_response(&served.lock().unwrap_or_else(PoisonError::into_inner))
                    })
                    .with_url(format!("{ARTIFACT_SCHEME}://page/"));
                None
            }
        };
        let view = builder.build_as_child(handle).ok()?;
        round_bottom(&view, spec.radius);
        Some(Page { view, applied: spec.clone(), reported: Default::default(), pending, committed, html })
    }

    fn read(&mut self) {
        let mut out = Vec::new();
        for (id, page) in &mut self.pages {
            if !matches!(page.applied.source, WebSource::Url(_)) {
                continue;
            }
            let url = page.view.url().unwrap_or_default();
            let loading = is_loading(&page.view);
            let back = page.view.can_go_back().unwrap_or(false);
            let forward = page.view.can_go_forward().unwrap_or(false);
            let now = (url.clone(), loading, back, forward);
            if let Some(asked) = page.pending.clone()
                && !loading
            {
                page.pending = None;
                if !*page.committed.borrow() {
                    classify(id.clone(), asked, page.applied.session.proxy.is_some(), self.failures.0.clone(), self.wake.clone());
                    continue;
                }
            }
            if now != page.reported && !url.is_empty() {
                page.reported = now;
                out.push(PageEvent::State { id: id.clone(), url, loading, back, forward });
            }
        }
        self.inbox.borrow_mut().extend(out);
    }

    fn load(&mut self, id: &str, url: &str) {
        if let Some(page) = self.pages.get_mut(id) {
            *page.committed.borrow_mut() = false;
            page.pending = Some(url.to_owned());
            let _ = page.view.load_url(url);
        }
    }
}

fn artifact_response(html: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header("Content-Security-Policy", ARTIFACT_CSP)
        .body(Cow::<'static, [u8]>::Owned(html.as_bytes().to_vec()))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..])))
}

fn rect([x, y, w, h]: [f32; 4]) -> Rect {
    Rect {
        position: LogicalPosition::new(f64::from(x), f64::from(y)).into(),
        size: LogicalSize::new(f64::from(w.max(1.0)), f64::from(h.max(1.0))).into(),
    }
}

#[allow(unsafe_code)]
fn is_loading(view: &WebView) -> bool {
    let web = view.webview();
    let object: &AnyObject = &web;
    // SAFETY: `isLoading` is a read-only BOOL property of WKWebView, sent on the main thread that owns the view.
    unsafe { msg_send![object, isLoading] }
}

/// Rounds the page's bottom corners to sit inside its card, as main's `clip-path: inset(… round 0 0 r r)`.
#[allow(unsafe_code)]
fn round_bottom(view: &WebView, radius: f32) {
    let web = view.webview();
    let object: &AnyObject = &web;
    // SAFETY: plain NSView and CALayer setters on the main thread; the layer exists once `wantsLayer` is set.
    unsafe {
        let _: () = msg_send![object, setWantsLayer: true];
        let layer: *mut AnyObject = msg_send![object, layer];
        if let Some(layer) = layer.as_ref() {
            let _: () = msg_send![layer, setCornerRadius: f64::from(radius)];
            let _: () = msg_send![layer, setMaskedCorners: 3usize];
            let _: () = msg_send![layer, setMasksToBounds: radius > 0.0];
        }
    }
}

/// Works out why a load that never committed failed, off the UI thread, in main's words (`loadError`).
fn classify(id: String, url: String, remote: bool, failures: Sender<PageEvent>, wake: Waker) {
    std::thread::spawn(move || {
        let host = host_label(&url).to_owned();
        let error = load_error(&url, &host, remote);
        if failures.send(PageEvent::Failed { id, error }).is_ok() {
            wake();
        }
    });
}

/// Main's sentence for a page that didn't load: nothing listening, no such host, or the generic one.
pub fn load_error(url: &str, host: &str, remote: bool) -> String {
    let secure = url.to_ascii_lowercase().starts_with("https://");
    let target = if host.contains(':') { host.to_owned() } else { format!("{host}:{}", if secure { 443 } else { 80 }) };
    let addresses = match target.to_socket_addrs() {
        Ok(addresses) => addresses.collect::<Vec<_>>(),
        Err(_) if remote => return format!("Its computer couldn't reach {host}. Is the server running there?"),
        Err(_) => return format!("{host} could not be found."),
    };
    if remote {
        return format!("Its computer couldn't reach {host}. Is the server running there?");
    }
    let answers = addresses.iter().any(|address| TcpStream::connect_timeout(address, Duration::from_millis(300)).is_ok());
    if answers { "The page didn't load.".to_owned() } else { format!("Nothing is answering at {host}. Is the server running?") }
}

impl Host for NativeHost {
    fn sync(&mut self, specs: &[WebSpec]) {
        self.pages.retain(|id, _| specs.iter().any(|spec| &spec.id == id));
        for spec in specs {
            if !self.pages.contains_key(&spec.id) {
                if let Some(page) = self.create(spec) {
                    self.pages.insert(spec.id.clone(), page);
                }
                continue;
            }
            let Some(page) = self.pages.get_mut(&spec.id) else { continue };
            if page.applied.rect != spec.rect {
                let _ = page.view.set_bounds(rect(spec.rect));
            }
            if page.applied.visible != spec.visible {
                let _ = page.view.set_visible(spec.visible);
            }
            if page.applied.radius != spec.radius {
                round_bottom(&page.view, spec.radius);
            }
            if let WebSource::Html(text) = &spec.source {
                let mut served = page.html.lock().unwrap_or_else(PoisonError::into_inner);
                if *served != *text {
                    text.clone_into(&mut served);
                    drop(served);
                    let _ = page.view.reload();
                }
            }
            page.applied = spec.clone();
        }
    }

    fn command(&mut self, id: &str, command: PageCommand) {
        if let PageCommand::Load(url) = &command {
            return self.load(id, url);
        }
        let Some(page) = self.pages.get(id) else { return };
        let _ = match command {
            PageCommand::Back => page.view.go_back(),
            PageCommand::Forward => page.view.go_forward(),
            PageCommand::Reload => page.view.reload(),
            PageCommand::Stop => page.view.evaluate_script("window.stop()"),
            PageCommand::Focus => page.view.focus(),
            PageCommand::Load(_) => Ok(()),
        };
    }

    fn drain(&mut self) -> Vec<PageEvent> {
        self.read();
        let mut events = std::mem::take(&mut *self.inbox.borrow_mut());
        events.extend(self.failures.1.try_iter());
        events
    }

    fn clear_session(&mut self, session: &Session) {
        if let Some(page) = self.pages.values().find(|page| &page.applied.session == session) {
            let _ = page.view.clear_all_browsing_data();
        } else if let Some(store) = session.store() {
            <WebView as WebViewExtDarwin>::remove_data_store(&store, |_| {});
        }
    }

    fn live(&self) -> bool {
        true
    }
}
