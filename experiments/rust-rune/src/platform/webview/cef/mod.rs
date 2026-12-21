//! The engine's host: one Chromium browser (CEF, Alloy style) per page, a child view of the window's content view.
//!
//! - Chromium loads from the bundle (`Contents/Frameworks/Chromium Embedded Framework.framework`, helpers beside it;
//!   `scripts/cef-macos.sh` assembles both). A run without it keeps the [`super::Recorder`].
//! - It starts with the first page, inside Rune's run loop ([`pump`]), and shuts down in the app's quit hook.
//! - Each session is a request context in its own profile folder ([`super::profiles`]), routed through its
//!   computer's SOCKS5 port when it has one ([`app::route`]).
//! - Each Chat page is offered over [`super::cdp`]: the host passes the endpoint's messages to the page's DevTools
//!   agent and back, and writes the endpoint and its pages to the discovery file whenever they change.

mod app;
mod artifact;
mod client;
mod pump;
mod view;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, PoisonError};

use cef::*;

use super::cdp::{self, Bridge, Endpoint, PageInfo};
use super::profiles::Profiles;
use super::{Host, PageCommand, PageEvent, Session, Waker, WebSource, WebSpec, own};
use client::{Inbox, PageClient, PageDevTools, PageOwnDevTools, Sink};

const FRAMEWORK: &str = "Chromium Embedded Framework.framework/Chromium Embedded Framework";
/// What `/json/version` names the endpoint's browser.
pub const PRODUCT: &str = "Milagre Browser panel (Chromium Embedded Framework)";

static LIVE: AtomicUsize = AtomicUsize::new(0);

fn closed() {
    let _ = LIVE.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
}

fn load_framework(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(name) = std::ffi::CString::new(path.as_os_str().as_bytes()) else { return false };
    // SAFETY: the first byte of a C string that outlives the call.
    let first = unsafe { &*name.as_ptr() };
    if load_library(Some(first)) != 1 {
        return false;
    }
    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
    true
}

/// The framework a process of this bundle loads: beside the app's `MacOS` folder, or three folders up from a helper's.
fn framework(helper: bool) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let up = if helper { "../../.." } else { "../Frameworks" };
    let path = exe.parent()?.join(up).join(FRAMEWORK);
    path.exists().then_some(path)
}

/// A helper process's whole life: what the helper binary runs, and the app's own binary when started as a helper.
pub fn helper_main() -> i32 {
    let Some(path) = framework(true).or_else(|| framework(false)) else { return 1 };
    if !load_framework(&path) {
        return 1;
    }
    let args = cef::args::Args::new();
    let mut app = app::PanelApp::new();
    execute_process(Some(args.as_main_args()), Some(&mut app), std::ptr::null_mut())
}

/// Runs as a helper and exits when Chromium started this process as one.
pub fn run_helper_if_asked() {
    if std::env::args().skip(1).any(|arg| arg.starts_with("--type=")) {
        std::process::exit(helper_main());
    }
}

struct Page {
    browser: Browser,
    applied: WebSpec,
    cdp: String,
    title: String,
    url: String,
    observer: Option<Registration>,
    own: Option<Registration>,
    placed: Option<([f32; 4], f64)>,
}

/// The pages of the app's window, in Chromium.
pub struct CefHost {
    framework: PathBuf,
    pages: HashMap<String, Page>,
    inbox: Inbox,
    wake: Waker,
    state: Option<PathBuf>,
    profiles: Profiles,
    started: bool,
    broken: bool,
    contexts: HashMap<String, (RequestContext, Option<u16>)>,
    isolated: Option<RequestContext>,
    documents: artifact::Documents,
    bridge: Arc<Bridge>,
    endpoint: Option<Endpoint>,
    published: String,
}

impl CefHost {
    /// The host, when this bundle carries Chromium; Chromium itself starts with the first page.
    pub fn start(wake: Waker, state: Option<PathBuf>) -> Option<CefHost> {
        let Some(path) = framework(false) else {
            eprintln!("milagre-rune: Chromium isn't in this bundle, so the Browser panel shows no pages (scripts/cef-macos.sh)");
            return None;
        };
        let root = state.clone().unwrap_or_else(|| std::env::temp_dir().join(format!("milagre-rune-{}", std::process::id())));
        Some(CefHost {
            framework: path,
            pages: HashMap::new(),
            inbox: Inbox::default(),
            bridge: Bridge::new(wake.clone()),
            wake,
            state,
            profiles: Profiles::in_state_dir(&root),
            started: false,
            broken: false,
            contexts: HashMap::new(),
            isolated: None,
            documents: artifact::Documents::default(),
            endpoint: None,
            published: String::new(),
        })
    }

