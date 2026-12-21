//! The app root: one [`State`] for the window, the [`AppSpec`] with the snapshot scenes, and the macOS window
//! chrome (full-size content under transparent traffic lights).

use std::cell::Cell;
use std::sync::Arc;

use rune::{App, AppSpec, Chrome, Cx, El, KeyEvent, MessageButton, MessageDialog, MessageResult, QuitReason, QuitResponse, Tracked, Tx};

use crate::data::{DataSource, FixtureSource};
use crate::theme::typography::{SYSTEM_MONO, SYSTEM_UI};
use crate::theme::{Appearance, ColorMode, Look};
use crate::ui::gallery::{self, Gallery};
use crate::ui::overlay::Surfaces;
use crate::workspace::chat::composer::{Composer, dictation};
use crate::workspace::dock::{Dock, PanelKind};
use crate::workspace::layout::Layout;
use crate::workspace::{self, ShellModel};

/// Where the traffic lights' close button sits, from the window's top-left: centred on the top row.
pub const TRAFFIC_LIGHTS: (f32, f32) = (16.0, 16.0);
/// The window's first size and its smallest (`window-state.cjs`).
pub const WINDOW_SIZE: (f32, f32) = (1240.0, 820.0);
pub const MIN_WINDOW: (f32, f32) = (980.0, 680.0);

