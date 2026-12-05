//! The canvas (WP-47, `components/CanvasView.tsx`): every Project with a Chat the sidebar lists as a section of
//! Worktree cards, the Links between them as lines, in place of the Chat under the top bar's Canvas button.
//!
//! - `model.rs`: the sections, cards and lines this frame draws, from the snapshot, the sidebar's states and runs.
//! - `view.rs`: the surface: pan and zoom, the lines and their labels, the handles a Link is drawn from, the zoom bar.
//! - `nodes.rs`: a section's header, a Worktree card and its Chat rows.
//! - `chrome.rs`: the bar in the top strip (Back, Chat mode…, Remove Link, Show Chats) and the Chat mode dialog.
//!
//! The canvas reads `canvas:snapshot` when it opens and every minute, `linked:snapshot` with it, and writes Links,
//! Chat modes and positions through [`crate::data::DataSource::canvas_write`].

pub mod chrome;
pub mod model;
pub mod nodes;
pub mod scenes;
pub mod view;

#[cfg(test)]
mod tests;

use rune::{KeyEvent, Tx};

use crate::app::State;
use crate::data::{
    CanvasLink, CanvasSnapshot, CanvasWrite, ChatId, ChatMode, LOCAL, LinkEnd, LinkedWork, Millis, NamedLink, Point, ScopeKey,
};
use crate::logic::canvas::CanvasFilter;
use crate::logic::canvas::chat_mode::shared_chat_eligibility;
use crate::logic::canvas::layout::{self, Placed, Side};
use crate::theme::MotionSpeed;
use crate::workspace::panel::changes::load::Read;

/// How often the canvas reads its snapshot again, and its times tick (`CANVAS_REFRESH_MS`).
pub const REFRESH_SECS: f64 = 60.0;
/// xyflow's `minZoom`, `maxZoom` and the zoom buttons' step.
pub const ZOOM_MIN: f32 = 0.5;
pub const ZOOM_MAX: f32 = 2.0;
pub const ZOOM_STEP: f32 = 1.2;
/// `NEGOTIATION_ROUNDS`.
pub const NEGOTIATION_ROUNDS: u32 = 10;
/// An active Link's dashes travel one period (`6 4`) in 900 ms (`milagre-link-flow`).
pub const DASH_ON: f32 = 6.0;
pub const DASH_OFF: f32 = 4.0;
pub const FLOW_SECS: f64 = 0.9;
/// How far a press travels before it drags rather than clicks (xyflow's `nodeDragThreshold`).
pub const DRAG_SLOP: f32 = 1.0;

const REFRESH: &str = "canvas/refresh";
const FLOW: &str = "canvas/flow";
const FLOW_FRAME: f64 = 1.0 / 30.0;

/// The surface's pan and zoom: a world point `p` shows at `p * zoom + (x, y)`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub x: f32,
    pub y: f32,
    pub zoom: f32,
}

impl View {
    pub fn to_world(self, x: f32, y: f32) -> [f32; 2] {
        [(x - self.x) / self.zoom, (y - self.y) / self.zoom]
    }

    /// Zooms by `factor` about the surface point `(x, y)`, between the canvas's limits.
    pub fn zoom_at(self, factor: f32, x: f32, y: f32) -> View {
        let zoom = (self.zoom * factor).clamp(ZOOM_MIN, ZOOM_MAX);
        let [wx, wy] = self.to_world(x, y);
        View { x: x - wx * zoom, y: y - wy * zoom, zoom }
    }
}

/// A Link being drawn from a handle: where it starts and where the pointer is, on the canvas.
#[derive(Clone, Debug, PartialEq)]
pub struct Connect {
    pub from: String,
    pub side: Side,
    pub start: [f32; 2],
    pub at: [f32; 2],
}

/// A section or card being dragged: where it was when the press began.
#[derive(Clone, Debug, PartialEq)]
pub struct NodeDrag {
    pub id: String,
    pub start: Point,
    pub moved: bool,
}

