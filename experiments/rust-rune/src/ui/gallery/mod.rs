//! The kit gallery: every primitive, overlay and the dock on one window, for visual review against DESIGN.md.
//! `milagre-rune --snap out.png --scene gallery --theme dark` draws it; the `gallery-*` scenes open one overlay
//! each. It is a [`State`] mode: with [`State::gallery`] set, the window draws the gallery instead of the shell.

mod controls;
mod overlays;

#[cfg(test)]
mod tests;

use rune::{Cx, El, TextEdit, Tx};

use crate::app::State;
use crate::ui::choice::Check;
use crate::ui::overlay::Surfaces;
use crate::ui::overlay::toast::{ToastSpec, Toasts};
use crate::workspace::dock::{Dock, PanelKind};

/// What the gallery shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Page {
    /// Every control, with overlays opened from it.
    #[default]
    Controls,
    /// The dock with its toggles.
    Dock,
}

/// Everything the gallery's controls change.
pub struct Gallery {
    pub page: Page,
    pub surfaces: Surfaces,
    pub tab: usize,
    pub segment: usize,
    pub segment_large: usize,
    pub radio: usize,
    pub checks: [Check; 3],
    pub filter: bool,
    pub pinned: bool,
    pub size: f64,
    pub dragging: bool,
    pub name: TextEdit,
    pub branch: TextEdit,
    pub search: TextEdit,
    pub note: TextEdit,
    pub model: usize,
    pub dialog: bool,
    pub sheet: bool,
    pub card: bool,
    pub tooltip: bool,
    pub toasts: Toasts,
    pub dock: Dock,
}

impl Default for Gallery {
    fn default() -> Gallery {
        Gallery {
            page: Page::Controls,
            surfaces: Surfaces::default(),
            tab: 0,
            segment: 0,
            segment_large: 1,
            radio: 0,
            checks: [Check::On, Check::Off, Check::Mixed],
            filter: true,
            pinned: true,
            size: 14.0,
            dragging: false,
            name: TextEdit::new("milagre-ade"),
            branch: TextEdit::new(""),
            search: TextEdit::new(""),
            note: TextEdit::new("Keep the Chat at 420 when a third panel opens."),
            model: 1,
            dialog: false,
            sheet: false,
            card: false,
            tooltip: false,
            toasts: Toasts::default(),
            dock: Dock::new(None),
        }
    }
}

/// The gallery of a window that shows it.
pub fn gallery(s: &mut State) -> &mut Gallery {
    s.gallery.get_or_insert_with(Box::default)
}

pub fn surfaces(s: &mut State) -> &mut Surfaces {
    &mut gallery(s).surfaces
}

pub fn dock(s: &mut State) -> &mut Dock {
    &mut gallery(s).dock
}

/// The app's poll: runs the toasts' timers.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    s.gallery.as_mut().is_some_and(|g| g.toasts.tick(clock, tx))
}

/// The window in gallery mode.
pub fn view(s: &State, g: &Gallery, cx: &mut Cx<State>) -> El {
    let look = s.look(cx.system_dark());
    crate::ui::overlay::install(cx, look);
    let mut layer = Vec::new();
    let base = match g.page {
        Page::Controls => controls::page(look, g, &mut layer),
        Page::Dock => overlays::dock_page(look, g, cx.window_size().0),
    };
    overlays::modals(look, g, &mut layer);
    crate::ui::overlay::mount(base, layer, surfaces)
}

fn open(s: &mut State, change: impl FnOnce(&mut Gallery)) {
    change(gallery(s));
}

fn toasts(g: &mut Gallery) {
    let pushed = ToastSpec {
        icon: Some(&crate::icons::GIT_BRANCH),
        title: "Pushed milagre/kit".into(),
        detail: Some("3 commits to origin".into()),
        action: Some("Open PR".into()),
        error: false,
    };
    g.toasts.push_at(ToastSpec { icon: Some(&crate::icons::COPY_01), title: "Copied link".into(), ..ToastSpec::default() }, 0.0);
    g.toasts.push_at(pushed, 0.0);
    g.toasts.push_at(
        ToastSpec {
            title: "Couldn't archive the Chat".into(),
            detail: Some("The Worktree has uncommitted changes.".into()),
            error: true,
            ..ToastSpec::default()
        },
        0.0,
    );
}

pub fn scene_gallery(s: &mut State) {
    open(s, |g| g.tooltip = true);
}

pub fn scene_menu(s: &mut State) {
    open(s, |g| g.surfaces.open("menu"));
}

pub fn scene_select(s: &mut State) {
    open(s, |g| g.surfaces.open("model"));
}

pub fn scene_context(s: &mut State) {
    open(s, |g| g.surfaces.open_at("context", 1040.0, 720.0));
}

pub fn scene_popover(s: &mut State) {
    open(s, |g| {
        g.surfaces.open("filters");
        g.card = true;
    });
}

pub fn scene_dialog(s: &mut State) {
    open(s, |g| {
        g.dialog = true;
        toasts(g);
    });
}

pub fn scene_sheet(s: &mut State) {
    open(s, |g| g.sheet = true);
}

pub fn scene_dock(s: &mut State) {
    open(s, |g| {
        g.page = Page::Dock;
        let room = crate::app::WINDOW_SIZE.0;
        g.dock.open(PanelKind::Changes, room);
        g.dock.open(PanelKind::Browser, room);
    });
}
