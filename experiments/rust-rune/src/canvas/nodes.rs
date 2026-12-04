//! The canvas's nodes (`SectionNode`, `WorktreeCard`, `ChatRow`): a Project's section with the header it is dragged
//! by, a Worktree's card with its Chat rows, and the dots a Link is drawn from. They are laid out on the canvas's own
//! coordinates, inside the zoomed layer.

use rune::{Drag, El, Phase, Span, Tx, col, el, row, text};

use super::model::Model;
use super::{Connect, DRAG_SLOP, NodeDrag};
use crate::app::State;
use crate::data::{DiffStat, LOCAL, Point, ScopeKey, link_scope};
use crate::icons::{self, IconSize};
use crate::logic::canvas::layout::{CARD_WIDTH, Card, CardRow, SECTION_HEADER, Section, SectionTone, Side};
use crate::logic::canvas::path::SNAP;
use crate::logic::canvas::{Attention, CanvasTone, canvas_attention, canvas_status};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation, chat_mark_tone};
use crate::theme::Look;
use crate::theme::elevation::{ring, shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::IconButton;
use crate::ui::{dot, project_tile, spinner, tone_color};

/// A Link's dot: 10 points, 2 of `line-strong` around `surface`.
pub const HANDLE: f32 = 10.0;
const RECEIVE_ONLY: &str = "This Codex Chat can't use the linked tools: it gets the summary and receives Delegations only.";

/// Where the canvas's own coordinates start inside the zoomed layer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Origin(pub f32, pub f32);

impl Origin {
    pub fn at(self, x: f32, y: f32) -> (f32, f32) {
        (x - self.0, y - self.1)
    }
}

fn section_color(look: Look, tone: SectionTone) -> rune::Color {
    let t = look.t;
    match tone {
        SectionTone::Accent => t.accent,
        SectionTone::Green => t.green,
        SectionTone::Purple => t.purple,
    }
}

/// A press on a node starts dragging it; travel past the slop moves it, the release saves where it landed.
fn node_drag(s: &mut State, id: &str, drag: &Drag, card: bool) {
    let zoom = s.canvas_view().zoom;
    match drag.phase {
        Phase::Down => {
            let start = s.canvas_model().and_then(|model| {
                if card {
                    model.graph.card(id).map(|(_, card)| Point::new(card.x as f64, card.y as f64))
                } else {
                    model.graph.section(id).map(|section| Point::new(section.x as f64, section.y as f64))
                }
            });
            s.canvas.dragging = start.map(|start| NodeDrag { id: id.to_owned(), start, moved: false });
        }
        Phase::Move | Phase::Up => {
            let Some(held) = s.canvas.dragging.clone().filter(|held| held.id == id) else { return };
            let travelled = held.moved || drag.dx.hypot(drag.dy) >= DRAG_SLOP;
            if drag.cancelled() {
                s.canvas.moved.remove(id);
                s.canvas.dragging = None;
                return;
            }
            if travelled {
                let mut at = Point::new(held.start.x + (drag.dx / zoom) as f64, held.start.y + (drag.dy / zoom) as f64);
                if card {
                    at = Point::new(at.x.max(0.0), at.y.max(0.0));
                }
                s.canvas.moved.insert(id.to_owned(), at);
                s.canvas.dragging = Some(NodeDrag { moved: true, ..held });
            }
            if drag.phase == Phase::Up {
                s.canvas.dragging = None;
                if travelled && let Some(at) = s.canvas.moved.get(id).copied() {
                    s.canvas_save_position(id, at);
                }
            }
        }
    }
}

fn hover_node(id: String) -> impl Fn(&mut State, bool, &mut Tx) + 'static {
    move |s: &mut State, on: bool, _: &mut Tx| {
        if on {
            s.canvas.hovered = Some(id.clone());
        } else if s.canvas.hovered.as_deref() == Some(id.as_str()) {
            s.canvas.hovered = None;
        }
    }
}

