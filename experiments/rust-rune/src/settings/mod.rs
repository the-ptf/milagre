//! Settings (WP-39 to WP-41, `components/Settings.tsx` and `settings/SettingsModal.tsx`): an in-window dialog with
//! the page list on the left, ⌘F search above it, and the page on the right.
//!
//! - `store.rs`: every value the pages edit, read from and saved to [`crate::data::DataSource`].
//! - `nav.rs` and `search.rs`: the pages, the list and the search over pages and rows.
//! - `rows.rs`: groups, rows, checkboxes, choice cards and selects in `SettingsGroup.tsx`'s look.
//! - One module per page. A page reads its data when it opens (`State::settings_go` runs its `load`) into
//!   [`Pages`], through [`State::settings_request`] (`calls.rs`) for the daemon methods main's page calls: the
//!   answers land from the app's poll, so no page waits on the UI thread.

pub mod about;
pub mod accounts;
pub mod angelo;
pub mod appearance;
pub mod browser;
pub mod calls;
pub mod chat;
pub mod church;
pub mod computers;
pub mod connectors;
pub mod devices;
pub mod editors;
pub mod follow;
pub mod general;
pub mod keybindings;
pub mod models;
pub mod nav;
pub mod notifications;
pub mod previews;
pub mod projects;
pub mod rows;
pub mod scenes;
pub mod search;
pub mod secrets;
pub mod skills;
pub mod snooze;
pub mod store;
pub mod styles;
pub mod usage;
pub mod voice;
pub mod worktrees;

#[cfg(test)]
mod follow_tests;
#[cfg(test)]
mod testing;
#[cfg(test)]
mod tests;

use crate::workspace::CHROME_HEIGHT;
use rune::{Color, Cx, El, Key, KeyEvent, Transition, Tx, col, el, row, text, text_input};

use crate::app::State;
use crate::data::{LOCAL, Polled, Project, poll_once};
use crate::icons::{self, IconSize};
use crate::settings::rows::surfaces;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_overlay, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, CONTROL_XS, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_13, weight};
use crate::ui::motion::{SWAP, spring};
use crate::ui::overlay::{self, Layer, Surfaces};
use crate::ui::scroll::{scroll_area, scroll_area_watched};
use nav::{NAV_WIDTH, Section};
use search::{Entry, Hit};
use store::SettingsStore;

pub use rune::TextEdit;

/// The computer or Project a Computer or Project page shows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum Target {
    #[default]
    None,
    Computer(String),
    Project(String),
}

/// The dialog's widest and tallest, and its margin from the window's sides (`SettingsModal`). Above and below it
/// keeps clear of the window strip: the larger of the margin and [`CHROME_HEIGHT`].
pub const DIALOG_WIDTH: f32 = 1120.0;
pub const DIALOG_HEIGHT: f32 = 800.0;
pub const DIALOG_MARGIN: f32 = 24.0;

/// The dialog's size in a `w` by `h` window.
pub fn dialog_size(w: f32, h: f32) -> (f32, f32) {
    let vertical = DIALOG_MARGIN.max(CHROME_HEIGHT);
    ((w - DIALOG_MARGIN * 2.0).min(DIALOG_WIDTH), (h - vertical * 2.0).min(DIALOG_HEIGHT))
}
/// The page column's widest.
pub const PAGE_WIDTH: f32 = 680.0;
/// The search field's key.
pub const SEARCH: &str = "settings/search";
/// How long a row a search hit jumped to stays lit (`useFoundRow`'s 2600 ms).
pub const FOUND_FOR: f64 = 2.6;
/// The part of [`FOUND_FOR`] the light holds before it eases out (`settings-found`'s `0%, 45%` keyframe).
pub const FOUND_HOLD: f64 = FOUND_FOR * 0.45;

/// How long after a hit lands its row's light pulses: a frame, so the row is drawn and bound to the light first (a
/// binding mounted after a pulse starts at its resting value).
pub const GLOW_AFTER: f64 = 1.0 / 60.0;

/// Main's classic scroll bar, `::-webkit-scrollbar { width: 10px }`, which takes its width from a scroller whose
/// content overflows.
pub const SCROLL_BAR: f32 = 10.0;

/// What the sidebar's lists leave on their right: main's stable scroll-bar gutter and the sidebar's 1 px border,
/// which takes layout there.
const NAV_GUTTER: f32 = SCROLL_BAR + 1.0;