    fn ensure_started(&mut self) -> bool {
        if self.started {
            return !self.broken;
        }
        self.started = true;
        if !load_framework(&self.framework) {
            eprintln!("milagre-rune: couldn't load {}", self.framework.display());
            self.broken = true;
            return false;
        }
        drop(self.profiles.sweep());
        drop(std::fs::create_dir_all(self.profiles.root()));
        pump::adopt_app();
        let path = |p: &Path| CefString::from(p.to_string_lossy().as_ref());
        let settings = Settings {
            no_sandbox: 1,
            external_message_pump: 1,
            multi_threaded_message_loop: 0,
            root_cache_path: path(self.profiles.root()),
            log_file: path(&self.profiles.root().join("chromium.log")),
            log_severity: LogSeverity::WARNING,
            keychain_service_name: "Milagre Rune Safe Storage".into(),
            keychain_account_name: "Milagre Rune".into(),
            ..Settings::default()
        };
        let args = cef::args::Args::new();
        let mut app = app::PanelApp::new();
        if initialize(Some(args.as_main_args()), Some(&settings), Some(&mut app), std::ptr::null_mut()) != 1 {
            eprintln!("milagre-rune: Chromium didn't start");
            self.broken = true;
            return false;
        }
        pump::start();
        let isolated = request_context_create_context(Some(&RequestContextSettings::default()), None);
        if let Some(context) = &isolated {
            let mut factory = artifact::ArtifactFactory::new(self.documents.clone());
            context.register_scheme_handler_factory(Some(&artifact::ARTIFACT_SCHEME.into()), None, Some(&mut factory));
        }
        self.isolated = isolated;
        true
    }

    fn context(&mut self, session: &Session) -> Option<RequestContext> {
        let Some(name) = session.dir_name().map(str::to_owned) else { return self.isolated.clone() };
        if let Some((context, proxy)) = self.contexts.get_mut(&name) {
            if *proxy != session.proxy {
                app::route(context, session.proxy);
                *proxy = session.proxy;
            }
            return Some(context.clone());
        }
        let folder = self.profiles.folder(session)?;
        let settings = RequestContextSettings { cache_path: folder.to_string_lossy().as_ref().into(), ..RequestContextSettings::default() };
        let mut handler = app::ContextRoute::new(session.proxy);
        let context = request_context_create_context(Some(&settings), Some(&mut handler))?;
        self.contexts.insert(name, (context.clone(), session.proxy));
        Some(context)
    }

    fn create(&mut self, spec: &WebSpec) -> Option<Page> {
        let parent = view::content_view()?;
        let mut context = self.context(&spec.session)?;
        let url = match &spec.source {
            WebSource::Url(url) => url.clone(),
            WebSource::Html(text) => {
                let host = artifact::host(&spec.id);
                self.documents.lock().unwrap_or_else(PoisonError::into_inner).insert(host.clone(), text.clone());
                artifact::url(&host)
            }
        };
        let sink = Sink::new(&spec.id, self.inbox.clone(), self.wake.clone(), spec.session.proxy.is_some());
        let mut client = PageClient::new(sink.clone());
        let [x, y, w, h] = spec.rect;
        let info = WindowInfo {
            bounds: Rect { x: x as i32, y: y as i32, width: w.max(1.0) as i32, height: h.max(1.0) as i32 },
            parent_view: parent,
            hidden: i32::from(!spec.visible),
            runtime_style: RuntimeStyle::ALLOY,
            ..WindowInfo::default()
        };
        let browser = browser_host_create_browser_sync(
            Some(&info),
            Some(&mut client),
            Some(&url.as_str().into()),
            Some(&BrowserSettings::default()),
            None,
            Some(&mut context),
        )?;
        LIVE.fetch_add(1, Ordering::SeqCst);
        let mut page = Page {
            browser,
            applied: spec.clone(),
            cdp: cdp::page_id(),
            title: String::new(),
            url: url.clone(),
            observer: None,
            own: None,
            placed: None,
        };
        if let Some(host) = page.browser.host() {
            let mut own = PageOwnDevTools::new(sink.clone());
            page.own = host.add_dev_tools_message_observer(Some(&mut own));
            host.send_dev_tools_message(Some(own::history_message().as_bytes()));
        }
        place(&mut page, spec, parent);
        Some(page)
    }

