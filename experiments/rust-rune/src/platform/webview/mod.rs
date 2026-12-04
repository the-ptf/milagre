//! The web content host (WP-34): native web pages laid over Rune elements, as Electron's `<webview>` and
//! `<iframe>` are laid in main's page.
//!
//! Rune has no web engine, so a page is a WKWebView (through `wry`) added as a child of the window's content view,
//! above Rune's Metal layer. Views never touch it: each frame the window's state describes the pages it wants
//! ([`WebSpec`]: which page, where, whether it shows) and [`sync`] makes the native views match; what the pages do
//! comes back as [`PageEvent`]s from [`drain`]. Because a native view always draws above Rune, a page that an
//! overlay would cover (a menu, a dialog, Settings) is hidden instead: the spec says so, the host obeys.
//!
//! Behind this boundary there are two hosts. The native one ([`native`], macOS) is installed by [`install`] when
//! the app opens a real window. Every other run (headless snapshots, tests) keeps the [`Recorder`], which loads
//! nothing and only remembers the last specs and commands, so a snapshot draws the element that reserves the page's
//! rect and nothing over it.

#[cfg(target_os = "macos")]
pub mod native;
pub mod session;

#[cfg(test)]
mod tests;

use std::cell::RefCell;

pub use session::Session;

/// What a page shows.
#[derive(Clone, Debug, PartialEq)]
pub enum WebSource {
    /// A web address, loaded as typed (the Browser panel).
    Url(String),
    /// An agent-written document, served from the `milagre-artifact` protocol under its own CSP (Artifacts, HTML
    /// replies).
    Html(String),
}

/// One page the window wants this frame.
#[derive(Clone, Debug, PartialEq)]
pub struct WebSpec {
    /// Stable for the page's life: a Browser tab's id, an artifact's key.
    pub id: String,
    pub source: WebSource,
    pub session: Session,
    /// Where it draws, `[x, y, w, h]` in window points.
    pub rect: [f32; 4],
    /// False keeps the page alive off screen (another tab, a covered panel).
    pub visible: bool,
    /// The bottom corners' radius, to sit inside a rounded card.
    pub radius: f32,
}

/// What a page is asked to do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PageCommand {
    Load(String),
    Back,
    Forward,
    Reload,
    Stop,
    /// Takes the keyboard, after the address bar loads a page.
    Focus,
}

/// A key the page hands back to the window instead of taking it (⌘L, ⌘R, ⌘W in Chrome's meaning).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PageKey {
    Address,
    Reload,
    Close,
}

/// What a page did.
#[derive(Clone, Debug, PartialEq)]
pub enum PageEvent {
    /// Its address, whether it is loading and its history, when any changed.
    State {
        id: String,
        url: String,
        loading: bool,
        back: bool,
        forward: bool,
    },
    Title {
        id: String,
        title: String,
    },
    /// A load that ended without a page, with main's sentence for why.
    Failed {
        id: String,
        error: String,
    },
    /// The page's process ended (`render-process-gone`).
    Gone {
        id: String,
    },
    /// A link or `window.open` asked for a new window: it becomes a tab.
    NewWindow {
        id: String,
        url: String,
    },
    Key {
        id: String,
        key: PageKey,
    },
    /// A `mailto:` link, for the system to open.
    External {
        url: String,
    },
}

/// A host for native pages.
pub trait Host {
    /// Makes the native pages match `specs`: creates missing ones, moves, shows and hides the rest, and closes the
    /// ones no longer listed.
    fn sync(&mut self, specs: &[WebSpec]);
    fn command(&mut self, id: &str, command: PageCommand);
    /// What the pages did since the last call.
    fn drain(&mut self) -> Vec<PageEvent>;
    /// Signs out of every site in a session (Settings › Browser, `browser-panel:clear-sign-ins`).
    fn clear_session(&mut self, session: &Session);
    /// Whether pages really draw; false while a page is only a reserved rect.
    fn live(&self) -> bool;
    /// The recorder behind this host, when it is one.
    fn recorder(&mut self) -> Option<&mut Recorder> {
        None
    }
}

/// The host of every run without a native window: loads nothing, remembers what it was asked.
#[derive(Debug, Default)]
pub struct Recorder {
    pub specs: Vec<WebSpec>,
    pub commands: Vec<(String, PageCommand)>,
    pub cleared: Vec<Session>,
    pub events: Vec<PageEvent>,
}

impl Host for Recorder {
    fn sync(&mut self, specs: &[WebSpec]) {
        self.specs = specs.to_vec();
    }

    fn command(&mut self, id: &str, command: PageCommand) {
        self.commands.push((id.to_owned(), command));
    }

    fn drain(&mut self) -> Vec<PageEvent> {
        std::mem::take(&mut self.events)
    }

    fn clear_session(&mut self, session: &Session) {
        self.cleared.push(session.clone());
    }

    fn live(&self) -> bool {
        false
    }

    fn recorder(&mut self) -> Option<&mut Recorder> {
        Some(self)
    }
}

thread_local! {
    static HOST: RefCell<Box<dyn Host>> = RefCell::new(Box::<Recorder>::default());
}

/// Puts `host` in charge of this thread's pages.
pub fn set_host(host: Box<dyn Host>) {
    HOST.with(|slot| *slot.borrow_mut() = host);
}

fn with_host<R>(f: impl FnOnce(&mut dyn Host) -> R) -> Option<R> {
    HOST.with(|slot| slot.try_borrow_mut().ok().map(|mut host| f(host.as_mut())))
}

pub fn sync(specs: &[WebSpec]) {
    with_host(|host| host.sync(specs));
}

pub fn command(id: &str, command: PageCommand) {
    with_host(|host| host.command(id, command));
}

pub fn drain() -> Vec<PageEvent> {
    with_host(|host| host.drain()).unwrap_or_default()
}

pub fn clear_session(session: &Session) {
    with_host(|host| host.clear_session(session));
}

/// Whether this run draws real pages.
pub fn live() -> bool {
    with_host(|host| host.live()).unwrap_or(false)
}

/// Reads the recorder's state, in tests and headless runs; `None` under the native host.
pub fn recorded<R>(f: impl FnOnce(&mut Recorder) -> R) -> Option<R> {
    HOST.with(|slot| slot.borrow_mut().recorder().map(f))
}

/// Installs the native host for the app's window: on macOS outside headless runs, waking the app through `wake`
/// whenever a page has news.
pub fn install(wake: impl Fn() + Send + Sync + 'static) {
    if rune::is_headless() {
        return;
    }
    #[cfg(target_os = "macos")]
    set_host(Box::new(native::NativeHost::new(std::sync::Arc::new(wake))));
    #[cfg(not(target_os = "macos"))]
    drop(wake);
}