/// The Chat mode dialog over a Link.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ModeDialog {
    pub link: String,
    pub busy: bool,
    pub error: Option<String>,
}

/// A write in flight, and what its answer does.
#[derive(Clone, Debug, PartialEq)]
enum Call {
    Connect { a: LinkEnd, b: LinkEnd },
    Remove,
    Mode,
    Quiet,
}

/// The canvas's state.
#[derive(Default)]
pub struct Canvas {
    pub open: bool,
    /// The Link workspace's Link: only its Projects and its membership lines.
    pub focus: Option<NamedLink>,
    pub snapshot: Read<CanvasSnapshot>,
    pub work: Read<LinkedWork>,
    /// The `canvas:links-changed` and `linked:changed` pushes the canvas was read after.
    pushes: (u64, u64),
    pub error: Option<String>,
    pub filter: CanvasFilter,
    /// `None` until the surface first lays out, when it fits everything.
    pub view: Option<View>,
    pub size: Option<(f32, f32)>,
    pub selected: Option<String>,
    pub mode: Option<ModeDialog>,
    /// The node under the pointer, whose handles show.
    pub hovered: Option<String>,
    /// The handle under the pointer.
    pub handle: Option<(String, Side)>,
    /// The Chat row under the pointer, whose title underlines.
    pub row_hover: Option<String>,
    pub connecting: Option<Connect>,
    pub dragging: Option<NodeDrag>,
    pub pan: Option<View>,
    /// Where the user put nodes this session, ahead of the saved positions (`dragged`).
    pub moved: Placed,
    /// A fixed clock for scenes and tests.
    pub clock: Option<Millis>,
    pub now: Millis,
    /// How far the active Links' dashes have travelled.
    pub phase: f32,
    calls: Vec<(Call, Read<Option<Vec<CanvasLink>>>)>,
}

impl Canvas {
    /// The links the canvas draws.
    pub fn links(&self) -> &[CanvasLink] {
        self.snapshot.ok().map_or(&[], |snapshot| snapshot.links.as_slice())
    }

    pub fn link(&self, id: &str) -> Option<&CanvasLink> {
        self.links().iter().find(|link| link.id == id)
    }
}

fn wall_clock() -> Millis {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as Millis)
}

impl State {
    pub fn canvas_now(&self) -> Millis {
        self.canvas.clock.unwrap_or_else(wall_clock)
    }

