//! The window on the live source: [`State::live`] starts the connection without waiting and draws main's splash until
//! the snapshot and this computer's recent Projects land (a headless `--snap` waits for them instead, so it shows the
//! daemon's data); usage, models and paired computers fill in after. [`setup`] hands the window's waker to the store
//! and the rebuilds, and [`poll`] rebuilds the [`ShellModel`] off the UI thread (`rune::Latest`) whenever the store's
//! version moves. A Chat the user opens is rebuilt at once, from what the store holds.

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use rune::{Latest, Waker};

use super::driver::Live;
use super::source::LiveSource;
use crate::app::State;
use crate::data::{DataSource, Millis};
use crate::workspace::ShellModel;

/// The live parts of the window's [`State`].
pub struct LiveShell {
    pub source: LiveSource,
    seen: u64,
    /// The store's [`super::store::Reducer::lists`] the sidebar last read.
    lists: u64,
    /// The store's [`crate::data::MODELS`] version the composer last read.
    models: u64,
    open: Option<String>,
    rebuild: Latest<ShellModel>,
}

/// Milliseconds since the epoch, the ages' clock.
pub fn now_ms() -> Millis {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_millis() as Millis)
}

impl LiveShell {
    /// Connects, reads the first Chat's window and builds the first model.
    pub fn connect(profile: Option<std::path::PathBuf>) -> (LiveShell, ShellModel) {
        let live = Live::connect(profile);
        let publisher = live.clone();
        crate::platform::webview::cdp::set_publisher(Box::new(move |publication| super::browser::publish(publisher.as_ref(), publication)));
        let source = LiveSource::new(live.clone());
        let mut model = ShellModel::load_at(&source, None, now_ms()).unwrap_or_default();
        if !model.chat.key.is_empty() {
            live.preload(&model.chat.key);
            model = ShellModel::load_at(&source, Some(&model.chat.key), now_ms()).unwrap_or_default();
        }
        let shell = LiveShell {
            source,
            seen: live.store.version(),
            lists: live.store.read(|reducer| reducer.lists),
            models: live.store.read(|reducer| reducer.topics.version(crate::data::MODELS)),
            open: Some(model.chat.key.clone()).filter(|key| !key.is_empty()),
            rebuild: Latest::default(),
        };
        (shell, model)
    }

    /// Starts the connection and returns at once, with nothing read yet: the window draws its splash meanwhile.
    pub fn start(profile: Option<std::path::PathBuf>) -> LiveShell {
        let live = Live::start(profile);
        let publisher = live.clone();
        crate::platform::webview::cdp::set_publisher(Box::new(move |publication| super::browser::publish(publisher.as_ref(), publication)));
        let source = LiveSource::new(live.clone());
        LiveShell { source, seen: 0, lists: 0, models: 0, open: None, rebuild: Latest::default() }
    }

    /// The model the splash gives way to, built now from what the store holds.
    pub fn first_model(&mut self) -> ShellModel {
        self.rebuild.cancel();
        self.seen = self.live().store.version();
        ShellModel::load_at(&self.source, None, now_ms()).unwrap_or_default()
    }

    /// Whether the window still waits for its first frame's data.
    pub fn booting(&self) -> bool {
        self.live().store.read(super::store::Reducer::booting)
    }

    /// True once when what the sidebar lists moved since it last read it.
    pub fn lists_moved(&mut self) -> bool {
        let lists = self.live().store.read(|reducer| reducer.lists);
        std::mem::replace(&mut self.lists, lists) != lists
    }

    /// True once when this computer's model lists changed since the composer last read them.
    pub fn models_moved(&mut self) -> bool {
        let models = self.live().store.read(|reducer| reducer.topics.version(crate::data::MODELS));
        std::mem::replace(&mut self.models, models) != models
    }

    pub fn live(&self) -> &Arc<Live> {
        self.source.live()
    }

    /// The window's waker: the store and the rebuilds call it when something lands.
    pub fn set_waker(&self, waker: Waker) {
        self.live().store.set_waker(waker.clone());
        self.rebuild.set_waker(waker);
    }

    /// A new model when one is ready: built now for a Chat the user just opened, or the last rebuild that landed. A
    /// store change starts a rebuild.
    pub fn poll(&mut self, open: Option<&str>) -> Option<ShellModel> {
        if open != self.open.as_deref() {
            self.open = open.map(str::to_owned);
            self.rebuild.cancel();
            self.seen = self.live().store.version();
            return ShellModel::load_at(&self.source, open, now_ms()).ok();
        }
        let version = self.live().store.version();
        if version != self.seen {
            self.seen = version;
            let source = self.source.clone();
            self.rebuild.request((source, self.open.clone()), |(source, open)| {
                ShellModel::load_at(&source, open.as_deref(), now_ms()).unwrap_or_default()
            });
        }
        self.rebuild.take()
    }
}

impl State {
    /// The window on Milagre's daemon (`profile`: a throwaway data folder; `None`: the installed Milagre's).
    pub fn live(profile: Option<std::path::PathBuf>) -> State {
        let (shell, model) =
            if rune::is_headless() { LiveShell::connect(profile) } else { (LiveShell::start(profile), ShellModel::default()) };
        let booting = shell.booting();
        let source: Arc<dyn DataSource> = Arc::new(shell.source.clone());
        let mut state = State { live: Some(shell), ..State::with_model(model, source, &[]) };
        if booting {
            state.onboarding.active = false;
            state.boot.waiting = true;
        }
        state.dictation.recorder = Arc::new(crate::platform::speech::take::Microphone { host: crate::platform::speech::host().clone() });
        state.sidebar.wall = Some(now_ms);
        state.sidebar.now = now_ms();
        state.sidebar.refresh();
        state.provider_updates_watch();
        state
    }
}

/// `AppSpec::setup`: hands the waker to the live parts.
pub fn setup(s: &mut State, waker: Waker) {
    if let Some(shell) = &s.live {
        shell.set_waker(waker);
    }
}

/// `AppSpec::poll`: takes a rebuilt model.
pub fn poll(s: &mut State, tx: &rune::Tx) -> bool {
    if let Some(shell) = &s.live {
        shell.live().store.set_visible(s.boot.waiting || tx.window_visible());
    }
    let booted = s.boot.waiting && s.live.as_ref().is_some_and(|shell| !shell.booting());
    let writing = s.sidebar.is_writing();
    let lists = !writing && s.live.as_mut().is_some_and(LiveShell::lists_moved);
    let models = s.live.as_mut().is_some_and(LiveShell::models_moved);
    if booted {
        let first = s.live.as_mut().map(LiveShell::first_model).unwrap_or_default();
        land(s, first);
        s.boot_done();
        return true;
    }
    let open = (*s.open).clone();
    let model = s.live.as_mut().and_then(|shell| shell.poll(open.as_deref()));
    let landed = model.is_some_and(|model| land(s, model));
    if lists && !s.boot.waiting {
        s.sidebar_read_again();
    }
    if models && !s.boot.waiting {
        s.composer_models_again();
    }
    landed || lists || models
}

fn land(s: &mut State, model: ShellModel) -> bool {
    let open = (*s.open).clone();
    let shown = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
    let moved = shown != open;
    if moved {
        *s.open = shown.clone();
    }
    if let Some(shell) = s.live.as_mut() {
        shell.open = shown;
    }
    let changed = s.model.set(model);
    if changed && !moved {
        s.composer_follow();
    }
    changed | moved
}