/// Everything the window draws from. Views read it; handlers change it.
pub struct State {
    pub ap: Tracked<Appearance>,
    pub sidebar_open: Tracked<bool>,
    /// The window's size in points, as the view last built it: what layouts and handlers read.
    pub drawn_window: Cell<[f32; 2]>,
    /// The size the root's layout last handled, for the auto-collapse.
    pub resized: [f32; 2],
    /// The open sidebar's width, the Details overlay's switch and where they persist.
    pub layout: Tracked<Layout>,
    /// Changes, Browser, Simulator and Artifact: the floating panel cards on the right.
    pub dock: Tracked<Dock>,
    /// The Terminals drawer under the Chat.
    pub terminal_open: Tracked<bool>,
    /// The Details sections folded this session, by title.
    pub details_folds: Tracked<std::collections::HashSet<&'static str>>,
    /// Whether the sidebar collapsed itself because the window got narrow, so widening it opens it again.
    pub auto_collapsed: Tracked<bool>,
    /// The Chat the card shows, by row key.
    pub open: Tracked<Option<String>>,
    /// The daemon's data, in parts the zones read on their own.
    pub model: workspace::model::Model,
    pub source: Arc<dyn DataSource>,
    /// Whether the last frame drew dark, for handlers, which don't see the system's scheme.
    pub drawn_dark: Cell<bool>,
    /// The menu bar, keys, notifications and the window's frame (`platform`).
    pub host: Tracked<crate::platform::Host>,
    /// The connection to Milagre's daemon, when the window reads it.
    #[cfg(feature = "live")]
    pub live: Option<crate::live::shell::LiveShell>,
    /// The kit gallery, drawn instead of the shell while set.
    pub gallery: Option<Box<Gallery>>,
    /// The transcript's markdown: Copy ticks, diagrams showing their Source, the reply being written.
    pub markdown: Tracked<crate::markdown::MarkdownState>,
    /// The Changes, PR and diff panels.
    pub review: Tracked<crate::workspace::panel::changes::Review>,
    /// Settings: open or not, its page, and every value it edits.
    pub settings: Tracked<crate::settings::Settings>,
    /// The open Chat's composer, or the new-Chat tray's.
    pub composer: Tracked<Composer>,
    /// Where layout put the Chat card, the composer and the model chip: layout writes it, apart from the composer, so
    /// a move rebuilds only what places itself by it.
    pub composer_anchors: Tracked<crate::workspace::chat::composer::Anchors>,
    /// The height of the dock floating over the transcript's foot (pills row and composer), which the transcript pads
    /// its end by.
    pub dock_height: Tracked<f32>,
    /// The composer's dictation: the take, its words in the draft, the microphone's states and the shortcut.
    pub dictation: Tracked<crate::workspace::chat::composer::dictation::DictationState>,
    /// Which menu, picker or hover card is open.
    pub surfaces: Tracked<Surfaces>,
    /// What the zones that draw over the window put there when they last built (`ui::zone`).
    pub overlays: crate::ui::zone::Overlays,
    /// The sidebar's data, choices and what it has open (`workspace::sidebar`).
    pub sidebar: Tracked<workspace::sidebar::SidebarState>,
    /// The Chat column: folds, answers, pills, find and quotes.
    pub chat_column: Tracked<crate::workspace::chat::transcript::ColumnState>,
    /// The Browser panel: each Chat's tabs and the native pages over its card.
    pub browser: Tracked<crate::workspace::panel::browser::BrowserState>,
    /// The Chat's simulators: the Simulators pill, its popover and the docked viewer.
    pub simulator: Tracked<crate::workspace::panel::simulator::SimulatorState>,
    /// The command palette (⌘K) and message search (⌘⇧K).
    pub palette: Tracked<crate::palette::Palette>,
    /// Add Project and the other small dialogs.
    pub dialogs: Tracked<crate::dialogs::Dialogs>,
    /// The update pill and card, the notice over the composer, toasts and failed saves.
    pub notices: Tracked<crate::notices::Notices>,
    /// The updates of every computer, which the sidebar footer and its popover read.
    pub updates: Tracked<crate::updates::Updates>,
    /// The CLI states the composer's provider card reads.
    pub provider_cli: Tracked<crate::workspace::chat::composer::provider_setup::Reads>,
    /// First launch: the Dawn intro, the Agent and Project steps, the first Chat's starters.
    pub onboarding: Tracked<crate::onboarding::Onboarding>,
    /// Each Chat's Terminals and the drawer's height (`workspace::panel::terminal`).
    pub terminals: Tracked<crate::workspace::panel::terminal::Terminals>,
    /// What main does with `setTimeout` and `setInterval`: confirmations reverting, autosaves, ticking times.
    pub timers: crate::ui::timers::Timers<State>,
    /// When the app next gives back the caches of what isn't on screen (`memory`).
    pub sweep: crate::memory::Sweep,
    /// The daemon calls Settings pages are waiting on (`settings::calls`).
    pub settings_calls: crate::settings::calls::Calls,
    /// Routines and flows: open or not, the page, each computer's Routines (`routines`).
    pub routines: Tracked<crate::routines::Routines>,
    /// Paradise and the Designs page: the Chat's designs, the view, comments and choices (`workspace::panel::designs`).
    pub designs: Tracked<crate::workspace::panel::designs::Designs>,
    /// The canvas in place of the Chat (`canvas`).
    pub canvas: Tracked<crate::canvas::Canvas>,
    /// The Link workspace (`link`).
    pub link: Tracked<crate::link::Links>,
    /// The Pull requests page (`pull_requests`).
    pub pull_requests: Tracked<crate::pull_requests::PullRequests>,
    /// Angelo: what the window knows of it, and its page (`angelo`).
    pub angelo: Tracked<crate::angelo::Angelo>,
    /// The separate-task suggestion tray over a Chat's prompt.
    pub suggestion: Tracked<crate::workspace::chat::composer::suggestion::Memory>,
    /// The startup splash, while the live window waits for its first snapshot (`ui::splash`).
    pub boot: Tracked<crate::ui::splash::Boot>,
    /// Workspace tabs: each Worktree's tab set and the strip's own state (`workspace::tabs`).
    pub tabs: Tracked<crate::workspace::tabs::Tabs>,
}

impl State {
    /// The window on the fixture: the fixture's open Chat, the sidebar open.
    pub fn fixture() -> State {
        State::on_fixture(FixtureSource::new())
    }

