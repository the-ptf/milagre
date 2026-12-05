//! The canvas's surface (`ReactFlow` in `CanvasView`): it runs from the sidebar card to the window's right and
//! bottom edges on the page itself, pans under a drag of its background, zooms under the wheel, a pinch and the zoom
//! bar, and draws in one zoomed layer the sections, the lines with their labels, the cards and the Link dots.

use rune::{Drag, El, MagnifyEvent, Phase, Shape, Tx, WheelEvent, col, el, row, text};

use super::model::{EdgeKind, Model};
use super::nodes::{self, Origin};
use super::{DASH_OFF, DASH_ON, DRAG_SLOP, View, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::canvas::layout::{Rect, Side};
use crate::logic::canvas::path::dashes;
use crate::routines::list::empty_state;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::sidebar_right;

pub const SURFACE_KEY: &str = "canvas";
/// The room the zoomed layer keeps around everything, for the lines' bends and the dots.
const MARGIN: f32 = 48.0;
/// `ZoomControls`' inset from the surface's bottom-left corner (`margin: 0 0 20px 24px`).
const ZOOM_BAR_INSET: (f32, f32) = (24.0, 20.0);
/// The zoom bar's size: its padding, three 28 px pills, the 48 px percentage, the divider and the gaps between.
const ZOOM_BAR_SIZE: (f32, f32) = (2.0 * 4.0 + 3.0 * 28.0 + 48.0 + 5.0 + 4.0 * 2.0, 36.0);
/// How far the cards beside the zoom bar keep from it.
const ZOOM_BAR_CLEARANCE: f32 = 16.0;

/// A fitted view moved right so the cards in the zoom bar's row start past it, as far as the surface has room.
pub fn clear_of_zoom_bar(view: View, bounds: Rect, size: (f32, f32)) -> View {
    let bar_top = size.1 - ZOOM_BAR_INSET.1 - ZOOM_BAR_SIZE.1;
    let clear = ZOOM_BAR_INSET.0 + ZOOM_BAR_SIZE.0 + ZOOM_BAR_CLEARANCE;
    let left = view.x + bounds.x * view.zoom;
    let right = view.x + (bounds.x + bounds.w) * view.zoom;
    let bottom = view.y + (bounds.y + bounds.h) * view.zoom;
    if bottom <= bar_top || left >= clear {
        return view;
    }
    let shift = (clear - left).min((size.0 - ZOOM_BAR_INSET.0 - right).max(0.0));
    View { x: view.x + shift, ..view }
}

/// The surface's size: from the sidebar card's edge to the window's right and bottom edges.
pub fn surface_size(s: &State) -> (f32, f32) {
    ((s.window()[0] - sidebar_right(s)).max(1.0), s.window()[1].max(1.0))
}

fn pane_drag(s: &mut State, drag: &Drag, tx: &mut Tx) {
    match drag.phase {
        Phase::Down => {
            tx.focus(SURFACE_KEY, false);
            s.canvas.pan = Some(s.canvas_view());
        }
        Phase::Move | Phase::Up => {
            let travelled = drag.dx.hypot(drag.dy) >= DRAG_SLOP;
            if let Some(start) = s.canvas.pan
                && travelled
                && !drag.cancelled()
            {
                s.canvas.view = Some(View { x: start.x + drag.dx, y: start.y + drag.dy, ..start });
            }
            if drag.phase == Phase::Up {
                s.canvas.pan = None;
                if !travelled && !drag.cancelled() {
                    let view = s.canvas_view();
                    let point = view.to_world(drag.x, drag.y);
                    let hit = s.canvas_model().and_then(|model| model.link_at(point).map(|edge| edge.id.clone()));
                    s.canvas_select(hit);
                }
            }
        }
    }
}

/// xyflow's wheel zoom: `2^(-deltaY * 0.002)`, ten times faster with Control held (a trackpad pinch in a browser).
fn wheel(s: &mut State, wheel: WheelEvent) {
    let speed = if wheel.mods.ctrl { 0.02 } else { 0.002 };
    let factor = 2f32.powf(wheel.dy * speed);
    s.canvas.view = Some(s.canvas_view().zoom_at(factor, wheel.x, wheel.y));
}

fn bounds_of(model: &Model, s: &State) -> Rect {
    let mut rect = model.graph.bounds().unwrap_or_default();
    if let Some(connect) = &s.canvas.connecting {
        let (x0, y0) = (rect.x.min(connect.at[0]), rect.y.min(connect.at[1]));
        let (x1, y1) = ((rect.x + rect.w).max(connect.at[0]), (rect.y + rect.h).max(connect.at[1]));
        rect = Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    Rect { x: rect.x - MARGIN, y: rect.y - MARGIN, w: rect.w + 2.0 * MARGIN, h: rect.h + 2.0 * MARGIN }
}

fn local(points: &[[f32; 2]], origin: Origin) -> Vec<[f32; 2]> {
    points.iter().map(|p| [p[0] - origin.0, p[1] - origin.1]).collect()
}

/// The lines: a Link in `ink-3` at 1.5 (accent at 2 when selected), an active one in accent dashes flowing toward
/// its end; a membership line in accent `5 4` dashes.
fn lines(s: &State, look: Look, model: &Model, origin: Origin, size: (f32, f32)) -> El {
    let t = look.t;
    let mut shape = Shape::new().view_box(size.0, size.1);
    for edge in &model.edges {
        let points = local(&edge.points, origin);
        match &edge.kind {
            EdgeKind::Link { selected, activity, .. } => {
                let width = if *selected { 2.0 } else { 1.5 };
                if activity.is_some() {
                    for dash in dashes(&points, DASH_ON, DASH_OFF, s.canvas.phase) {
                        shape = shape.stroke(dash, width, t.accent);
                    }
                } else {
                    shape = shape.stroke(points, width, if *selected { t.accent } else { t.ink3 });
                }
            }
            EdgeKind::Membership { .. } => {
                for dash in dashes(&points, 5.0, 4.0, 0.0) {
                    shape = shape.stroke(dash, 1.5, t.accent);
                }
            }
        }
    }
    if let Some(connect) = &s.canvas.connecting {
        shape = shape.stroke(local(&connection(connect.start, connect.side, connect.at), origin), 1.0, t.ink4);
    }
    el().key("canvas/lines").absolute(0.0, 0.0).w(size.0).h(size.1).shape(shape).a11y_hidden()
}

/// The line drawn while a Link is being made: xyflow's default bezier from the dot to the pointer.
fn connection(from: [f32; 2], side: Side, to: [f32; 2]) -> Vec<[f32; 2]> {
    let dir = if side == Side::Right { 1.0 } else { -1.0 };
    let offset = |distance: f32| if distance >= 0.0 { 0.5 * distance } else { 0.25 * 25.0 * (-distance).sqrt() };
    let c1 = [from[0] + dir * offset(dir * (to[0] - from[0])), from[1]];
    let c2 = [to[0] - dir * offset(dir * (to[0] - from[0])), to[1]];
    (0..=24)
        .map(|step| {
            let k = step as f32 / 24.0;
            let m = 1.0 - k;
            let blend = |a: f32, b: f32, c: f32, d: f32| m * m * m * a + 3.0 * m * m * k * b + 3.0 * m * k * k * c + k * k * k * d;
            [blend(from[0], c1[0], c2[0], to[0]), blend(from[1], c1[1], c2[1], to[1])]
        })
        .collect()
}

/// A line's label (`EdgeLabelRenderer`): what travels along an active Link, with Stop on a Negotiation; "Projects"
/// on a Link between whole Projects; a membership line's Link name.
fn labels(look: Look, model: &Model, origin: Origin) -> Vec<El> {
    let t = look.t;
    let font = look.ui(weight(TEXT_11, MEDIUM));
    model
        .edges
        .iter()
        .filter_map(|edge| {
            let (x, y) = origin.at(edge.label[0], edge.label[1]);
            let pill = match &edge.kind {
                EdgeKind::Link { activity: Some(activity), .. } => with_shadows(
                    row()
                        .key(format!("canvas/link/{}/activity", edge.id))
                        .px(10.0)
                        .py(4.0)
                        .gap(6.0)
                        .items_center()
                        .radius(999.0)
                        .fill(t.surface)
                        .child(el().size(6.0, 6.0).radius(3.0).fill(t.accent))
                        .child(text(activity.label.clone()).font(font).color(t.accent_ink).nowrap())
                        .children(activity.negotiation.clone().map(|id| {
                            Button::new(format!("canvas/link/{}/stop", edge.id), "Stop")
                                .variant(Variant::DangerGhost)
                                .size(Size::Xs)
                                .on_press(move |s: &mut State, _| s.canvas_stop_negotiation(id.clone()))
                                .build(look)
                                .my(-4.0)
                                .ml(4.0)
                        })),
                    shadow_card(t),
                ),
                EdgeKind::Link { projects: true, .. } => with_shadows(
                    row()
                        .key(format!("canvas/link/{}/projects", edge.id))
                        .px(10.0)
                        .py(4.0)
                        .gap(6.0)
                        .items_center()
                        .radius(999.0)
                        .fill(t.surface)
                        .child(icons::glyph(&icons::FOLDER_01, IconSize::S12, t.ink2))
                        .child(text("Projects").font(font).color(t.ink2).nowrap()),
                    shadow_card(t),
                ),
                EdgeKind::Link { .. } => return None,
                EdgeKind::Membership { name, link } => row()
                    .key(format!("canvas/named-link/{link}"))
                    .px(10.0)
                    .py(4.0)
                    .radius(999.0)
                    .fill(t.surface)
                    .border(1.0, t.line)
                    .child(text(name.clone()).font(font).color(t.ink).nowrap()),
            };
            Some(row().absolute(x - 200.0, y - 20.0).w(400.0).h(40.0).center().child(pill))
        })
        .collect()
}

/// The zoomed layer: sections, then the lines, the cards, the dots and the labels over them.
fn world(s: &State, look: Look, model: &Model, view: View) -> El {
    let bounds = bounds_of(model, s);
    let origin = Origin(bounds.x, bounds.y);
    let size = (bounds.w, bounds.h);
    let mut layer = el()
        .key("canvas/world")
        .absolute(view.x + bounds.x * view.zoom, view.y + bounds.y * view.zoom)
        .w(size.0)
        .h(size.1)
        .origin(0.0, 0.0)
        .scale(view.zoom);
    for section in &model.graph.sections {
        layer = layer.child(nodes::section(s, look, model, section, origin));
    }
    layer = layer.child(lines(s, look, model, origin, size));
    for section in &model.graph.sections {
        for card in &section.cards {
            layer = layer.child(nodes::card(s, look, card, section, origin));
        }
    }
    layer.children(nodes::handles(s, look, model, origin)).children(labels(look, model, origin))
}

fn divider(look: Look) -> El {
    el().mx(2.0).w(1.0).h(16.0).fill(look.t.line).a11y_hidden()
}

fn pill(look: Look, key: &str, label: &str, icon: &'static rune::Icon, enabled: bool) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .help(label.to_owned())
        .size(28.0, 28.0)
        .radius(14.0)
        .center()
        .hover(t.hover)
        .no_window_drag()
        .disabled(!enabled)
        .child(icons::glyph(icon, IconSize::S16, if enabled { t.ink3 } else { t.ink4 }).group_color(t.ink))
        .hover_group()
}

/// `ZoomControls`: Zoom out, the zoom as a percentage (to 100%), Zoom in, then Fit everything.
fn zoom_bar(look: Look, view: View, height: f32) -> El {
    let t = look.t;
    let bar = row()
        .key("canvas/zoom-bar")
        .role("toolbar")
        .label("Zoom")
        .gap(2.0)
        .padding(4.0)
        .items_center()
        .radius(999.0)
        .fill(t.surface)
        .child(
            pill(look, "canvas/zoom-out", "Zoom out", &icons::MINUS_SIGN, view.zoom > ZOOM_MIN + f32::EPSILON)
                .on_press(|s: &mut State| s.canvas_zoom_by(1.0 / ZOOM_STEP)),
        )
        .child(
            row()
                .key("canvas/zoom")
                .role("button")
                .label("Zoom to 100%")
                .help("Zoom to 100%")
                .h(28.0)
                .w(48.0)
                .radius(14.0)
                .center()
                .hover(t.hover)
                .no_window_drag()
                .on_press(|s: &mut State| s.canvas_zoom_reset())
                .child(text(format!("{}%", (view.zoom * 100.0).round())).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap()),
        )
        .child(
            pill(look, "canvas/zoom-in", "Zoom in", &icons::PLUS_SIGN, view.zoom < ZOOM_MAX - f32::EPSILON)
                .on_press(|s: &mut State| s.canvas_zoom_by(ZOOM_STEP)),
        )
        .child(divider(look))
        .child(pill(look, "canvas/fit", "Fit everything", &icons::FIT_TO_SCREEN, true).on_press(|s: &mut State| s.canvas_fit()));
    el().absolute(ZOOM_BAR_INSET.0, height - ZOOM_BAR_INSET.1 - ZOOM_BAR_SIZE.1).child(with_shadows(bar, shadow_raised(t)))
}

fn floating_error(look: Look, words: &str, width: f32) -> El {
    let t = look.t;
    with_shadows(
        row()
            .key("canvas/error")
            .role("alert")
            .absolute(20.0, 56.0)
            .w((width - 40.0).max(0.0))
            .px(12.0)
            .py(8.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .child(text(words.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap()),
        shadow_raised(t),
    )
}

/// The canvas in place of the Chat.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let (w, h) = surface_size(s);
    let model = s.canvas_model();
    let view = s.canvas_view();
    let mut root = el()
        .key(SURFACE_KEY)
        .role("application")
        .label("Canvas")
        .absolute(sidebar_right(s), 0.0)
        .w(w)
        .h(h)
        .clip_soft(0.0)
        .focusable(true)
        .on_layout(|s: &mut State, r: [f32; 4]| {
            let size = (r[2].max(1.0), r[3].max(1.0));
            if s.canvas.size != Some(size) {
                s.canvas_resized(size);
            }
        })
        .cursor(if s.canvas.pan.is_some() { rune::Cursor::Grabbing } else { rune::Cursor::Grab })
        .on_wheel(|s: &mut State, event: WheelEvent, _: &mut Tx| {
            wheel(s, event);
            true
        })
        .on_magnify(|s: &mut State, event: MagnifyEvent, _: &mut Tx| {
            s.canvas.view = Some(s.canvas_view().zoom_at(1.0 + event.delta, event.x, event.y));
            true
        })
        .on_drag(|s: &mut State, drag: &mut Drag, tx: &mut Tx| pane_drag(s, drag, tx));
    match &model {
        None if s.canvas.snapshot.unread() => {
            root = root.child(
                col()
                    .key("canvas/loading")
                    .role("status")
                    .absolute(0.0, 0.0)
                    .w(w)
                    .h(h)
                    .center()
                    .child(text("Loading Projects\u{2026}").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3)),
            );
        }
        None => {}
        Some(model) => {
            root = root.child(world(s, look, model, view)).child(zoom_bar(look, view, h));
            if model.graph.is_empty() {
                root = root.child(col().absolute(0.0, h / 3.0).w(w).items_center().child(empty_state(
                    look,
                    "canvas/empty",
                    None,
                    "No active Chats",
                    Some("Chats the sidebar shows appear here."),
                )));
            }
        }
    }
    root.children(s.canvas.error.as_ref().map(|error| floating_error(look, error, w)))
}