    /// The top bar's Canvas button, ⌘⇧L or the palette: the canvas in place of the Chat.
    pub fn open_canvas(&mut self) {
        if self.routines.open {
            self.leave_routines();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        self.canvas.open = true;
        self.canvas.focus = self.link.open.as_ref().map(|link| link.opened.link.clone());
        self.canvas.selected = None;
        self.canvas.mode = None;
        self.canvas.error = None;
        self.canvas.view = None;
        self.canvas.now = self.canvas_now();
        self.canvas_refresh();
        self.timers.every(REFRESH, REFRESH_SECS, refresh_tick);
    }

    /// Back to the Chat: Back, Escape, the Canvas button again, or a Chat opened from a card.
    pub fn close_canvas(&mut self) {
        self.canvas.open = false;
        self.canvas.connecting = None;
        self.canvas.dragging = None;
        self.canvas.pan = None;
        self.canvas.hovered = None;
        self.canvas.handle = None;
        self.canvas.mode = None;
        self.timers.cancel(REFRESH);
        self.timers.cancel(FLOW);
    }

    pub fn toggle_canvas(&mut self) {
        if self.canvas.open { self.close_canvas() } else { self.open_canvas() }
    }

    /// Reads the snapshot and the open work across Links again.
    pub fn canvas_refresh(&mut self) {
        let snapshot = self.source.canvas();
        self.canvas.snapshot.sticky = true;
        self.canvas.snapshot.start(snapshot);
        let work = self.source.linked_work();
        self.canvas.work.sticky = true;
        self.canvas.work.start(work);
        self.canvas_landed();
    }

    fn canvas_landed(&mut self) {
        match self.canvas.snapshot.error() {
            Some(error) => self.canvas.error = Some(error.to_owned()),
            None => {
                if let Some(snapshot) = self.canvas.snapshot.ok() {
                    self.sidebar.data.links = snapshot.links.clone();
                }
            }
        }
        self.canvas_arm_flow();
    }

    /// Runs the dashes along active Links while any is drawn, unless motion is off.
    fn canvas_arm_flow(&mut self) {
        let active = self.canvas.open && self.ap.motion != MotionSpeed::Off && self.canvas_active_links();
        if active {
            self.timers.every(FLOW, FLOW_FRAME, flow_tick);
        } else {
            self.timers.cancel(FLOW);
            self.canvas.phase = 0.0;
        }
    }

    fn canvas_active_links(&self) -> bool {
        let Some(work) = self.canvas.work.ok() else { return false };
        self.canvas.links().iter().any(|link| {
            let id = Some(link.id.as_str());
            work.negotiations.iter().any(|n| n.link_id.as_deref() == id) || work.delegations.iter().any(|d| d.link_id.as_deref() == id)
        })
    }

    fn canvas_call(&mut self, call: Call, write: CanvasWrite) {
        let mut read = Read::default();
        read.start(self.source.canvas_write(write));
        self.canvas.calls.push((call, read));
        self.canvas_settle();
    }

    /// Lands the writes that answered.
    fn canvas_settle(&mut self) -> bool {
        let mut landed = false;
        for (call, mut read) in std::mem::take(&mut self.canvas.calls) {
            read.land();
            if read.loading() {
                self.canvas.calls.push((call, read));
                continue;
            }
            landed = true;
            let links = read.ok().cloned().flatten();
            match (call, read.error()) {
                (Call::Mode, error) => self.canvas_mode_answered(error.map(str::to_owned)),
                (_, Some(error)) => self.canvas.error = Some(error.to_owned()),
                (Call::Connect { a, b }, None) => {
                    self.canvas_set_links(links);
                    self.canvas_connected(&a, &b);
                }
                (Call::Remove, None) => {
                    self.canvas_set_links(links);
                    self.canvas.selected = None;
                    self.canvas.error = None;
                }
                (Call::Quiet, None) => {}
            }
        }
        landed
    }

    fn canvas_set_links(&mut self, links: Option<Vec<CanvasLink>>) {
        let Some(links) = links else { return };
        if let Some(snapshot) = self.canvas.snapshot.ok_mut() {
            snapshot.links = links.clone();
        }
        self.sidebar.data.links = links;
        self.canvas_arm_flow();
    }

    /// After `canvas:link-add`: a Link that can share one Chat opens the Chat mode dialog on itself.
    fn canvas_connected(&mut self, a: &LinkEnd, b: &LinkEnd) {
        let made = self.canvas.links().iter().find(|link| (link.a == *a && link.b == *b) || (link.a == *b && link.b == *a)).cloned();
        let projects = self.canvas.snapshot.ok().map(|snapshot| snapshot.projects.clone()).unwrap_or_default();
        if let Some(made) = made
            && shared_chat_eligibility(&made, &projects).is_none()
        {
            self.canvas.selected = Some(made.id.clone());
            self.canvas.mode = Some(ModeDialog { link: made.id, ..ModeDialog::default() });
        }
    }

    fn canvas_mode_answered(&mut self, error: Option<String>) {
        match error {
            None => self.canvas.mode = None,
            Some(error) => {
                if let Some(mode) = &mut self.canvas.mode {
                    mode.busy = false;
                    mode.error = Some(error);
                }
            }
        }
        let snapshot = self.source.canvas();
        self.canvas.snapshot.start(snapshot);
        self.canvas_landed();
    }

    /// A Link drawn from one handle to another.
    pub fn canvas_connect(&mut self, from: &str, to: &str) {
        if from == to {
            return;
        }
        let Some(graph) = self.canvas_model().map(|model| model.graph) else { return };
        let (Some(a), Some(b)) = (graph.end_of(from), graph.end_of(to)) else { return };
        self.canvas_call(Call::Connect { a: a.clone(), b: b.clone() }, CanvasWrite::AddLink { a, b });
    }

    /// The bar's Remove Link.
    pub fn canvas_remove_link(&mut self) {
        let Some(id) = self.canvas.selected.clone() else { return };
        self.canvas_call(Call::Remove, CanvasWrite::RemoveLink { id });
    }

    /// The bar's Chat mode… on the selected Link.
    pub fn canvas_open_mode(&mut self) {
        if let Some(link) = self.canvas.selected.clone() {
            self.canvas.mode = Some(ModeDialog { link, ..ModeDialog::default() });
        }
    }

    /// The dialog's Cancel, Escape or a press outside it, unless a switch is under way.
    pub fn canvas_close_mode(&mut self) {
        if self.canvas.mode.as_ref().is_some_and(|mode| !mode.busy) {
            self.canvas.mode = None;
        }
    }

    /// One of the dialog's switches.
    pub fn canvas_change_mode(&mut self, mode: ChatMode) {
        let Some(dialog) = &mut self.canvas.mode else { return };
        if dialog.busy {
            return;
        }
        dialog.busy = true;
        dialog.error = None;
        let id = dialog.link.clone();
        self.canvas_call(Call::Mode, CanvasWrite::ChatMode { id, mode });
    }

    /// A label's Stop on a running Negotiation.
    pub fn canvas_stop_negotiation(&mut self, id: String) {
        self.canvas_call(Call::Quiet, CanvasWrite::StopNegotiation { id });
    }

    /// A press on a line selects its Link; on the canvas's background, nothing.
    pub fn canvas_select(&mut self, link: Option<String>) {
        self.canvas.selected = link;
    }

    pub fn canvas_filter(&mut self, filter: CanvasFilter) {
        self.canvas.filter = filter;
    }

    /// A drag's end: the node keeps its place, and the daemon saves it.
    pub fn canvas_save_position(&mut self, id: &str, at: Point) {
        self.canvas.moved.insert(id.to_owned(), at);
        let Some(graph) = self.canvas_model().map(|model| model.graph) else { return };
        let write = match graph.end_of(id) {
            Some(LinkEnd { project_id, worktree_path: None }) => CanvasWrite::ProjectPosition { id: project_id, at },
            Some(LinkEnd { project_id, worktree_path: Some(path) }) => {
                CanvasWrite::WorktreePosition { id: project_id, path: path.to_string(), at }
            }
            None => return,
        };
        self.canvas_call(Call::Quiet, write);
    }

    /// A section's New Chat: the tray, on that Project.
    pub fn canvas_new_chat(&mut self, path: &str) {
        self.close_canvas();
        self.composer_open_new_chat();
        if let Some(tray) = &mut self.composer.new_chat
            && let Some(index) =
                tray.projects.iter().position(|project| project.computer.as_ref() == LOCAL && project.path.as_ref() == path)
        {
            tray.project = index;
        }
    }

    /// A press on a card's Chat row (`onOpenChat`): a Link's shared conversation opens its Link workspace; in the
    /// Link workspace's canvas, its own Chat comes back to it; any other Chat opens in the card.
    pub fn canvas_open_chat(&mut self, scope: &str, id: ChatId) {
        let link = scope.strip_prefix(crate::logic::identity::scopes::PREFIX).map(str::to_owned);
        match (link, self.link.open.as_ref().map(|open| open.opened.link.id.clone())) {
            (Some(link), Some(current)) if link == current => {
                self.close_canvas();
                self.link_pick(Some(id));
            }
            (Some(link), _) => {
                self.close_canvas();
                self.open_link_workspace(&link, Some(id));
            }
            (None, _) => self.open_chat(&ScopeKey::project(LOCAL, scope).chat_key(id)),
        }
    }

    /// The surface's size; the first one fits everything in it.
    pub fn canvas_resized(&mut self, size: (f32, f32)) {
        self.canvas.size = Some(size);
        if self.canvas.view.is_none() && self.canvas.snapshot.ok().is_some() {
            self.canvas_fit();
        }
    }

    pub fn canvas_size(&self) -> (f32, f32) {
        self.canvas.size.unwrap_or_else(|| view::surface_size(self))
    }

    pub fn canvas_view(&self) -> View {
        self.canvas.view.unwrap_or_else(|| self.canvas_fitted())
    }

    fn canvas_fitted(&self) -> View {
        let size = self.canvas_size();
        match self.canvas_model().and_then(|model| model.graph.bounds()) {
            Some(bounds) => {
                let (x, y, zoom) = layout::fit(bounds, size, ZOOM_MIN, 1.0);
                view::clear_of_zoom_bar(View { x, y, zoom }, bounds, size)
            }
            None => View { x: 0.0, y: 0.0, zoom: 1.0 },
        }
    }

    /// Fit everything (`fitView({ padding: "15%", maxZoom: 1 })`).
    pub fn canvas_fit(&mut self) {
        self.canvas.view = Some(self.canvas_fitted());
    }

    /// Zoom in or out about the surface's middle.
    pub fn canvas_zoom_by(&mut self, factor: f32) {
        let (w, h) = self.canvas_size();
        self.canvas.view = Some(self.canvas_view().zoom_at(factor, w / 2.0, h / 2.0));
    }

    /// Zoom to 100% about the surface's middle.
    pub fn canvas_zoom_reset(&mut self) {
        let view = self.canvas_view();
        self.canvas_zoom_by(1.0 / view.zoom);
    }
}

fn refresh_tick(s: &mut State) -> bool {
    if !s.canvas.open {
        return false;
    }
    s.canvas.now = s.canvas_now();
    s.canvas_refresh();
    true
}

fn flow_tick(s: &mut State) -> bool {
    if !s.canvas.open {
        return false;
    }
    let period = DASH_ON + DASH_OFF;
    s.canvas.phase = (s.canvas.phase - period * (FLOW_FRAME / FLOW_SECS) as f32).rem_euclid(period);
    true
}

/// `AppSpec::poll`: the reads and writes that answered.
/// `canvas:links-changed` reads the Links again (the sidebar shows them too); `linked:changed` the open work across
/// them, while the canvas shows it.
fn follow(s: &mut State) -> bool {
    let pushes = (s.source.topic("canvas:links-changed"), s.source.topic("linked:changed"));
    let (links, work) = (pushes.0 != s.canvas.pushes.0, pushes.1 != s.canvas.pushes.1 && s.canvas.open);
    s.canvas.pushes = pushes;
    if links {
        let snapshot = s.source.canvas();
        s.canvas.snapshot.sticky = true;
        let waker = s.read_waker();
        s.canvas.snapshot.start_waking(snapshot, waker);
    }
    if work {
        let read = s.source.linked_work();
        s.canvas.work.sticky = true;
        let waker = s.read_waker();
        s.canvas.work.start_waking(read, waker);
    }
    if links || work {
        s.canvas_landed();
    }
    links || work
}

pub fn poll(s: &mut State, _clock: f64, _tx: &mut Tx) -> bool {
    let followed = follow(s);
    let snapshot = s.canvas.snapshot.land();
    let work = s.canvas.work.land();
    if snapshot || work {
        s.canvas_landed();
        if snapshot && s.canvas.view.is_none() && s.canvas.size.is_some() {
            s.canvas_fit();
        }
    }
    s.canvas_settle() || snapshot || work || followed
}

/// Escape closes the Chat mode dialog, then drops a Link being drawn, then leaves the canvas.
pub fn escape_key(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    if !s.canvas.open || key.key != rune::Key::Escape || s.surfaces.any_open() || s.settings.open || s.palette.open {
        return false;
    }
    if s.canvas.mode.is_some() {
        s.canvas_close_mode();
    } else if s.canvas.connecting.take().is_some() {
    } else {
        s.close_canvas();
    }
    true
}