/// How far the page column sits left of centre: half of what main's scroll bar takes from it while the page
/// overflows, set from the scroller each frame so it never runs the view.
#[derive(Clone, Debug)]
pub struct Gutter(rune::Live<[f32; 2]>);

impl Default for Gutter {
    fn default() -> Self {
        Gutter(rune::Live::new([0.0; 2]))
    }
}

impl Gutter {
    fn follow(&self, at: rune::ScrollPos) {
        let spare = (at.viewport[0] - PAGE_WIDTH).clamp(0.0, SCROLL_BAR);
        let shift = if at.max[1] > 0.0 { -spare / 2.0 } else { 0.0 };
        if self.0.get() != [shift, 0.0] {
            self.0.set([shift, 0.0]);
        }
    }
}

/// The light a search hit puts on its row: `accent` mixed 24% into transparent, pulsed when a hit lands so it holds
/// for [`FOUND_HOLD`] and eases out over the rest of [`FOUND_FOR`] without the view running again.
#[derive(Clone, Debug)]
pub struct Glow(rune::Live<rune::Color>);

impl Default for Glow {
    fn default() -> Self {
        Glow(rune::Live::new(rune::Color::TRANSPARENT))
    }
}

impl Glow {
    /// Lights in `accent` at once, then fades.
    pub fn pulse(&self, accent: rune::Color) {
        let hold = std::time::Duration::from_secs_f64(FOUND_HOLD);
        self.0.pulse(accent.alpha(0.24), accent.alpha(0.0), hold);
    }

    /// What a lit row's fill and ring follow.
    pub fn binding(&self) -> rune::live::Binding<rune::Color> {
        let fade = rune::Curve::tween((FOUND_FOR - FOUND_HOLD) as f32, rune::Easing::EASE_OUT);
        self.0.smooth_with(rune::Anim::INSTANT).rest_with(fade)
    }
}

/// What each page read when it opened, and what it is editing.
#[derive(Clone, Debug, Default)]
pub struct Pages {
    pub usage: usage::Model,
    pub models: models::Model,
    pub accounts: accounts::Model,
    pub skills: skills::Model,
    pub connectors: connectors::Model,
    pub secrets: secrets::Model,
    pub browser: browser::Model,
    pub worktrees: worktrees::Model,
    pub devices: devices::Model,
    pub computers: computers::Model,
    pub projects: projects::Model,
    pub angelo: angelo::Model,
    pub voice: voice::Model,
}

/// Settings as the window holds it.
#[derive(Clone, Debug, Default)]
pub struct Settings {
    pub open: bool,
    pub section: Section,
    pub target: Target,
    pub store: SettingsStore,
    pub query: TextEdit,
    /// The row a search result jumped to, by title, until another page opens.
    pub highlight: Option<String>,
    /// The jumped-to row is still lit: it fades out after [`FOUND_FOR`] (`settings-found`).
    pub found: bool,
    pub glow: Glow,
    pub gutter: Gutter,
    /// The select open on the page.
    pub surfaces: Surfaces,
    pub keys: keybindings::Keys,
    pub custom: appearance::CustomEdit,
    /// Why the last save failed.
    pub error: Option<String>,
    /// The chime Notifications last played.
    pub played: Option<String>,
    /// The search text the active hit was picked for, and its index; another text starts back at the first hit.
    pub pointer: (String, usize),
    /// The time Snooze options read, in ms since the epoch, and the zone's offset in minutes; the system's when unset.
    pub clock: Option<i64>,
    /// The editors installed on this computer, found when the window starts.
    pub editors: Vec<editors::Editor>,
    pub zone: Option<i32>,
    /// Church shows Angelo's page.
    pub angelo: bool,
    pub pages: Pages,
    /// The [`crate::data::HOST_SETTINGS`] reads the store was read after.
    pub host_read: u64,
    pub followed: follow::Followed,
}

impl Settings {
    /// Shows `section`, on `target` for a Computer or Project page.
    pub fn go(&mut self, section: Section, target: Target) {
        self.section = section;
        self.target = target;
        self.highlight = None;
        self.angelo = false;
        self.surfaces.close();
    }
}

fn query(s: &mut State) -> &mut TextEdit {
    &mut s.settings.query
}