/// `SectionNode`: the Project's tint, its header (the drag handle) with the tile, the name, the counts and New Chat.
pub fn section(s: &State, look: Look, model: &Model, section: &Section, origin: Origin) -> El {
    let t = look.t;
    let tone = section_color(look, section.tone);
    let (x, y) = origin.at(section.x, section.y);
    let tile = model.tiles.get(&section.project_id);
    let counts = format!(
        "{}{}",
        if section.chat_count == 1 { "1 Chat".to_owned() } else { format!("{} Chats", section.chat_count) },
        if section.worktree_count > 1 { format!(" \u{b7} {} Worktrees", section.worktree_count) } else { String::new() }
    );
    let id = section.id.clone();
    let grabbing = s.canvas.dragging.as_ref().is_some_and(|held| held.id == section.id);
    let path = section.path.to_string();
    let name = section.name.to_string();
    let header = row()
        .key(format!("canvas/section/{}/header", section.id))
        .h(SECTION_HEADER)
        .w_full()
        .px(16.0)
        .gap(8.0)
        .items_center()
        .no_window_drag()
        .cursor(if grabbing { rune::Cursor::Grabbing } else { rune::Cursor::Grab })
        .on_drag(move |s: &mut State, drag: &mut Drag, _: &mut Tx| node_drag(s, &id, drag, false))
        .child(project_tile(look, tile.map_or("", |tile| tile.initial.as_str()), tile.and_then(|tile| tile.color), 20.0))
        .child(text(name.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate().shrink())
        .child(text(counts).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap())
        .child(el().grow(1.0))
        .children(s.canvas.focus.is_none().then(|| {
            IconButton::new(format!("canvas/section/{}/new-chat", section.id), &icons::ADD_01, format!("New Chat in {name}"))
                .on_press(move |s: &mut State, _| s.canvas_new_chat(&path))
                .build(look)
        }));
    col()
        .key(format!("canvas/section/{}", section.id))
        .role("group")
        .label(section.name.to_string())
        .absolute(x, y)
        .w(section.width)
        .h(section.height)
        .radius(RADIUS_WINDOW)
        .fill(tone.alpha(0.05))
        .border(1.0, tone.alpha(0.2))
        .on_hover_change(hover_node(section.id.clone()))
        .on_drag(|_: &mut State, _: &mut Drag, _: &mut Tx| {})
        .child(header)
}

fn diff(look: Look, stat: Option<DiffStat>) -> Option<El> {
    let stat = stat.filter(|stat| stat.added > 0 || stat.removed > 0)?;
    let t = look.t;
    let font = look.ui(weight(TEXT_11, MEDIUM));
    Some(
        row()
            .gap(3.0)
            .child(text(format!("+{}", stat.added)).font(font).color(t.diff_add).nowrap())
            .child(text(format!("\u{2212}{}", stat.removed)).font(font).color(t.diff_remove).nowrap()),
    )
}

/// The sidebar's mark in its 12-point slot; an idle Chat keeps a 6-point `ink-4` dot (`Mark`).
fn mark(look: Look, mark: ChatMark, failed: bool) -> El {
    let t = look.t;
    let glyph = |icon| rune::icon(icon, 13.0).icon_stroke_scale(2.0 / 1.8).color(tone_color(t, chat_mark_tone(mark)));
    let inner = match (mark, failed) {
        (ChatMark::Idle, false) => dot(t.ink4, 6.0),
        (ChatMark::Running, _) => spinner(t, 12.0),
        (ChatMark::Background, _) => el().size(16.0, 16.0).radius(8.0).border(1.5, t.ink3),
        _ => match chat_mark_presentation(mark).icon {
            MarkIcon::Bubble => glyph(&icons::BUBBLE_CHAT_QUESTION),
            MarkIcon::ShieldAlert => glyph(&icons::SHIELD_ALERT),
            MarkIcon::Link => glyph(&icons::LINK_04),
            _ => dot(if mark == ChatMark::Idle && failed { t.red } else { t.accent }, 8.0),
        },
    };
    row().size(12.0, 12.0).center().a11y_hidden().child(inner)
}

fn title_text(look: Look, title: &str, hovered: bool) -> El {
    let t = look.t;
    let words = text(title.to_owned()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate().grow(1.0).min_w(0.0);
    if hovered { words.spans(vec![Span::new(0, title.len()).underline(t.ink)]) } else { words }
}

fn tone_ink(look: Look, tone: CanvasTone) -> rune::Color {
    let t = look.t;
    match tone {
        CanvasTone::Accent => t.accent,
        CanvasTone::Orange => t.orange_ink,
        CanvasTone::Red => t.red_ink,
        CanvasTone::Ink3 => t.ink2,
    }
}

/// `ChatRow`: the mark, the title and, alone on its card, the diff; under them the status, the branch, the
/// receive-only chip and the provider.
fn chat_row(s: &State, look: Look, card: &Card, row_data: &CardRow, single: bool) -> El {
    let t = look.t;
    let chat = &row_data.chat;
    let key = ScopeKey::project(LOCAL, &card.project_path).chat_key(chat.id);
    let (status, tone) = match row_data.shared {
        Some(_) => ("The Link's shared conversation".to_owned(), CanvasTone::Ink3),
        None => canvas_status(chat, s.canvas.now),
    };
    let receive_only = row_data.shared.is_none() && s.canvas_model_receive_only(&key);
    let scope = match &row_data.shared {
        Some(link) => link_scope(link),
        None => card.project_path.to_string(),
    };
    let id = chat.id;
    let title = chat.title.clone();
    let row_key = format!("{scope}#{id}");
    let line1 = row()
        .h(18.0)
        .w_full()
        .gap(8.0)
        .items_center()
        .child(mark(look, chat.mark, chat.failed))
        .child(title_text(look, &title, s.canvas.row_hover.as_deref() == Some(row_key.as_str())))
        .children(single.then(|| diff(look, card.worktree.diff)).flatten());
    let line2 = row()
        .h(16.0)
        .w_full()
        .pl(20.0)
        .gap(6.0)
        .items_center()
        .child(text(status).font(look.ui(weight(TEXT_12, MEDIUM))).color(tone_ink(look, tone)).nowrap())
        .children(single.then(|| {
            text(format!("\u{b7} {}", card.worktree.branch)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().shrink()
        }))
        .children(receive_only.then(|| {
            row()
                .key(format!("canvas/chat/{id}/receive-only"))
                .help(RECEIVE_ONLY)
                .px(4.0)
                .radius(RADIUS_INLINE)
                .border(1.0, t.line)
                .child(text("receive-only").font(look.ui(weight(TEXT_10, REGULAR))).color(t.ink3).nowrap())
        }))
        .child(el().grow(1.0))
        .children(chat.provider.map(|provider| crate::workspace::chat::composer::catalog::logo(provider.id(), 12.0, t.ink)));
    col()
        .key(format!("canvas/chat/{row_key}"))
        .role("button")
        .label(title)
        .h(38.0)
        .w_full()
        .justify_between()
        .no_window_drag()
        .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
            if on {
                s.canvas.row_hover = Some(row_key.clone());
            } else if s.canvas.row_hover.as_deref() == Some(row_key.as_str()) {
                s.canvas.row_hover = None;
            }
        })
        .on_press(move |s: &mut State| s.canvas_open_chat(&scope, id))
        .child(line1)
        .child(line2)
}

/// `WorktreeCard`: its Chats' rows, a line between each, and with more than one the branch under them; outlined
/// orange while a Chat waits for an approval, accent while one asks.
pub fn card(s: &State, look: Look, card: &Card, section: &Section, origin: Origin) -> El {
    let t = look.t;
    let (x, y) = origin.at(section.x + card.x, section.y + card.y);
    let single = card.rows.len() == 1;
    let marks: Vec<ChatMark> = card.rows.iter().map(|row| row.chat.mark).collect();
    let attention = canvas_attention(&marks);
    let border = match attention {
        Some(Attention::Waiting) => t.orange,
        Some(Attention::Question) => t.accent,
        None => t.line,
    };
    let mut body = col().w_full();
    for (index, row_data) in card.rows.iter().enumerate() {
        if index > 0 {
            body = body.child(el().my(10.0).w_full().h(1.0).fill(t.line));
        }
        body = body.child(chat_row(s, look, card, row_data, single));
    }
    if !single {
        body = body.child(
            row()
                .mt(10.0)
                .h(16.0)
                .w_full()
                .pl(20.0)
                .gap(6.0)
                .items_center()
                .child(icons::glyph(&icons::GIT_BRANCH, IconSize::S12, t.ink3))
                .child(
                    text(card.worktree.branch.to_string())
                        .font(look.ui(weight(TEXT_11, REGULAR)))
                        .color(t.ink2)
                        .truncate()
                        .grow(1.0)
                        .min_w(0.0),
                )
                .children(diff(look, card.worktree.diff)),
        );
    }
    let mut shadows = shadow_card(t);
    if attention.is_some() {
        shadows.insert(0, ring(border, 1.0));
    }
    let id = card.id.clone();
    let grabbing = s.canvas.dragging.as_ref().is_some_and(|held| held.id == card.id);
    let node = col()
        .key(format!("canvas/card/{}", card.worktree.path))
        .role("group")
        .label(card.worktree.branch.to_string())
        .absolute(x, y)
        .w(CARD_WIDTH)
        .h(card.height)
        .padding(12.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, border)
        .opacity(if card.dimmed { 0.35 } else { 1.0 })
        .no_window_drag()
        .cursor(if grabbing { rune::Cursor::Grabbing } else { rune::Cursor::Default })
        .on_hover_change(hover_node(card.id.clone()))
        .on_drag(move |s: &mut State, drag: &mut Drag, _: &mut Tx| node_drag(s, &id, drag, true))
        .child(body);
    with_shadows(node, shadows)
}

fn connect_drag(s: &mut State, id: &str, side: Side, drag: &Drag) {
    let zoom = s.canvas_view().zoom;
    match drag.phase {
        Phase::Down => {
            let start = s.canvas_model().and_then(|model| model.graph.handle(id, side));
            s.canvas.connecting = start.map(|start| Connect { from: id.to_owned(), side, start, at: start });
        }
        Phase::Move => {
            if let Some(connect) = &mut s.canvas.connecting {
                connect.at = [connect.start[0] + drag.dx / zoom, connect.start[1] + drag.dy / zoom];
            }
        }
        Phase::Up => {
            let Some(connect) = s.canvas.connecting.take() else { return };
            if drag.cancelled() {
                return;
            }
            let at = [connect.start[0] + drag.dx / zoom, connect.start[1] + drag.dy / zoom];
            if let Some(target) = s.canvas_snap(&connect.from, at) {
                s.canvas_connect(&connect.from, &target);
            }
        }
    }
}

/// `LinkHandles`: a node's two dots, shown while the pointer is on the node or a Link is being drawn; under the
/// pointer or as the drawn Link's target, accent and 1.2 times larger.
pub fn handles(s: &State, look: Look, model: &Model, origin: Origin) -> Vec<El> {
    let t = look.t;
    let target = s.canvas.connecting.as_ref().and_then(|connect| s.canvas_snap_in(model, &connect.from, connect.at));
    let mut out = Vec::new();
    for (id, _) in model.graph.nodes() {
        for side in [Side::Left, Side::Right] {
            let Some([hx, hy]) = model.graph.handle(&id, side) else { continue };
            let cx = match side {
                Side::Left => hx + HANDLE / 2.0,
                Side::Right => hx - HANDLE / 2.0,
            };
            let hovered = s.canvas.handle.as_ref().is_some_and(|(node, on)| *node == id && *on == side);
            let from = s.canvas.connecting.as_ref().is_some_and(|connect| connect.from == id && connect.side == side);
            let lit = hovered || from || target.as_deref() == Some(id.as_str());
            let shown = lit || s.canvas.connecting.is_some() || s.canvas.hovered.as_deref() == Some(id.as_str());
            let (x, y) = origin.at(cx - HANDLE / 2.0, hy - HANDLE / 2.0);
            let (node, handle_id) = (id.clone(), id.clone());
            let name = if side == Side::Left { "left" } else { "right" };
            out.push(
                el().key(format!("canvas/handle/{id}/{name}"))
                    .role("button")
                    .label(format!("Draw a Link from the {name} side"))
                    .absolute(x, y)
                    .size(HANDLE, HANDLE)
                    .radius(HANDLE / 2.0)
                    .fill(t.surface)
                    .border(2.0, if lit { t.accent } else { t.line_strong })
                    .scale(if lit { 1.2 } else { 1.0 })
                    .opacity(if shown { 1.0 } else { 0.0 })
                    .no_window_drag()
                    .cursor(rune::Cursor::Crosshair)
                    .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
                        if on {
                            s.canvas.handle = Some((node.clone(), side));
                            s.canvas.hovered = Some(node.clone());
                        } else if s.canvas.handle.as_ref().is_some_and(|(n, on)| *n == node && *on == side) {
                            s.canvas.handle = None;
                        }
                    })
                    .on_drag(move |s: &mut State, drag: &mut Drag, _: &mut Tx| connect_drag(s, &handle_id, side, drag)),
            );
        }
    }
    out
}

impl State {
    fn canvas_model_receive_only(&self, key: &str) -> bool {
        self.canvas.work.ok().is_some_and(|work| work.receive_only.iter().any(|chat| chat == key))
    }

    /// The handle a Link drawn to `at` snaps to: the nearest within reach that isn't on the node it starts from.
    pub fn canvas_snap(&self, from: &str, at: [f32; 2]) -> Option<String> {
        let model = self.canvas_model()?;
        self.canvas_snap_in(&model, from, at)
    }

    fn canvas_snap_in(&self, model: &Model, from: &str, at: [f32; 2]) -> Option<String> {
        let mut best: Option<(f32, String)> = None;
        for (id, _) in model.graph.nodes().into_iter().filter(|(id, _)| id != from) {
            for side in [Side::Left, Side::Right] {
                let Some([x, y]) = model.graph.handle(&id, side) else { continue };
                let distance = (x - at[0]).hypot(y - at[1]);
                if distance <= SNAP && best.as_ref().is_none_or(|(d, _)| distance < *d) {
                    best = Some((distance, id.clone()));
                }
            }
        }
        best.map(|(_, id)| id)
    }
}
