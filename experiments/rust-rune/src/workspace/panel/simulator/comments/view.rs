//! The comment controls in the viewer's header (`SimulatorCommentControls`), and over the screen the layer that pins
//! and draws boxes, the pins and the open comment's bubble (`SimulatorCommentOverlay`).

use rune::{Drag, El, Phase, SurfaceFit, Tx, col, el, row, text};

use super::Draft;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::simulator_comments::{MIN_DRAG, Point};
use crate::theme::Look;
use crate::theme::elevation::{shadow_pin, shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_INLINE;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_10, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::field::entry;
use crate::workspace::panel::browser::comments::send_button;
use crate::workspace::panel::simulator::geometry::Geometry;
use crate::workspace::panel::simulator::types::Connection;

pub const TOGGLE: &str = "simulator/comment";
pub const SEND: &str = "simulator/send-comments";
pub const TEXT: &str = "simulator/comment/text";
const PIN: f32 = 20.0;
const BUBBLE: f32 = 288.0;

fn label(commenting: bool) -> &'static str {
    if commenting { "Stop commenting" } else { "Comment on the simulator" }
}

/// Send with the written drafts' count, then the Comment toggle.
pub fn controls(s: &State, look: Look) -> Vec<El> {
    let comments = &s.simulator.comments;
    let chat = s.simulator.chat.clone().unwrap_or_default();
    let written = comments.ready(&chat).len();
    let live = s.simulator.viewer.as_ref().is_some_and(|v| matches!(v.connection, Connection::Live | Connection::ViewOnly));
    let mut out = Vec::new();
    if written > 0 {
        out.push(send_button(look, SEND, written, comments.failed, comments.sending).on_press(|s: &mut State| s.sim_comments_send()));
    }
    out.push(
        IconButton::new(TOGGLE, &icons::COMMENT_ADD_01, label(comments.commenting))
            .size(IconSide::S32)
            .toggle(if comments.commenting { Toggle::Armed } else { Toggle::Off })
            .disabled(!live && !comments.commenting)
            .on_press(|s: &mut State, _| s.sim_comments_toggle())
            .build(look),
    );
    out
}

fn layer_drag(s: &mut State, drag: &mut Drag, tx: &mut Tx) {
    let (w, h) = (drag.w.max(1.0), drag.h.max(1.0));
    match drag.phase {
        Phase::Down => s.simulator.comments.marking = Some([drag.start_x / w, drag.start_y / h, drag.x / w, drag.y / h]),
        Phase::Move => {
            if let Some(mark) = &mut s.simulator.comments.marking {
                mark[2] = drag.x.clamp(0.0, w) / w;
                mark[3] = drag.y.clamp(0.0, h) / h;
            }
        }
        Phase::Up => {
            s.simulator.comments.marking = None;
            if drag.cancelled() {
                return;
            }
            let (x0, y0) = (drag.start_x.clamp(0.0, w), drag.start_y.clamp(0.0, h));
            let (x1, y1) = (drag.x.clamp(0.0, w), drag.y.clamp(0.0, h));
            let boxed = (x1 - x0).abs() >= MIN_DRAG as f32 && (y1 - y0).abs() >= MIN_DRAG as f32;
            let at = if boxed {
                Point { x: f64::from(x0.min(x1) / w), y: f64::from(y0.min(y1) / h) }
            } else {
                Point { x: f64::from(x0 / w), y: f64::from(y0 / h) }
            };
            let size = boxed.then(|| (f64::from((x1 - x0).abs() / w), f64::from((y1 - y0).abs() / h)));
            s.sim_comments_pin(at, size);
            tx.focus(TEXT, false);
        }
    }
}

fn area(look: Look, key: String, g: &Geometry, (x, y, w, h): (f64, f64, f64, f64), open: bool) -> El {
    let t = look.t;
    let mut e = el()
        .key(key)
        .a11y_hidden()
        .absolute(g.left + x as f32 * g.width, g.top + y as f32 * g.height)
        .w((w as f32 * g.width).max(1.0))
        .h((h as f32 * g.height).max(1.0))
        .radius(RADIUS_INLINE)
        .border(1.5, if open { t.accent } else { t.ink4 })
        .border_dash(4.0, 3.0);
    if open {
        e = e.fill(t.accent_tint.alpha(0.4));
    }
    e
}

fn anchor(draft: &Draft, g: &Geometry) -> (f32, f32) {
    if draft.drawn {
        (g.left + (draft.area.x + draft.area.w) as f32 * g.width + 6.0, g.top + draft.area.y as f32 * g.height)
    } else {
        (g.left + draft.point.x as f32 * g.width, g.top + draft.point.y as f32 * g.height)
    }
}

fn pin(s: &State, look: Look, draft: &Draft, number: usize, g: &Geometry) -> El {
    let t = look.t;
    let (x, y) = anchor(draft, g);
    let key = draft.key.clone();
    let words = s.simulator.comments.text_of(draft).trim().to_owned();
    let name = if words.is_empty() { format!("Comment {number}") } else { format!("Comment {number}: {words}") };
    with_shadows(
        row()
            .key(format!("simulator/pin/{}", draft.key))
            .role("button")
            .label(name)
            .absolute(x, y)
            .size(PIN, PIN)
            .corners([0.0, PIN / 2.0, PIN / 2.0, PIN / 2.0])
            .fill(t.ink)
            .center()
            .no_window_drag()
            .on_press(move |s: &mut State| s.sim_comments_open(&key))
            .child(text(number.to_string()).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(t.on_ink).nowrap()),
        shadow_pin(t),
    )
}