impl State {
    /// This state with the saved settings applied: the store, the Appearance it draws with, Auto update and this
    /// computer's keybindings in the key router.
    pub fn with_saved_settings(mut self) -> State {
        self.settings.host_read = self.source.topic(crate::data::HOST_SETTINGS);
        if let Polled::Ready(Ok(saved)) = poll_once(self.source.read_settings()) {
            self.settings.store = SettingsStore::read(&saved);
        }
        self.settings.custom = appearance::CustomEdit::of(&self.settings.store.appearance);
        self.settings.editors = editors::installed();
        self.apply_settings();
        self.read_keybindings(keybindings::ALL);
        self
    }

    /// Opens Settings, on `section` when given.
    pub fn open_settings(&mut self, section: Option<Section>) {
        self.settings.open = true;
        match section {
            Some(section) => self.settings_go(section, Target::None),
            None => self.settings_load(),
        }
        self.settings.query.focused = true;
    }

    /// Shows `section`, on `target` for a Computer or Project page, and reads what it shows.
    pub fn settings_go(&mut self, section: Section, target: Target) {
        self.settings.go(section, target);
        self.settings_load();
    }

    /// Reads the open page's data again.
    pub fn settings_load(&mut self) {
        match self.settings.section {
            Section::Usage => usage::load(self),
            Section::Models => models::load(self),
            Section::Accounts => accounts::load(self),
            Section::Skills => skills::load(self),
            Section::Mcp => connectors::load(self),
            Section::Secrets => secrets::load(self),
            Section::Browser => browser::load(self),
            Section::Worktrees => worktrees::load(self),
            Section::Devices => devices::load(self),
            Section::ThisMac | Section::Computer => computers::load(self),
            Section::Project => projects::load(self),
            Section::Voice => voice::load(self),
            Section::Experimental => angelo::load(self),
            _ => {}
        }
    }

    /// Shows Angelo's page under Church and reads it.
    pub fn settings_open_angelo(&mut self) {
        self.settings.angelo = true;
        angelo::load(self);
    }

    /// Whether Settings is open on `section`: a page's ticking timers stop once it isn't.
    pub fn settings_showing(&self, section: Section) -> bool {
        self.settings.open && self.settings.section == section
    }

