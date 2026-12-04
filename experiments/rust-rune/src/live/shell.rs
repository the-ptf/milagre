//! The window on the live source: [`State::live`] builds the first state with a blocking sync (so a headless
//! `--snap` already shows the daemon's data), [`setup`] hands the window's waker to the store and the rebuilds, and
//! [`poll`] rebuilds the [`ShellModel`] off the UI thread (`rune::Latest`) whenever the store's version moves. A Chat
//! the user opens is rebuilt at once, from what the store holds.

use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use rune::{Latest, Tx, Waker};

use super::driver::Live;
use super::source::LiveSource;
use crate::app::{PanelTab, State};
use crate::data::{DataSource, Millis};
use crate::theme::Appearance;
use crate::workspace::ShellModel;

/// The live parts of the window's [`State`].
pub struct LiveShell {
    pub source: LiveSource,
    seen: u64,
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
        let source = LiveSource::new(live.clone());
        let mut model = ShellModel::load_at(&source, None, now_ms()).unwrap_or_default();
        if !model.chat.key.is_empty() {
            live.preload(&model.chat.key);
            model = ShellModel::load_at(&source, Some(&model.chat.key), now_ms()).unwrap_or_default();
        }
        let shell = LiveShell {
            source,
            seen: live.store.version(),
            open: Some(model.chat.key.clone()).filter(|key| !key.is_empty()),
            rebuild: Latest::default(),
        };
        (shell, model)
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
        let (shell, model) = LiveShell::connect(profile);
        let source: Arc<dyn DataSource> = Arc::new(shell.source.clone());
        let sidebar = crate::workspace::sidebar::SidebarState::load(Arc::clone(&source), &[]);
        State {
            ap: Appearance::default(),
            sidebar_open: true,
            panel_open: true,
            panel_tab: PanelTab::Details,
            open: Some(model.chat.key.clone()).filter(|key| !key.is_empty()),
            model: Rc::new(model),
            source,
            drawn_dark: Cell::new(true),
            host: crate::platform::Host::default(),
            live: Some(shell),
            gallery: None,
            markdown: crate::markdown::MarkdownState::default(),
            settings: crate::settings::Settings::default(),
            composer: Default::default(),
            surfaces: Default::default(),
            sidebar,
            chat_column: Default::default(),
        }
        .with_composer()
    }
}

/// `AppSpec::setup`: hands the waker to the live parts.
pub fn setup(s: &mut State, waker: Waker) {
    if let Some(shell) = &s.live {
        shell.set_waker(waker);
    }
}

/// `AppSpec::poll`: takes a rebuilt model.
pub fn poll(s: &mut State, _: f64, _: &mut Tx) -> bool {
    let open = s.open.clone();
    let Some(model) = s.live.as_mut().and_then(|shell| shell.poll(open.as_deref())) else { return false };
    s.open = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
    if let Some(shell) = s.live.as_mut() {
        shell.open.clone_from(&s.open);
    }
    s.model = Rc::new(model);
    true
}
