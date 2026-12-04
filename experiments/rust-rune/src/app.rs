//! The app root: one [`State`] for the window, the [`AppSpec`] with the snapshot scenes, and the macOS window
//! chrome (full-size content under transparent traffic lights).

use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;

use rune::{App, AppSpec, Chrome, Cx, El, KeyEvent, Tx};

use crate::data::{DataSource, FixtureSource};
use crate::theme::typography::{SYSTEM_MONO, SYSTEM_UI};
use crate::theme::{Appearance, ColorMode, Look};
use crate::ui::gallery::{self, Gallery};
use crate::ui::overlay::Surfaces;
use crate::workspace::chat::composer::Composer;
use crate::workspace::{self, ShellModel};

/// Where the traffic lights' close button sits, from the window's top-left: centred on the top row.
pub const TRAFFIC_LIGHTS: (f32, f32) = (16.0, 16.0);
pub const WINDOW_SIZE: (f32, f32) = (1440.0, 900.0);
pub const MIN_WINDOW: (f32, f32) = (960.0, 600.0);

/// The panel tabs in the top row.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PanelTab {
    #[default]
    Details,
    PullRequest,
    Designs,
    Artifact,
}

/// Everything the window draws from. Views read it; handlers change it.
pub struct State {
    pub ap: Appearance,
    pub sidebar_open: bool,
    pub panel_open: bool,
    pub panel_tab: PanelTab,
    /// The Chat the card shows, by row key.
    pub open: Option<String>,
    pub model: Rc<ShellModel>,
    pub source: Arc<dyn DataSource>,
    /// Whether the last frame drew dark, for handlers, which don't see the system's scheme.
    pub drawn_dark: Cell<bool>,
    /// The menu bar, keys, notifications and the window's frame (`platform`).
    pub host: crate::platform::Host,
    /// The connection to Milagre's daemon, when the window reads it.
    #[cfg(feature = "live")]
    pub live: Option<crate::live::shell::LiveShell>,
    /// The kit gallery, drawn instead of the shell while set.
    pub gallery: Option<Box<Gallery>>,
    /// The transcript's markdown: Copy ticks, diagrams showing their Source, the reply being written.
    pub markdown: crate::markdown::MarkdownState,
    /// Settings: open or not, its page, and every value it edits.
    pub settings: crate::settings::Settings,
    /// The open Chat's composer, or the new-Chat tray's.
    pub composer: Composer,
    /// Which menu, picker or hover card is open.
    pub surfaces: Surfaces,
    /// The sidebar's data, choices and what it has open (`workspace::sidebar`).
    pub sidebar: workspace::sidebar::SidebarState,
    /// The Chat column: folds, answers, pills, find and quotes.
    pub chat_column: crate::workspace::chat::transcript::ColumnState,
}

impl State {
    /// The window on the fixture: the fixture's open Chat, the sidebar and Details open.
    pub fn fixture() -> State {
        State::on_fixture(FixtureSource::new())
    }

    /// The window on `fixture`, which tests keep a handle on to read what the window recorded.
    pub fn on_fixture(fixture: FixtureSource) -> State {
        let open = fixture.data().open_chat.clone();
        let families = fixture.data().open_families.clone();
        let source: Arc<dyn DataSource> = Arc::new(fixture);
        let model = ShellModel::load(source.as_ref(), Some(&open)).unwrap_or_default();
        let sidebar = workspace::sidebar::SidebarState::load(Arc::clone(&source), &families);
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
            #[cfg(feature = "live")]
            live: None,
            gallery: None,
            markdown: crate::markdown::MarkdownState::default(),
            settings: crate::settings::Settings::default(),
            composer: Composer::default(),
            surfaces: Surfaces::default(),
            sidebar,
            chat_column: Default::default(),
        }
        .with_composer()
    }

    /// Reads the open Chat's composer.
    pub fn with_composer(mut self) -> State {
        self.reload_composer();
        self
    }

    /// The window's first state: the fixture, or Milagre's daemon when the `live` feature is on and
    /// `MILAGRE_RUNE_SOURCE` is not `fixture`.
    pub fn start() -> State {
        #[cfg(all(feature = "live", not(test)))]
        if let crate::live::Choice::Daemon(profile) = crate::live::Choice::from_env() {
            return State::live(profile).with_saved_settings();
        }
        State::fixture().with_saved_settings()
    }

    /// What this frame draws with; remembers the scheme for [`State::toggle_theme`].
    pub fn look(&self, system_dark: bool) -> Look {
        let look = Look::new(self.ap, system_dark);
        self.drawn_dark.set(look.dark());
        look
    }

    /// Shows the Chat `key` in the card.
    pub fn open_chat(&mut self, key: &str) {
        if let Ok(model) = ShellModel::load(self.source.as_ref(), Some(key)) {
            self.open = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
            self.model = Rc::new(model);
            self.reload_composer();
        }
    }

    pub fn toggle_sidebar(&mut self) {
        self.sidebar_open = !self.sidebar_open;
    }

    pub fn toggle_panel(&mut self) {
        self.panel_open = !self.panel_open;
    }

    /// ⌘⇧T: the other scheme from the one drawn.
    pub fn toggle_theme(&mut self) {
        self.ap.mode = if self.drawn_dark.get() { ColorMode::Light } else { ColorMode::Dark };
    }
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    workspace::view(s, cx)
}

fn on_key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    workspace::sidebar::undo_key(s, key, tx) || crate::platform::keys::route(s, key, tx)
}

/// The window's spec, shared by the app and the headless runs (`--snap`, tests).
pub fn spec() -> AppSpec<State> {
    AppSpec {
        min_size: Some(MIN_WINDOW),
        scenes: crate::snapshot::SCENES,
        families: (SYSTEM_UI, SYSTEM_MONO),
        on_key: Some(on_key),
        #[cfg(feature = "live")]
        setup: Some(crate::live::shell::setup),
        poll: Some(poll),
        ..AppSpec::new("Milagre", WINDOW_SIZE, State::start, view)
    }
}

/// Opens the window and runs until it closes.
pub fn run() {
    let app = App::new(spec()).chrome(Chrome { full_size_content: true, traffic_lights: Some(TRAFFIC_LIGHTS), drag_regions: true });
    crate::platform::launch::configure(app).run();
}

fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let gallery = gallery::poll(s, clock, tx);
    let markdown = crate::markdown::poll(s, clock, tx);
    let column = crate::workspace::chat::transcript::state::poll(s, clock, tx) | crate::workspace::chat::pills::poll(s);
    #[cfg(feature = "live")]
    let live = crate::live::shell::poll(s, clock, tx);
    #[cfg(not(feature = "live"))]
    let live = false;
    let sidebar = s.sidebar_poll(clock, tx);
    gallery || markdown || column || live || sidebar
}