    /// Now, in ms since the epoch, for the ages a page shows: the settings clock when a test or scene sets one.
    pub fn settings_now(&self) -> i64 {
        self.settings
            .clock
            .unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64))
    }

    /// One daemon call answered in place, for snapshot scenes that set the fixture up before a page opens. Pages
    /// call through [`State::settings_request`]; a source still working answers that it is loading.
    pub fn settings_call(&self, computer: &str, method: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        match poll_once(self.source.settings_call(computer.into(), method.into(), args)) {
            Polled::Ready(answer) => answer,
            Polled::Pending(_) => Err(anyhow::anyhow!("Still loading.")),
        }
    }

    pub fn close_settings(&mut self) {
        let settings = &mut self.settings;
        settings.open = false;
        settings.surfaces.close();
        settings.query = TextEdit::default();
        settings.highlight = None;
        settings.keys.stop();
    }

    /// Writes the store into what the window draws with.
    /// Reads the settings again once the ones the host keeps have landed, and applies them. True when it did.
    pub fn follow_host_settings(&mut self) -> bool {
        let read = self.source.topic(crate::data::HOST_SETTINGS);
        if read == self.settings.host_read {
            return false;
        }
        self.settings.host_read = read;
        let Polled::Ready(Ok(saved)) = poll_once(self.source.read_settings()) else { return false };
        self.settings.store = SettingsStore::read(&saved);
        self.apply_settings();
        true
    }

    pub fn apply_settings(&mut self) {
        self.settings.store.appearance.apply(&mut self.ap);
        self.host.updates.set_auto(self.settings.store.auto_update);
    }

    /// Changes the store, saves what changed and applies it at once. A failed save keeps the change on screen and
    /// says why.
    pub fn settings_change(&mut self, change: impl FnOnce(&mut SettingsStore)) {
        let before = self.settings.store.clone();
        change(&mut self.settings.store);
        let patch = self.settings.store.patch_since(&before);
        if patch.is_empty() {
            return;
        }
        self.apply_settings();
        let save = self.source.save_settings(patch);
        self.settings_await("settings/save", save, |s, saved| {
            s.settings.error = saved.err().map(|error| format!("Couldn't save settings: {error}"));
        });
    }

    /// Paired computers as `(id, name, connected)`.
    pub fn settings_computers(&self) -> Vec<(String, String, bool)> {
        match poll_once(self.source.computers()) {
            Polled::Ready(Ok(snapshot)) => {
                snapshot.computers.iter().map(|c| (c.id.to_string(), c.name.to_string(), !snapshot.is_offline(&c.id))).collect()
            }
            _ => Vec::new(),
        }
    }

    /// This computer's name, as This Mac's search keywords.
    pub fn settings_this_mac(&self) -> String {
        match poll_once(self.source.computers()) {
            Polled::Ready(Ok(snapshot)) => snapshot.this_mac.to_string(),
            _ => String::new(),
        }
    }

    /// This computer's recent Projects, as the nav lists them.
    pub fn settings_projects(&self) -> Vec<Project> {
        match poll_once(self.source.recent_projects(LOCAL.into())) {
            Polled::Ready(Ok(projects)) => projects.into_iter().filter(|p| !p.hidden).collect(),
            _ => Vec::new(),
        }
    }

    /// The hits for the search field's text.
    pub fn settings_hits(&self) -> Vec<Hit> {
        let query = self.settings.query.text.trim();
        if query.is_empty() {
            return Vec::new();
        }
        let computers: Vec<(String, String)> = self.settings_computers().into_iter().map(|(id, name, _)| (id, name)).collect();
        let projects: Vec<(String, String)> =
            self.settings_projects().into_iter().map(|p| (p.path.to_string(), p.name.to_string())).collect();
        search::search(&search::entries(&self.settings_this_mac(), &computers, &projects), query, search::LIMIT)
    }

    /// The hit the arrow keys and Enter act on.
    pub fn settings_active(&self, hits: usize) -> Option<usize> {
        let (query, index) = &self.settings.pointer;
        let index = if *query == self.settings.query.text { *index } else { 0 };
        (hits > 0).then(|| index.min(hits - 1))
    }

    /// Moves the active hit by `step`, wrapping at both ends.
    pub fn settings_move(&mut self, step: isize) {
        let hits = self.settings_hits().len();
        let Some(active) = self.settings_active(hits) else { return };
        let next = (active as isize + step).rem_euclid(hits as isize) as usize;
        self.settings.pointer = (self.settings.query.text.clone(), next);
    }

    /// Opens the active hit.
    pub fn settings_open_active(&mut self, tx: &mut Tx) {
        let hits = self.settings_hits();
        if let Some(index) = self.settings_active(hits.len()) {
            self.settings_jump(&hits[index].entry, tx);
        }
    }

    /// Lights the row `title` names for [`FOUND_FOR`].
    pub fn settings_light(&mut self, title: &str) {
        self.settings.highlight = Some(title.to_owned());
        self.settings.found = true;
        self.timers
            .after("settings/glow", GLOW_AFTER, |s| s.settings.glow.pulse(crate::theme::Look::new(*s.ap, s.drawn_dark.get()).t.accent));
        self.timers.after("settings/found", FOUND_FOR, |s| s.settings.found = false);
    }

    /// Opens what a search hit names, lights its row and scrolls to it.
    pub fn settings_jump(&mut self, entry: &Entry, tx: &mut Tx) {
        self.settings_go(entry.page, entry.target.clone());
        let row = entry.target == Target::None && entry.title != entry.page.title();
        if row {
            self.settings_light(&entry.title);
            tx.scroll_center(rows::row_key(&entry.title));
        }
        self.settings.query = TextEdit::default();
    }
}

fn clear_query(s: &mut State) {
    let mut query = TextEdit::default();
    query.focused = true;
    s.settings.query = query;
}

fn search_keys(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if ev.mods.cmd || ev.mods.ctrl || ev.mods.alt || ev.mods.logo {
        return false;
    }
    match ev.key {
        Key::Down => s.settings_move(1),
        Key::Up => s.settings_move(-1),
        Key::Enter => s.settings_open_active(tx),
        Key::Escape if !s.settings.query.text.is_empty() => clear_query(s),
        _ => return false,
    }
    true
}