    fn close(&mut self, mut page: Page) {
        page.observer = None;
        page.own = None;
        if let WebSource::Html(_) = page.applied.source {
            self.documents.lock().unwrap_or_else(PoisonError::into_inner).remove(&artifact::host(&page.applied.id));
        }
        if let Some(host) = page.browser.host() {
            let ns_view = host.window_handle();
            if let Some(parent) = view::content_view() {
                view::reclaim_focus(ns_view, parent);
            }
            host.set_focus(0);
            host.close_browser(1);
            view::remove(ns_view);
        }
    }

    fn publish(&mut self) {
        let mut pages: Vec<PageInfo> = self
            .pages
            .values()
            .filter_map(|page| {
                let chat = page.applied.chat.clone()?;
                Some(PageInfo { id: page.cdp.clone(), chat, title: page.title.clone(), url: page.url.clone() })
            })
            .collect();
        pages.sort_by(|a, b| a.id.cmp(&b.id));
        if !pages.is_empty() && self.endpoint.is_none() {
            self.endpoint = Endpoint::start(self.bridge.clone(), PRODUCT).ok();
        }
        self.bridge.set_pages(pages.clone());
        let publication = cdp::publication(self.endpoint.as_ref(), &pages);
        let key = publication.to_string();
        if key == self.published {
            return;
        }
        self.published = key;
        if let Some(state) = &self.state {
            drop(cdp::write_discovery(state, &publication));
        }
        cdp::announce(&publication);
    }

    fn devtools(&mut self) {
        let watched = self.bridge.watched();
        for page in self.pages.values_mut() {
            if !watched.contains(&page.cdp) {
                page.observer = None;
            } else if page.observer.is_none()
                && let Some(host) = page.browser.host()
            {
                let mut observer = PageDevTools::new(page.cdp.clone(), self.bridge.clone());
                page.observer = host.add_dev_tools_message_observer(Some(&mut observer));
            }
        }
        for (target, message) in self.bridge.take_outbox() {
            if let Some(host) = self.pages.values().find(|page| page.cdp == target).and_then(|page| page.browser.host()) {
                host.send_dev_tools_message(Some(message.as_bytes()));
            }
        }
    }
}

fn place(page: &mut Page, spec: &WebSpec, parent: *mut std::ffi::c_void) {
    let Some(host) = page.browser.host() else { return };
    let ns_view = host.window_handle();
    let first = page.placed.is_none();
    let height = view::height(parent);
    if page.placed != Some((spec.rect, height)) {
        view::set_frame(ns_view, parent, spec.rect);
        page.placed = Some((spec.rect, height));
    }
    if page.applied.visible != spec.visible {
        if !spec.visible {
            view::reclaim_focus(ns_view, parent);
            host.set_focus(0);
        }
        view::set_hidden(ns_view, !spec.visible);
        host.was_hidden(i32::from(!spec.visible));
    }
    if first || page.applied.radius != spec.radius {
        view::round_bottom(ns_view, spec.radius);
    }
}

impl Host for CefHost {
    fn sync(&mut self, specs: &[WebSpec]) {
        if specs.is_empty() && self.pages.is_empty() {
            return;
        }
        if !self.ensure_started() {
            return;
        }
        let gone: Vec<String> = self.pages.keys().filter(|id| !specs.iter().any(|spec| &spec.id == *id)).cloned().collect();
        for id in gone {
            if let Some(page) = self.pages.remove(&id) {
                self.close(page);
            }
        }
        let parent = view::content_view();
        for spec in specs {
            if !self.pages.contains_key(&spec.id) {
                if let Some(page) = self.create(spec) {
                    self.pages.insert(spec.id.clone(), page);
                }
                continue;
            }
            let Some(page) = self.pages.get_mut(&spec.id) else { continue };
            if let Some(parent) = parent {
                place(page, spec, parent);
            }
            if let WebSource::Html(text) = &spec.source {
                let mut documents = self.documents.lock().unwrap_or_else(PoisonError::into_inner);
                let host = artifact::host(&spec.id);
                if documents.get(&host) != Some(text) {
                    documents.insert(host, text.clone());
                    drop(documents);
                    page.browser.reload();
                }
            }
            page.applied = spec.clone();
        }
        self.publish();
    }

