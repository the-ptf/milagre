//! The canvas's chrome: the bar in the top strip (`DiffBar` with Back, Chat mode…, Remove Link and the Show Chats
//! filter) and the Chat mode dialog over a Link.

use rune::{El, col, row, text};

use super::model::Model;
use crate::app::State;
use crate::data::{CanvasLink, LinkEnd};
use crate::icons::{self, IconSize};
use crate::logic::canvas::CanvasFilter;
use crate::logic::canvas::chat_mode::{
    SEPARATE_DETAIL, SHARE_DETAIL, UNFINISHED, chat_mode_actions, chat_mode_end_label, chat_mode_label, shared_chat_eligibility,
};
use crate::routines::list::inline_error;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::workspace::top_bar::{BAR_END, BAR_GAP};
use crate::workspace::{CHROME_TOP, CORNER_PITCH, GUTTER, main_left};

/// `Dialog`'s width.
const DIALOG_WIDTH: f32 = 440.0;

/// `FILTERS`: each choice's label and the dot beside it.
fn filter_label(filter: CanvasFilter) -> &'static str {
    match filter {
        CanvasFilter::All => "All",
        CanvasFilter::NeedsYou => "Needs you",
        CanvasFilter::Running => "Running",
    }
}

fn back(look: Look) -> El {
    let t = look.t;
    row()
        .key("canvas/back")
        .role("button")
        .label("Back")
        .help("Back")
        .h(CONTROL_SM)
        .px(8.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .focusable(true)
        .on_press(|s: &mut State| s.close_canvas())
        .child(icons::glyph(&icons::ARROW_LEFT_02, IconSize::S14, t.ink3).group_color(t.ink))
        .child(text("Back").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .hover_group()
}

/// `Segmented size="large"` with each choice's dot and count.
fn filter_bar(s: &State, look: Look, counts: [usize; 3]) -> El {
    let t = look.t;
    let on_fill = if look.dark() { t.field.mix(t.ink, 0.14) } else { t.surface };
    let mut track = row()
        .key("canvas/filter")
        .role("radiogroup")
        .label("Show Chats")
        .focus_group()
        .padding(2.0)
        .gap(2.0)
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .no_window_drag();
    for (index, filter) in CanvasFilter::ALL.into_iter().enumerate() {
        let on = s.canvas.filter == filter;
        let dot = match filter {
            CanvasFilter::All => None,
            CanvasFilter::NeedsYou => Some(t.orange),
            CanvasFilter::Running => Some(t.accent),
        };
        let mut segment = row()
            .key(format!("canvas/filter/{index}"))
            .role("radio")
            .label(filter_label(filter))
            .h(CONTROL_SM)
            .px(12.0)
            .gap(6.0)
            .items_center()
            .radius(RADIUS_CHIP)
            .no_window_drag()
            .focusable(true)
            .checked(on)
            .on_press(move |s: &mut State| s.canvas_filter(filter))
            .children(dot.map(|color| crate::ui::dot(color, 6.0)))
            .child(text(filter_label(filter)).font(look.ui(weight(TEXT_13, MEDIUM))).color(if on { t.ink } else { t.ink2 }).nowrap())
            .child(text(counts[index].to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(if on { t.ink2 } else { t.ink3 }).nowrap());
        segment = if on { with_shadows(segment.fill(on_fill), shadow_btn(t)) } else { segment.hover(t.hover) };
        track = track.child(segment);
    }
    track
}

/// The bar in the top strip while the canvas shows, in place of the Chat's title.
pub fn bar(s: &State, look: Look, model: Option<&Model>) -> El {
    let left = main_left(s).max(BAR_END + BAR_GAP);
    let right = s.window()[0] - GUTTER - CORNER_PITCH;
    let selected = s.canvas.selected.as_deref().and_then(|id| s.canvas.link(id));
    let counts = model.map_or([0; 3], |model| model.counts);
    let mut trailing = row().key("canvas/bar/trailing").gap(8.0).items_center().no_window_drag();
    if let Some(link) = selected
        && link.a.worktree_path.is_some()
        && link.b.worktree_path.is_some()
    {
        let label = if link.transition.is_some() { "Finish switching\u{2026}" } else { "Chat mode\u{2026}" };
        trailing = trailing.child(
            Button::new("canvas/chat-mode", label)
                .variant(Variant::Secondary)
                .on_press(|s: &mut State, _| s.canvas_open_mode())
                .build(look),
        );
    }
    if selected.is_some() {
        trailing = trailing.child(
            Button::new("canvas/remove-link", "Remove Link")
                .variant(Variant::DangerGhost)
                .on_press(|s: &mut State, _| s.canvas_remove_link())
                .build(look),
        );
    }
    row()
        .key("canvas/bar")
        .absolute(left, CHROME_TOP)
        .w((right - left).max(0.0))
        .h(CONTROL_MD)
        .items_center()
        .justify_between()
        .child(row().gap(8.0).items_center().child(back(look)))
        .child(trailing.child(filter_bar(s, look, counts)))
}

/// The Worktree's branch an end names, as the snapshot read it.
fn branch_of<'a>(s: &'a State, end: &LinkEnd) -> Option<&'a str> {
    let path = end.worktree_path.as_deref()?;
    let snapshot = s.canvas.snapshot.ok()?;
    snapshot
        .projects
        .iter()
        .filter_map(|project| project.state.as_ref())
        .flat_map(|state| state.worktrees.values())
        .find(|worktree| worktree.path.as_ref() == path)
        .map(|worktree| worktree.name.as_ref())
}

fn paragraph(look: Look, words: &str, ink: rune::Color) -> El {
    text(words.to_owned()).font(look.ui(weight(TEXT_13, REGULAR))).color(ink).w_full().wrap().mt(12.0)
}

fn body(s: &State, look: Look, link: &CanvasLink, error: Option<&str>) -> El {
    let t = look.t;
    let projects = s.canvas.snapshot.ok().map_or(&[][..], |snapshot| snapshot.projects.as_slice());
    let mut out = col().key("canvas/mode/body").w_full().mt(-4.0).child(paragraph(look, chat_mode_label(link), t.ink2));
    if link.shared_chat.is_none() {
        out = out.child(paragraph(look, SHARE_DETAIL, t.ink));
        if let Some(reason) = shared_chat_eligibility(link, projects) {
            out = out.child(paragraph(look, reason, t.ink2));
        }
    }
    if link.transition.is_some() {
        out = out.child(paragraph(look, UNFINISHED, t.ink));
    }
    if link.shared_chat.is_some() {
        out = out.child(paragraph(look, SEPARATE_DETAIL, t.ink));
    }
    let ends = [&link.a, &link.b].map(|end| chat_mode_end_label(end, projects, branch_of(s, end)));
    out =
        out.child(col().key("canvas/mode/ends").mt(12.0).w_full().children(
            ends.into_iter().map(|end| text(end).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap_anywhere()),
        ));
    out.children(error.map(|error| inline_error(look, "canvas/mode/error", error).mt(12.0)))
}

/// The Chat mode dialog, while a Link's is open.
pub fn overlays(s: &State, look: Look, layer: &mut Layer) {
    let Some(mode) = &s.canvas.mode else { return };
    let Some(link) = s.canvas.link(&mode.link) else { return };
    let projects = s.canvas.snapshot.ok().map_or(&[][..], |snapshot| snapshot.projects.as_slice());
    let mut buttons = vec![
        Button::new("canvas/mode/cancel", "Cancel")
            .variant(Variant::Ghost)
            .disabled(mode.busy)
            .on_press(|s: &mut State, _| s.canvas_close_mode())
            .build(look),
    ];
    for (choice, label) in chat_mode_actions(link, projects) {
        let label = if mode.busy { "Switching\u{2026}" } else { label };
        buttons.push(
            Button::new(format!("canvas/mode/{}", choice.id()), label)
                .disabled(mode.busy)
                .on_press(move |s: &mut State, _| s.canvas_change_mode(choice))
                .build(look),
        );
    }
    let spec = DialogSpec { key: "canvas/mode", title: "Chat mode", description: None, width: DIALOG_WIDTH, bar: false };
    dialog(look, spec, body(s, look, link, mode.error.as_deref()), buttons, |s: &mut State, _| s.canvas_close_mode(), layer);
}