    /// The window on `fixture`, which tests keep a handle on to read what the window recorded.
    pub fn on_fixture(fixture: FixtureSource) -> State {
        let open = fixture.data().open_chat.clone();
        let families = fixture.data().open_families.clone();
        let source: Arc<dyn DataSource> = Arc::new(fixture);
        let model = ShellModel::load(source.as_ref(), Some(&open)).unwrap_or_default();
        State::with_model(model, source, &families)
    }

    /// A window showing `model`, read from `source`, with `open_families` unfolded in the sidebar and nothing
    /// persisted.
    pub fn with_model(model: ShellModel, source: Arc<dyn DataSource>, open_families: &[String]) -> State {
        let sidebar = workspace::sidebar::SidebarState::load(Arc::clone(&source), open_families);
        let review = crate::workspace::panel::changes::Review::load(source.as_ref(), &model.chat.key, &model.info.project);
        let onboarding = crate::onboarding::Onboarding::read(source.as_ref());
        State {
            ap: Tracked::new(Appearance::default()),
            sidebar_open: Tracked::new(true),
            drawn_window: Cell::new([WINDOW_SIZE.0, WINDOW_SIZE.1]),
            resized: [WINDOW_SIZE.0, WINDOW_SIZE.1],
            layout: Tracked::new(Layout::default()),
            dock: Tracked::new(Dock::default()),
            terminal_open: Tracked::new(false),
            details_folds: Tracked::new(Default::default()),
            auto_collapsed: Tracked::new(false),
            open: Tracked::new(Some(model.chat.key.clone()).filter(|key| !key.is_empty())),
            model: workspace::model::Model::new(model),
            source,
            drawn_dark: Cell::new(true),
            host: Tracked::new(crate::platform::Host::default()),
            #[cfg(feature = "live")]
            live: None,
            gallery: None,
            markdown: Tracked::new(crate::markdown::MarkdownState::default()),
            review: Tracked::new(review),
            settings: Tracked::new(crate::settings::Settings::default()),
            composer: Tracked::new(Composer::default()),
            composer_anchors: Default::default(),
            dock_height: Default::default(),
            dictation: Tracked::new(Default::default()),
            surfaces: Tracked::new(Surfaces::default()),
            overlays: Default::default(),
            sidebar: Tracked::new(sidebar),
            chat_column: Tracked::new(Default::default()),
            browser: Tracked::new(Default::default()),
            simulator: Tracked::new(Default::default()),
            palette: Tracked::new(Default::default()),
            dialogs: Tracked::new(Default::default()),
            notices: Tracked::new(Default::default()),
            updates: Tracked::new(Default::default()),
            provider_cli: Tracked::new(Default::default()),
            onboarding: Tracked::new(onboarding),
            terminals: Tracked::new(crate::workspace::panel::terminal::Terminals::load()),
            timers: Default::default(),
            sweep: Default::default(),
            settings_calls: Default::default(),
            routines: Tracked::new(Default::default()),
            designs: Tracked::new(Default::default()),
            canvas: Tracked::new(Default::default()),
            link: Tracked::new(Default::default()),
            pull_requests: Tracked::new(Default::default()),
            angelo: Tracked::new(Default::default()),
            suggestion: Tracked::new(Default::default()),
            boot: Tracked::new(Default::default()),
            tabs: Tracked::new(Default::default()),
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
        let look = Look::new(*self.ap, system_dark);
        self.drawn_dark.set(look.dark());
        look
    }

    /// Shows the Chat `key` in the card, leaving the canvas, Routines, the Designs page and Settings, as main goes back to its Chat view.
    pub fn open_chat(&mut self, key: &str) {
        if self.canvas.open {
            self.close_canvas();
        }
        if self.routines.open {
            self.leave_routines();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        if self.settings.open {
            self.close_settings();
        }
        self.show_chat(key);
    }

    /// A Chat row's press (`onPick`): shows the Chat with focus in its prompt, as main's composer takes it, ringed only
    /// when the keys pressed the row. A pointer or an assistive client leaves no ring behind, here or on a row.
    pub fn pick_chat(&mut self, key: &str, tx: &mut Tx) {
        self.open_chat(key);
        tx.focus(workspace::chat::composer::prompt_key(self), tx.by_keys());
    }

    /// Shows the Chat `key` in the card and leaves a Link, keeping the page it shows beside (a Routine Run's Chat).
    pub fn show_chat(&mut self, key: &str) {
        self.leave_link();
        self.leave_pull_requests();
        self.leave_angelo();
        let at = self.sidebar_clock();
        if let Ok(model) = ShellModel::load_at(self.source.as_ref(), Some(key), at) {
            *self.open = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
            self.model.set(model);
            self.reload_composer();
        }
    }

    pub fn toggle_sidebar(&mut self) {
        *self.sidebar_open = !*self.sidebar_open;
        *self.auto_collapsed = false;
    }

    /// The root's layout: remembers the window's size and collapses the sidebar at 1024 points or less, opening it
    /// again when the window widens, unless it was toggled since (`useSidebarCollapse`). True when that, or a dock
    /// panel closing for room, changed what the view draws beyond the size, which the view reads as it builds.
    pub fn window_resized(&mut self, size: [f32; 2]) -> bool {
        self.drawn_window.set(size);
        if size == self.resized {
            return false;
        }
        let narrow = size[0] <= workspace::AUTO_COLLAPSE_WIDTH;
        let was_narrow = self.resized[0] <= workspace::AUTO_COLLAPSE_WIDTH;
        self.resized = size;
        let sidebar = *self.sidebar_open;
        if narrow && !was_narrow && *self.sidebar_open {
            *self.sidebar_open = false;
            *self.auto_collapsed = true;
        } else if !narrow && *self.auto_collapsed {
            *self.sidebar_open = true;
            *self.auto_collapsed = false;
        }
        let room = workspace::close_room(self);
        let closed = self.dock.make_room(room);
        sidebar != *self.sidebar_open || !closed.is_empty()
    }

    /// The window's size in points, as the view last built it.
    pub fn window(&self) -> [f32; 2] {
        self.drawn_window.get()
    }

    /// The Details overlay's corner toggle.
    pub fn toggle_details(&mut self) {
        workspace::chat::pills::close(self);
        let open = !self.layout.details_open;
        self.layout.set_details_open(open);
    }

    /// Opens a dock panel, closing others that no longer fit; an open one stays as it is.
    pub fn open_dock(&mut self, kind: PanelKind) {
        if kind == PanelKind::Artifacts && self.tabs_open_designs(&workspace::panel::designs::Page::Canvas) {
            return;
        }
        let room = workspace::close_room(self);
        self.dock.open(kind, room);
    }

    /// A dock panel's corner toggle or shortcut.
    pub fn toggle_dock(&mut self, kind: PanelKind) {
        if kind == PanelKind::Artifacts && workspace::tabs::stage::open_chat_id(self).is_some() {
            if !self.tabs_close_designs() {
                self.open_dock(kind);
            }
            return;
        }
        let room = workspace::close_room(self);
        self.dock.toggle(kind, room);
    }

    pub fn toggle_terminal(&mut self) {
        if workspace::tabs::stage::open_chat_id(self).is_some() {
            workspace::panel::terminal::show_or_open(self);
        } else {
            *self.terminal_open = !*self.terminal_open;
        }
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
    workspace::chat::composer::suggestion::on_key(s, key, tx)
        || workspace::sidebar::undo_key(s, key, tx)
        || workspace::panel::simulator::escape(s, key)
        || workspace::chat::pills::escape(s, key)
        || crate::canvas::escape_key(s, key, tx)
        || crate::workspace::tabs::keys::on_key(s, key, tx)
        || crate::workspace::tabs::new_tab::on_key(s, key, tx)
        || crate::platform::keys::route(s, key, tx)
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

/// Opens the window and runs until the app quits. The close button hides the window and the Dock icon brings it
/// back, as the desktop's does; quitting asks first.
pub fn run() {
    crate::platform::webview::run_helper_if_asked();
    rune::prewarm_gpu();
    let app = App::new(spec())
        .chrome(Chrome { full_size_content: true, traffic_lights: Some(TRAFFIC_LIGHTS), drag_regions: true })
        .font_smoothing(rune::FontSmoothing::Off)
        .keep_running()
        .on_rest(crate::memory::rest)
        .on_key_capture(dictation::shortcut::capture)
        .on_modifiers(dictation::shortcut::modifiers)
        .on_focus(window_focus)
        .on_quit_request_with_reason(quit_request);
    crate::platform::launch::configure(app).run();
}

/// The window coming to the front or leaving it: the dictation shortcut lets go when it leaves.
fn window_focus(s: &mut State, focused: bool, tx: &mut Tx) {
    dictation::shortcut::focus(s, focused, tx);
    if focused {
        s.window_focused();
    }
}

impl State {
    /// The window came back to the front: what main's `focus` listeners read again, onboarding's agents and the
    /// Browser panel's list.
    pub fn window_focused(&mut self) {
        self.onboarding_focused();
        self.browser_focused();
        self.accounts_focused();
        self.updates_refresh_all();
    }
}

/// The question `confirmQuit` asks before a quit (`quit-flow.cjs`).
pub fn quit_dialog() -> MessageDialog {
    MessageDialog::new("Quit Milagre?")
        .detail("Agents keep running in the background.")
        .buttons([MessageButton::default_action("Quit"), MessageButton::cancel("Cancel")])
}

/// macOS Quit (⌘Q, the menu, the Dock): asks first; a logout or shutdown, or a run with no dialog, quits.
fn quit_request(_: &mut State, reason: QuitReason, _: &mut Tx) -> QuitResponse {
    if reason.is_session_end() {
        return QuitResponse::Quit;
    }
    match quit_dialog().try_show() {
        MessageResult::Clicked(0) | MessageResult::Unsupported => QuitResponse::Quit,
        _ => QuitResponse::Defer,
    }
}

fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let gallery = gallery::poll(s, clock, tx);
    let markdown = crate::markdown::poll(s, clock, tx);
    let review = crate::workspace::panel::changes::poll(s, clock, tx) | crate::workspace::panel::diff::poll(s, tx);
    let column = crate::workspace::chat::transcript::state::poll(s, clock, tx) | crate::workspace::chat::pills::poll(s);
    #[cfg(feature = "live")]
    let live = crate::live::shell::poll(s, tx);
    #[cfg(not(feature = "live"))]
    let live = false;
    let live = crate::workspace::chat::composer::poll(s) | crate::workspace::chat::composer::btw::poll(s) | live;
    let sidebar = s.sidebar_poll(clock, tx);
    let browser = crate::workspace::panel::browser::poll(s, clock, tx);
    let terminals = crate::workspace::panel::terminal::poll(s, clock, tx);
    let terminals = crate::routines::poll(s) | terminals | crate::workspace::panel::simulator::poll(s, clock, tx);
    let terminals = crate::workspace::panel::designs::poll(s, clock, tx) | terminals;
    let sidebar = crate::notices::poll(s, clock, tx) | sidebar | crate::settings::calls::poll(s, clock, tx);
    let terminals = dictation::poll(s, clock, tx) | terminals;
    let canvas = crate::canvas::poll(s, clock, tx) | crate::link::poll(s, tx);
    let timers = crate::ui::timers::poll(s, |s| &mut s.timers, clock, tx) | s.dialogs_land() | s.onboarding_land();
    let timers = s.palette_search_poll() | crate::dialogs::issues::poll(s) | timers;
    let timers = crate::pull_requests::poll(s, clock, tx) | crate::angelo::poll(s) | timers;
    let timers = crate::workspace::tabs::sync::poll(s, clock, tx) | timers;
    crate::memory::poll(s, clock);
    gallery || markdown || column || live || sidebar || review || browser || terminals || canvas || timers
}
