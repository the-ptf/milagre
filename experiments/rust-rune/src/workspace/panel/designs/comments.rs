//! Comments on the canvas (`CommentPin`, `CommentArea`, `CommentCard`): each sent comment a numbered pin where it
//! was left (or on its layer in a later version), the draft being written, the area being marked, and the open
//! comment's card with its thread, its actions and the row that replies.

use rune::{El, Tx, col, el, row, text, text_input};

use super::board::{Board, View};
use super::model::{self, Comment, Summary};
use super::{Shown, Tool};
use crate::app::State;
use crate::icons::{self, IconSize};

use crate::logic::lists::chat_row::activity_ago;
use crate::theme::Look;
use crate::theme::elevation::{shadow_pin, shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_INLINE;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::menu::{icon_action, menu};
use crate::ui::overlay::{Layer, Spot};

pub const DRAFT_KEY: &str = "designs/comment/draft";
pub const REPLY_KEY: &str = "designs/comment/reply";
pub const EDIT_KEY: &str = "designs/comment/edit";
const PIN: f32 = 20.0;
/// `BUBBLE_WIDTH`.
pub const BUBBLE_WIDTH: f32 = 288.0;

/// A body's place on the canvas: x, y, width, height.
type Rect = (f32, f32, f32, f32);

/// Where a sent comment sits on `design` as shown: on its layer once the design moved past the version it was left
/// on, at its own point on that version, else nowhere.
fn place(comment: &Comment, shown: Option<&Shown>, version: u64) -> Option<(f64, f64)> {
    if let (Some(node), Some(Shown { loaded, layout: Some(layout), .. })) = (&comment.node_id, shown)
        && let Some(doc) = &loaded.document
        && version >= comment.version
    {
        let index = doc.nodes.iter().position(|n| &n.id == node)?;
        let b = layout.get(index)?;
        return Some(((b.x + b.width / 2.0) / doc.width, (b.y + b.height / 2.0) / doc.height));
    }
    (comment.version == version).then_some((comment.x, comment.y))
}

fn number_of(s: &State, id: &str) -> usize {
    model::numbers(&s.designs.comments).into_iter().find(|(c, _)| c == id).map_or(1, |(_, n)| n)
}

/// Where the comment `id` (or the draft) sits on the canvas, and its design's body.
fn anchor(s: &State, comment: &Comment, rect: Rect, design: &Summary) -> Option<(f32, f32)> {
    let shown = match s.designs.shown(design) {
        Some(Ok(shown)) => Some(shown),
        _ => None,
    };
    let (x, y) = place(comment, shown, s.designs.version_of(design))?;
    let left = match comment.area {
        Some((w, _)) if comment.node_id.is_none() || comment.version == s.designs.version_of(design) => {
            rect.0 + ((x + w) as f32) * rect.2 + 6.0
        }
        _ => rect.0 + x as f32 * rect.2,
    };
    Some((left, rect.1 + y as f32 * rect.3))
}

fn area(look: Look, key: String, rect: Rect, (x, y, w, h): (f64, f64, f64, f64), open: bool) -> El {
    let t = look.t;
    let mut e = el()
        .key(key)
        .a11y_hidden()
        .absolute(rect.0 + x as f32 * rect.2, rect.1 + y as f32 * rect.3)
        .w((w as f32 * rect.2).max(1.0))
        .h((h as f32 * rect.3).max(1.0))
        .radius(RADIUS_INLINE)
        .border(1.5, if open { t.accent } else { t.ink4 })
        .border_dash(4.0, 3.0);
    if open {
        e = e.fill(t.accent_tint.alpha(0.4));
    }
    e
}

/// The pins on one design's body at `rect`, the draft's and the area being marked.
pub fn pins(s: &State, look: Look, _layer: &mut Layer, design: &Summary, rect: Rect) -> Vec<El> {
    let t = look.t;
    let d = &s.designs;
    let mut out = Vec::new();
    for comment in d.pins().into_iter().filter(|c| c.design == design.id) {
        let open = d.open.as_deref() == Some(comment.id.as_str());
        if let Some((w, h)) = comment.area
            && comment.version == d.version_of(design)
        {
            out.push(area(look, format!("designs/area/{}", comment.id), rect, (comment.x, comment.y, w, h), open));
        }
        if open {
            continue;
        }
        let Some((x, y)) = anchor(s, comment, rect, design) else { continue };
        let number = number_of(s, &comment.id);
        let (fill, ink) = if comment.resolved { (t.green_ink, t.on_green) } else { (t.ink, t.on_ink) };
        let mut label = format!("Comment {number}");
        if comment.resolved {
            label.push_str(", resolved");
        }
        if !comment.text.trim().is_empty() {
            label.push_str(&format!(": {}", comment.text.trim()));
        }
        let id = comment.id.clone();
        out.push(with_shadows(
            row()
                .key(format!("designs/pin/{}", comment.id))
                .role("button")
                .label(label)
                .absolute(x, y)
                .size(PIN, PIN)
                .corners([0.0, PIN / 2.0, PIN / 2.0, PIN / 2.0])
                .fill(fill)
                .center()
                .no_window_drag()
                .on_press(move |s: &mut State| s.designs_open_pin(&id))
                .child(text(number.to_string()).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(ink).nowrap()),
            shadow_pin(t),
        ));
    }
    if let Some(draft) = d.draft.as_ref().filter(|c| c.design == design.id && c.version == d.version_of(design))
        && let Some((w, h)) = draft.area
    {
        out.push(area(look, "designs/area/draft".into(), rect, (draft.x, draft.y, w, h), true));
    }
    if let Some((id, x0, y0, x1, y1)) = &d.marking
        && *id == design.id
        && d.tool == Tool::Comment
    {
        let (x, y) = (x0.min(*x1) as f64, y0.min(*y1) as f64);
        let (w, h) = ((x1 - x0).abs() as f64, (y1 - y0).abs() as f64);
        if w * rect.2 as f64 >= 8.0 && h * rect.3 as f64 >= 8.0 {
            out.push(area(look, "designs/area/marking".into(), rect, (x, y, w, h), true));
        }
    }
    out
}

fn send_button(look: Look, key: &str, ready: bool, press: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    let mut e = row()
        .key(key.to_owned())
        .role("button")
        .label("Send")
        .size(20.0, 20.0)
        .radius(10.0)
        .center()
        .no_window_drag()
        .fill(if ready { t.ink } else { t.field })
        .disabled(!ready)
        .child(icons::glyph(&icons::ARROW_UP_02, IconSize::S12, if ready { t.on_ink } else { t.ink4 }));
    if ready {
        e = e.on_press_tx(move |s: &mut State, tx: &mut Tx| press(s, tx));
    }
    e
}

/// The row that writes: the draft's comment, or a reply under a sent one.
fn reply_row(s: &State, look: Look, sent: bool, label: &str) -> El {
    let t = look.t;
    let d = &s.designs;
    let (edit, key) = if sent { (&d.reply, REPLY_KEY) } else { (&d.draft_text, DRAFT_KEY) };
    let ready = !d.sending && !edit.text.trim().is_empty();
    let input = text_input(edit, look.ui(weight(TEXT_13, REGULAR)))
        .key(key)
        .label(if sent { format!("Reply to {label}") } else { label.to_owned() })
        .placeholder(if sent { "Reply" } else { "Add a comment" }, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .max_h(160.0)
        .grow(1.0)
        .min_w(0.0);
    let input = if sent {
        input.on_edit(|s: &mut State| &mut s.designs.reply).on_submit(|s: &mut State, tx: &mut Tx| {
            s.designs_reply();
            tx.focus(REPLY_KEY, false);
        })
    } else {
        input.on_edit(|s: &mut State| &mut s.designs.draft_text).on_submit(|s: &mut State, _: &mut Tx| s.designs_send_pin())
    };
    let send = if sent {
        send_button(look, "designs/comment/send", ready, |s, tx| {
            s.designs_reply();
            tx.focus(REPLY_KEY, false);
        })
    } else {
        send_button(look, "designs/comment/send", ready, |s, _| s.designs_send_pin())
    };
    let mut r = row().key("designs/comment/reply-row").w_full().pl(4.0).gap(8.0).items_end().child(input).child(send);
    if sent {
        r = r.pt(8.0).border_sides([1.0, 0.0, 0.0, 0.0], t.line);
    }
    r
}

/// `CardHeader`: You and the age, Resolve or Reopen, More (Edit, Delete thread), Close.
fn card_header(s: &State, look: Look, layer: &mut Layer, comment: &Comment) -> El {
    let t = look.t;
    let now = crate::data::review::pr::now_ms() as f64;
    let age = if comment.created_at > 0 { activity_ago(comment.created_at as f64, now) } else { String::new() };
    let (id, resolve) = (comment.id.clone(), !comment.resolved);
    let access: crate::ui::overlay::Access<State> = |s| &mut s.surfaces;
    let (edit_id, delete_id) = (comment.id.clone(), comment.id.clone());
    let more = menu(
        look,
        Spot::of(&s.surfaces, "designs/comment/more", "Comment actions"),
        IconButton::new("designs/comment/more-trigger", &icons::MORE_HORIZONTAL, "More")
            .size(IconSide::S24)
            .expanded(s.surfaces.is_open("designs/comment/more"))
            .build(look),
        move |m| {
            m.item(
                icon_action(look, "Edit", &icons::PENCIL_EDIT_02, access, move |s: &mut State, tx| {
                    let text = s.designs.comments.iter().find(|c| c.id == edit_id).map(|c| c.text.clone()).unwrap_or_default();
                    s.designs.editing = Some(rune::TextEdit::new(&text));
                    tx.focus(EDIT_KEY, false);
                })
                .key("designs/comment/edit-row"),
            )
            .item(
                icon_action(look, "Delete thread", &icons::DELETE_02, access, move |s: &mut State, _| s.designs_delete_comment(&delete_id))
                    .key("designs/comment/delete")
                    .danger(true),
            )
            .min_width(180.0)
        },
        access,
        layer,
    );
    row()
        .key("designs/comment/header")
        .w_full()
        .pl(4.0)
        .gap(2.0)
        .items_center()
        .child(
            row()
                .grow(1.0)
                .min_w(0.0)
                .gap(6.0)
                .items_center()
                .child(text("You").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
                .child(text(age).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate()),
        )
        .child(
            IconButton::new(
                "designs/comment/resolve",
                if resolve { &icons::TICK_02 } else { &icons::ARROW_TURN_BACKWARD },
                if resolve { "Resolve" } else { "Reopen" },
            )
            .size(IconSide::S24)
            .on_press(move |s: &mut State, _| s.designs_resolve(&id, resolve))
            .build(look),
        )
        .child(more)
        .child(
            IconButton::new("designs/comment/close", &icons::CANCEL_01, "Close")
                .size(IconSide::S24)
                .on_press(|s: &mut State, _| s.designs_open_pin_close())
                .build(look),
        )
}

fn card(s: &State, look: Look, layer: &mut Layer, comment: &Comment, sent: bool, label: &str) -> El {
    let t = look.t;
    let mut c = col().w_full().gap(8.0);
    if sent {
        c = c.child(card_header(s, look, layer, comment));
        c = match &s.designs.editing {
            Some(edit) => c.child(
                text_input(edit, look.ui(weight(TEXT_13, REGULAR)))
                    .key(EDIT_KEY)
                    .label(format!("Edit {label}"))
                    .caret(t.ink, t.accent.alpha(0.25))
                    .color(t.ink)
                    .single_line()
                    .w_full()
                    .px(6.0)
                    .py(4.0)
                    .on_edit(|s: &mut State| s.designs.editing.get_or_insert_with(Default::default))
                    .on_submit(|s: &mut State, _: &mut Tx| s.designs_save_edit()),
            ),
            None => c.child(
                text(comment.text.clone())
                    .key("designs/comment/text")
                    .font(look.ui(weight(TEXT_13, REGULAR)).lh(20.0))
                    .color(t.ink)
                    .wrap()
                    .px(4.0)
                    .selectable(true),
            ),
        };
        if !comment.replies.is_empty() {
            c = c.child(col().key("designs/comment/replies").gap(8.0).px(4.0).children(comment.replies.iter().map(|reply| {
                row()
                    .gap(8.0)
                    .child(el().w(2.0).h_full().min_h(20.0).radius(1.0).fill(if reply.agent { t.ink4 } else { t.line_strong }))
                    .child(
                        text(reply.text.clone()).font(look.ui(weight(TEXT_13, REGULAR)).lh(20.0)).color(t.ink2).wrap().grow(1.0).min_w(0.0),
                    )
            })));
        }
    }
    c.child(reply_row(s, look, sent, label))
}

/// The open comment's card, or the draft's, where its pin is.
pub fn open_card(s: &State, look: Look, layer: &mut Layer, designs: &[Summary], board: &Board, view: View) -> Option<El> {
    let d = &s.designs;
    let (comment, sent) = match (&d.draft, &d.open) {
        (Some(draft), _) => (draft.clone(), false),
        (None, Some(id)) => (d.comments.iter().find(|c| &c.id == id)?.clone(), true),
        _ => return None,
    };
    let design = designs.iter().find(|x| x.id == comment.design)?;
    let placed = board.frames.iter().find(|f| f.id == design.id)?;
    let (x, y) = view.to_screen(placed.body.x, placed.body.y);
    let rect = (x as f32, y as f32, (placed.body.w * view.scale) as f32, (placed.body.h * view.scale) as f32);
    let (left, top) = anchor(s, &comment, rect, design)?;
    let (width, _) = super::canvas::canvas_size(s);
    let left = left.min(width - 12.0 - BUBBLE_WIDTH).max(4.0);
    let number = if sent { number_of(s, &comment.id) } else { 1 };
    let label = format!("Comment {number} on {}", comment.title);
    Some(with_shadows(
        col()
            .key(if sent { format!("designs/comment/{}", comment.id) } else { "designs/comment/open-draft".into() })
            .role("dialog")
            .label(label.clone())
            .absolute(left, top)
            .w(BUBBLE_WIDTH)
            .padding(8.0)
            .corners([3.0, 10.0, 10.0, 10.0])
            .fill(look.t.surface)
            .no_window_drag()
            .on_press(|_: &mut State| {})
            .on_escape(|s: &mut State, _: &mut Tx| s.designs_escape())
            .child(card(s, look, layer, &comment, sent, &label)),
        shadow_raised(look.t),
    ))
}

impl State {
    pub fn designs_open_pin_close(&mut self) {
        self.designs.open = None;
        self.designs.editing = None;
        self.designs.reply = rune::TextEdit::default();
    }
}