fn search_field(look: Look, s: &State) -> El {
    let t = look.t;
    let input = text_input(&s.settings.query, look.ui(weight(TEXT_13, REGULAR)))
        .key(SEARCH)
        .label("Search settings")
        .placeholder("Search settings", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(query);
    let clear = (!s.settings.query.text.is_empty()).then(|| {
        crate::ui::icon_button(look, "settings/search-clear", &icons::CANCEL_01, "Clear search", CONTROL_XS).on_press_tx(
            |s: &mut State, tx: &mut Tx| {
                clear_query(s);
                tx.focus(SEARCH, true);
            },
        )
    });
    row()
        .key("settings/search-box")
        .h(CONTROL_MD)
        .ml(8.0)
        .mr(18.0)
        .mb(4.0)
        .pl(7.0)
        .pr(10.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, Color::TRANSPARENT)
        .on_key_preview(search_keys)
        .child(el().w(18.0).child(icons::glyph(&icons::SEARCH_01, IconSize::S16, t.ink3)))
        .child(input)
        .children(clear)
}

fn hit_glyph(look: Look, entry: &Entry, computers: &[(String, String, bool)]) -> El {
    let ink = look.t.ink2;
    match &entry.target {
        Target::Computer(id) if entry.page == Section::Computer => {
            nav::computer_dot(look, ink, computers.iter().any(|(c, _, connected)| c == id && *connected))
        }
        Target::Project(_) => nav::project_glyph(look, &entry.title, 18.0, RADIUS_CHIP),
        _ => icons::glyph(entry.page.icon(), IconSize::S16, ink),
    }
}

fn hit_row(look: Look, index: usize, active: bool, hit: &Hit, computers: &[(String, String, bool)]) -> El {
    let t = look.t;
    let trail = search::trail(&hit.entry);
    let entry = hit.entry.clone();
    let byte = |char_at: usize| hit.entry.title.char_indices().nth(char_at).map_or(hit.entry.title.len(), |(at, _)| at);
    let spans = hit
        .ranges
        .iter()
        .filter(|(start, end)| end > start)
        .map(|&(start, end)| rune::Span::new(byte(start), byte(end)).weight(SEMIBOLD).color(t.ink))
        .collect();
    let title = rune::rich(hit.entry.title.clone(), spans)
        .key(format!("settings/hit/{index}/title"))
        .font(look.ui(weight(TEXT_13, MEDIUM)))
        .color(t.ink2)
        .nowrap()
        .truncate();
    let row =
        row()
            .key(format!("settings/hit/{index}"))
            .role("button")
            .label(hit.entry.title.clone())
            .description(trail.clone())
            .focusable(true)
            .mx(8.0)
            .px(8.0)
            .py(6.0)
            .gap(6.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .press(t.hover2)
            .no_window_drag()
            .child(el().w(20.0).h(20.0).center().child(hit_glyph(look, &hit.entry, computers)))
            .child(col().grow(1.0).min_w(0.0).child(title).children(
                (trail != hit.entry.title).then(|| text(trail).key(format!("settings/hit/{index}/trail")).meta12(look).truncate()),
            ))
            .on_hover(move |s: &mut State| s.settings.pointer = (s.settings.query.text.clone(), index))
            .on_press_tx(move |s: &mut State, tx: &mut Tx| s.settings_jump(&entry, tx));
    if active { row.fill(t.hover2).current(rune::Current::True) } else { row }
}

fn hits(look: Look, s: &State) -> El {
    let hits = s.settings_hits();
    if hits.is_empty() {
        return col()
            .key("settings/hits")
            .child(text("No settings match.").font(look.ui(TEXT_13)).color(look.t.ink3).mx(16.0).mt(12.0).role("status"));
    }
    let computers = s.settings_computers();
    let active = s.settings_active(hits.len());
    let list = hits
        .iter()
        .enumerate()
        .fold(col().key("settings/hits").role("list").label("Settings search results").pb(8.0).pr(NAV_GUTTER), |list, (i, hit)| {
            list.child(hit_row(look, i, active == Some(i), hit, &computers))
        });
    scroll_area(look, "settings/hits-scroll", list, 0.0).grow(1.0)
}

fn sidebar(look: Look, s: &State) -> El {
    let t = look.t;
    let query = !s.settings.query.text.trim().is_empty();
    let body = if query {
        hits(look, s)
    } else {
        let update_ready = s.host.updates.state().ready();
        let list = nav::list(look, &s.settings, &s.settings_this_mac(), &s.settings_computers(), &s.settings_projects(), update_ready);
        scroll_area(look, "settings/nav-scroll", list.pr(NAV_GUTTER), 0.0).grow(1.0)
    };
    col()
        .key("settings/sidebar")
        .label("Settings navigation")
        .w(NAV_WIDTH)
        .h_full()
        .pt(12.0)
        .fill(t.page)
        .border_sides([0.0, 1.0, 0.0, 0.0], t.line)
        .child(search_field(look, s))
        .child(body)
}

fn page_body(s: &State, look: Look, layer: &mut Layer) -> El {
    match s.settings.section {
        Section::General => general::page(s, look, layer),
        Section::Appearance => appearance::page(s, look, layer),
        Section::Chat => chat::page(s, look, layer),
        Section::Notifications => notifications::page(s, look, layer),
        Section::Keybindings => keybindings::page(s, look, layer),
        Section::Experimental if s.settings.angelo => angelo::page(s, look, layer),
        Section::Experimental => church::page(s, look),
        Section::About => about::page(s, look, layer),
        Section::Usage => usage::page(s, look, layer),
        Section::Models => models::page(s, look, layer),
        Section::Accounts => accounts::page(s, look, layer),
        Section::Skills => skills::page(s, look, layer),
        Section::Mcp => connectors::page(s, look, layer),
        Section::Secrets => secrets::page(s, look, layer),
        Section::Browser => browser::page(s, look, layer),
        Section::Worktrees => worktrees::page(s, look, layer),
        Section::Devices => devices::page(s, look, layer),
        Section::ThisMac | Section::Computer => computers::page(s, look, layer),
        Section::Project => projects::page(s, look, layer),
        Section::Voice => voice::page(s, look, layer),
    }
}

fn content(s: &State, look: Look, layer: &mut Layer) -> El {
    let _t = look.t;
    if s.settings.section == Section::Usage {
        return col().key("settings/page/usage").grow(1.0).min_w(0.0).h_full().child(usage::page(s, look, layer));
    }
    let page = col()
        .key(format!("settings/page/{}", s.settings.section.id()))
        .w_full()
        .max_w(PAGE_WIDTH)
        .px(32.0)
        .pt(32.0)
        .pb(40.0)
        .child(page_body(s, look, layer))
        .children(s.settings.error.as_ref().map(|error| text(error.clone()).error12(look).mt(16.0).role("alert").wrap()));
    let gutter = s.settings.gutter.clone();
    let centred = row().w_full().justify_center().child(page.live_offset(&gutter.0));
    scroll_area_watched(look, "settings/content", centred, 0.0, move |at| gutter.follow(at)).grow(1.0).min_w(0.0).h_full()
}

fn on_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if ev.is_command('f') {
        s.settings.query.focused = true;
        tx.focus(SEARCH, true);
        return true;
    }
    false
}

/// The dialog over `base` while Settings is open, with the command palette over it as main's ⌘K; `base` alone
/// otherwise.
pub fn mount(s: &State, look: Look, base: El, cx: &mut Cx<State>) -> El {
    if !s.settings.open {
        return base;
    }
    overlay::install(cx, look);
    let t = look.t;
    let (w, h) = cx.window_size();
    let mut layer = Vec::new();
    let body = content(s, look, &mut layer);
    let (dw, dh) = dialog_size(w, h);
    let close = crate::ui::icon_button(look, "settings/close", &icons::CANCEL_01, "Close Settings", CONTROL_SM)
        .absolute(dw - 12.0 - CONTROL_SM, 12.0)
        .on_press(|s: &mut State| s.close_settings());
    let surface = col()
        .key("settings")
        .role("dialog")
        .label("Settings")
        .w(dw)
        .h(dh)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .child(row().w_full().h_full().min_h(0.0).child(sidebar(look, s)).child(body))
        .child(close)
        .on_key(on_key)
        .transition(Transition::scale(0.96).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    let surface = with_shadows(surface, shadow_overlay(t)).modal_tx(true, |s: &mut State, _: &mut Tx| s.close_settings());
    let scrim = el()
        .key("settings-scrim")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .fill(t.scrim)
        .backdrop_blur(BLUR_OVERLAY)
        .a11y_hidden()
        .transition(Transition::opacity())
        .token_motion(spring(SWAP, look.ap.motion));
    let mut all = vec![scrim, el().absolute(0.0, 0.0).w_full().h_full().center().child(surface)];
    all.append(&mut layer);
    crate::palette::overlay(s, look, &mut all);
    overlay::mount(base, all, surfaces)
}