fn bubble(s: &State, look: Look, draft: &Draft, number: usize, g: &Geometry, stage: [f32; 2]) -> El {
    let t = look.t;
    let comments = &s.simulator.comments;
    let (x, y) = anchor(draft, g);
    let left = x.min(stage[0] - 12.0 - BUBBLE).max(4.0);
    let top = y.min((stage[1] - 140.0).max(4.0));
    let capture = if let Some(thumb) = &draft.thumb {
        Some(
            el().key("simulator/comment/capture")
                .w_full()
                .h(96.0)
                .radius(RADIUS_INLINE)
                .border(1.0, t.line_strong)
                .fill(t.field)
                .clip_rounded(RADIUS_INLINE)
                .pixels_fit(thumb, SurfaceFit::Fit),
        )
    } else if draft.pending {
        Some(row().key("simulator/comment/capturing").w_full().h(96.0).center().child(crate::ui::spinner(t, 16.0)))
    } else {
        None
    };
    let error = draft.error.as_ref().map(|error| {
        text(error.clone())
            .key("simulator/comment/error")
            .role("alert")
            .font(look.ui(weight(TEXT_12, REGULAR)).lh(17.0))
            .color(t.red)
            .wrap()
            .w_full()
    });
    let ready = !comments.text_of(draft).trim().is_empty() && draft.png.is_some() && !comments.sending;
    let input = entry(look, &comments.edit, look.ui(weight(TEXT_13, REGULAR)), "Add a comment")
        .key(TEXT)
        .label(format!("Comment {number} on {}", draft.device.name))
        .max_h(160.0)
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.simulator.comments.edit)
        .on_submit(|s: &mut State, _: &mut Tx| s.sim_comments_close());
    let id = draft.key.clone();
    let mut keep = row()
        .key("simulator/comment/send")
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
        keep = keep.on_press(|s: &mut State| s.sim_comments_send());
    }
    let remove = IconButton::new("simulator/comment/remove", &icons::DELETE_02, "Remove comment")
        .size(IconSide::S24)
        .on_press(move |s: &mut State, _| s.sim_comments_remove(&id))
        .build(look);
    with_shadows(
        col()
            .key(format!("simulator/comment/{}", draft.key))
            .role("dialog")
            .label(format!("Comment {number} on {}", draft.device.name))
            .absolute(left, top)
            .w(BUBBLE)
            .gap(8.0)
            .padding(8.0)
            .corners([3.0, 10.0, 10.0, 10.0])
            .fill(t.surface)
            .no_window_drag()
            .on_press(|_: &mut State| {})
            .on_escape(|s: &mut State, _: &mut Tx| {
                s.sim_comments_close();
            })
            .children(capture)
            .children(error)
            .child(row().w_full().pl(4.0).gap(8.0).items_end().child(input).child(remove).child(keep)),
        shadow_raised(t),
    )
}

/// What lies over the screen: the layer while commenting, the box being drawn, this Chat's pins, the open bubble.
pub fn overlay(s: &State, look: Look, g: &Geometry, stage: [f32; 2]) -> Vec<El> {
    let comments = &s.simulator.comments;
    let chat = s.simulator.chat.clone().unwrap_or_default();
    let device = s.simulator.viewer.as_ref().map(|v| v.device.id.as_str()).unwrap_or_default();
    let mut out = Vec::new();
    let mine: Vec<&Draft> = comments.mine(&chat).filter(|draft| draft.device_id == device).collect();
    let open_here = mine.iter().any(|draft| comments.open.as_deref() == Some(draft.key.as_str()));
    if comments.commenting && !open_here {
        out.push(
            el().key("simulator/comment/layer")
                .role("group")
                .label("Click to comment on the simulator, or drag to select an area")
                .absolute(g.left, g.top)
                .size(g.width, g.height)
                .no_window_drag()
                .on_drag(layer_drag),
        );
    }
    for (index, draft) in mine.iter().enumerate() {
        let open = comments.open.as_deref() == Some(draft.key.as_str());
        if draft.drawn {
            out.push(area(
                look,
                format!("simulator/area/{}", draft.key),
                g,
                (draft.area.x, draft.area.y, draft.area.w, draft.area.h),
                open,
            ));
        }
        if !open {
            out.push(pin(s, look, draft, index + 1, g));
        }
    }
    if let Some([x0, y0, x1, y1]) = comments.marking {
        let (w, h) = ((x1 - x0).abs(), (y1 - y0).abs());
        if w * g.width >= MIN_DRAG as f32 && h * g.height >= MIN_DRAG as f32 {
            out.push(area(
                look,
                "simulator/area/marking".into(),
                g,
                (f64::from(x0.min(x1)), f64::from(y0.min(y1)), f64::from(w), f64::from(h)),
                true,
            ));
        }
    }
    if let Some((index, draft)) = mine.iter().enumerate().find(|(_, draft)| comments.open.as_deref() == Some(draft.key.as_str())) {
        out.push(bubble(s, look, draft, index + 1, g, stage));
    }
    out
}