    fn command(&mut self, id: &str, command: PageCommand) {
        let Some(page) = self.pages.get_mut(id) else { return };
        match command {
            PageCommand::Load(url) => {
                if let Some(frame) = page.browser.main_frame() {
                    frame.load_url(Some(&url.as_str().into()));
                }
                page.url = url;
            }
            PageCommand::Back => page.browser.go_back(),
            PageCommand::Forward => page.browser.go_forward(),
            PageCommand::Reload => page.browser.reload(),
            PageCommand::Stop => page.browser.stop_load(),
            PageCommand::Focus => {
                if let Some(host) = page.browser.host() {
                    host.set_focus(1);
                }
            }
            PageCommand::Cdp { token, method, params } => {
                let sent = own::message(token, &method, &params)
                    .and_then(|message| page.browser.host().map(|host| host.send_dev_tools_message(Some(message.as_bytes()))));
                if sent.is_none_or(|sent| sent == 0) {
                    self.inbox.lock().unwrap_or_else(PoisonError::into_inner).push(PageEvent::Cdp {
                        id: id.to_owned(),
                        token,
                        result: Err("The page didn't take the message.".to_owned()),
                    });
                    (self.wake)();
                }
            }
        }
    }

    fn drain(&mut self) -> Vec<PageEvent> {
        if !self.started || self.broken {
            return Vec::new();
        }
        self.devtools();
        let events = std::mem::take(&mut *self.inbox.lock().unwrap_or_else(PoisonError::into_inner));
        let mut changed = false;
        for event in &events {
            match event {
                PageEvent::State { id, url, .. } => {
                    if let Some(page) = self.pages.get_mut(id).filter(|page| page.url != *url) {
                        url.clone_into(&mut page.url);
                        changed = true;
                    }
                }
                PageEvent::Title { id, title } => {
                    if let Some(page) = self.pages.get_mut(id).filter(|page| page.title != *title) {
                        title.clone_into(&mut page.title);
                        changed = true;
                    }
                }
                _ => {}
            }
        }
        if changed {
            self.publish();
        }
        events
    }

    fn clear_session(&mut self, session: &Session) {
        let Some(name) = session.dir_name().map(str::to_owned) else { return };
        if self.started
            && !self.broken
            && let Some((context, _)) = self.contexts.remove(&name)
        {
            if let Some(cookies) = context.cookie_manager(None) {
                cookies.delete_cookies(None, None, None);
            }
            context.clear_http_auth_credentials(None);
            context.clear_http_cache(None);
            context.close_all_connections(None);
        }
        drop(self.profiles.retire(session));
        let signed_in: Vec<String> =
            self.pages.iter().filter(|(_, page)| page.applied.session.same_store(session)).map(|(id, _)| id.clone()).collect();
        for id in signed_in {
            if let Some(page) = self.pages.remove(&id) {
                self.close(page);
            }
        }
        (self.wake)();
    }

    fn live(&self) -> bool {
        !self.broken
    }

    fn page_of(&self, offered: &str) -> Option<String> {
        self.pages.iter().find(|(_, page)| page.cdp == offered).map(|(id, _)| id.clone())
    }

    fn shutdown(&mut self) {
        if !self.started || self.broken {
            return;
        }
        let pages: Vec<Page> = self.pages.drain().map(|(_, page)| page).collect();
        for page in pages {
            self.close(page);
        }
        for _ in 0..400 {
            if LIVE.load(Ordering::SeqCst) == 0 {
                break;
            }
            pump::work();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        pump::stop();
        self.endpoint = None;
        self.contexts.clear();
        self.isolated = None;
        cef::shutdown();
        self.broken = true;
    }
}
