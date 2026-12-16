//! The flow page's buttons and popovers (`FlowPageParts.tsx`, `FlowPopover.tsx`): the outline and primary buttons, the
//! Draft chip with its changes and Discard, Publish revision N with what it changes, and End Run.

use rune::{El, HasPopup, Icon, Tx, col, el, row, text};
use rune_kit::{Placement, popover, scrim_tx};

use super::{Pop, in_progress};
use crate::app::State;
use crate::data::routines::Routine;
use crate::data::routines::act::Act;
use crate::icons::{self, IconSize};
use crate::logic::routines::flow_look::run_name;
use crate::logic::routines::ops::needs_answer;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{enable, press};
use crate::ui::overlay::{Layer, overlay_kit, raised};

/// `outlineButton`: 32 high, a `line-strong` border on `surface`, 13 medium ink.
pub fn outline(
    look: Look,
    key: &str,
    icon: Option<&'static Icon>,
    label: &str,
    disabled: bool,
    on: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .h(32.0)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .hover(t.hover)
        .no_window_drag()
        .children(icon.map(|icon| icons::glyph(icon, IconSize::S14, t.ink)))
        .child(text(label.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap());
    enable(e, disabled, Some(press(on)))
}

/// `outlineButton` in red: a destructive confirm.
pub fn outline_danger(look: Look, key: &str, label: &str, small: bool, on: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    let size = if small { TEXT_12 } else { TEXT_13 };
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .h(if small { 28.0 } else { 32.0 })
        .px(if small { 8.0 } else { 12.0 })
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.red.alpha(0.3))
        .fill(t.surface)
        .hover(t.hover)
        .no_window_drag()
        .child(text(label.to_string()).font(look.ui(weight(size, MEDIUM))).color(t.red_ink).nowrap());
    enable(e, false, Some(press(on)))
}

/// `primaryButton`: 32 high, the ink fill with a `surface` label; dimmed while it can't be pressed.
pub fn primary(look: Look, key: &str, label: &str, dim: bool, on: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .h(32.0)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.ink)
        .hover_fill(t.ink.alpha(t.ink.a * 0.9))
        .no_window_drag()
        .focusable(true)
        .child(text(label.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.surface).nowrap())
        .on_press_tx(on);
    if dim { e.opacity(0.4) } else { e }
}

fn close(s: &mut State) {
    s.routines.flow.pop = None;
    s.routines.flow.discarding = false;
}

/// A popover under `anchor` while `pop` is open, closed by its scrim and Escape.
#[allow(clippy::too_many_arguments)]
fn surface(look: Look, key: &str, label: &str, anchor: &str, width: f32, end: bool, body: El, layer: &mut Layer) {
    layer.push(scrim_tx(format!("{key}-scrim"), |s: &mut State, _: &mut Tx| close(s)));
    let panel = raised(look, body.w(width))
        .key(key)
        .role("dialog")
        .label(label)
        .on_escape(|s: &mut State, _: &mut Tx| close(s))
        .focus_return(anchor.to_string());
    let placement = if end { Placement::BottomEnd } else { Placement::BottomStart };
    layer.push(popover::anchored(&overlay_kit(look), panel, anchor, placement, 6.0));
}

fn toggle(pop: Pop) -> impl Fn(&mut State, &mut Tx) {
    move |s: &mut State, _: &mut Tx| {
        let flow = &mut s.routines.flow;
        flow.discarding = false;
        flow.pop = if flow.pop == Some(pop) { None } else { Some(pop) };
    }
}

fn count(changes: usize) -> String {
    if changes == 1 { "1 change".into() } else { format!("{changes} changes") }
}

/// `DraftChip`: "Draft, 3 changes", opening the changes with Discard draft.
pub fn draft_chip(s: &State, look: Look, changes: &[String], layer: &mut Layer) -> El {
    let t = look.t;
    let open = s.routines.flow.pop == Some(Pop::Draft);
    let label = format!("Draft, {}", count(changes.len()));
    let chip = row()
        .key("flow/draft-chip")
        .role("button")
        .label(label.clone())
        .has_popup(HasPopup::Menu)
        .expanded(open)
        .h(24.0)
        .px(8.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .fill(if open { t.hover2 } else { t.field })
        .hover(t.hover2)
        .no_window_drag()
        .focusable(true)
        .on_press_tx(toggle(Pop::Draft))
        .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink2));
    if !open {
        return chip;
    }
    let lines = changes.iter().map(|line| text(line.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).truncate().py(2.0));
    let foot = if s.routines.flow.discarding {
        row()
            .key("flow/discard-question")
            .gap(8.0)
            .center_y()
            .px(8.0)
            .pt(8.0)
            .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
            .child(
                text("Discard the draft and its changes?").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).wrap(),
            )
            .child(small_outline(look, "flow/discard-keep", "Keep", |s: &mut State, _: &mut Tx| s.routines.flow.discarding = false))
            .child(outline_danger(look, "flow/discard-confirm", "Discard", true, |s: &mut State, _: &mut Tx| s.flow_discard()))
    } else {
        menu_row(look, "flow/discard", &icons::DELETE_02, "Discard draft", true, |s: &mut State, _: &mut Tx| {
            s.routines.flow.discarding = true
        })
    };
    let body = col().child(col().max_h(192.0).px(8.0).pt(4.0).pb(8.0).children(lines)).child(foot);
    surface(look, "flow/draft-menu", "Draft", "flow/draft-chip", 320.0, false, body, layer);
    chip
}

fn small_outline(look: Look, key: &str, label: &str, on: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    row()
        .key(key)
        .role("button")
        .label(label)
        .h(28.0)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .hover(t.hover)
        .focusable(true)
        .no_window_drag()
        .on_press_tx(on)
        .child(text(label.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
}

/// `MenuRow`: a 32 row with a 16 glyph.
pub fn menu_row(look: Look, key: &str, icon: &'static Icon, label: &str, danger: bool, on: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    let ink = if danger { t.red_ink } else { t.ink };
    row()
        .key(key)
        .role("menuitem")
        .label(label)
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .focusable(true)
        .no_window_drag()
        .on_press_tx(on)
        .child(el().size(20.0, 20.0).center().child(icons::glyph(icon, IconSize::S16, if danger { t.red_ink } else { t.ink2 })))
        .child(text(label.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(ink).truncate())
}

/// Why Publish can't go yet: the first problem, or nothing changed since the revision.
pub fn publish_blocked(revision: u32, changes: &[String], problem: Option<&str>) -> Option<String> {
    problem.map(str::to_string).or_else(|| (revision > 0 && changes.is_empty()).then(|| "No changes to publish".to_string()))
}

fn publish_note(routine: &Routine, revision: u32) -> String {
    let next = revision + 1;
    if revision == 0 {
        return "New Runs use revision 1 once you turn the flow on.".into();
    }
    let runs = in_progress(routine);
    if runs.is_empty() {
        return format!("Runs in progress keep revision {revision}. New Runs use revision {next}.");
    }
    let names: Vec<String> = runs.iter().map(|run| run_name(routine, run)).collect();
    let keeps = if names.len() == 1 { "keeps" } else { "keep" };
    let waiting = runs.iter().any(|run| run.flow.as_ref().is_some_and(needs_answer));
    let still = if waiting { " and still waits for you" } else { "" };
    format!("{} {keeps} revision {revision}{still}. New Runs use revision {next}.", names.join(", "))
}

/// `PublishButton`: Publish revision N, with its dialog of changes.
pub fn publish_button(s: &State, look: Look, routine: &Routine, changes: &[String], problem: Option<&str>, layer: &mut Layer) -> El {
    let t = look.t;
    let revision = super::revision(routine);
    let next = revision + 1;
    let blocked = publish_blocked(revision, changes, problem);
    let open = s.routines.flow.pop == Some(Pop::Publish);
    let label = format!("Publish revision {next}");
    let can = blocked.is_none();
    let mut button = primary(look, "flow/publish", &label, !can, move |s: &mut State, tx: &mut Tx| {
        if can {
            toggle(Pop::Publish)(s, tx);
        }
    })
    .has_popup(HasPopup::Dialog)
    .expanded(open);
    if let Some(why) = &blocked {
        button = button.help(why.clone());
    }
    if !open || !can {
        return button;
    }
    let since =
        if revision == 0 { "The first revision".to_string() } else { format!("{} since revision {revision}", count(changes.len())) };
    let lines = changes.iter().map(|line| {
        row()
            .gap(8.0)
            .px(12.0)
            .py(8.0)
            .center_y()
            .child(icons::glyph(&icons::PENCIL_EDIT_02, IconSize::S14, t.ink3))
            .child(text(line.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).truncate())
    });
    let busy = s.routines.flow.publishing;
    let body = col()
        .padding(10.0)
        .child(text(label.clone()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(3))
        .child(text(since).mt(4.0).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
        .children(
            (!changes.is_empty())
                .then(|| col().key("flow/publish-changes").mt(12.0).max_h(192.0).radius(RADIUS_CONTROL).fill(t.field).children(lines)),
        )
        .child(note(look, &icons::ALERT_02, t.orange_tint, t.orange_ink, publish_note(routine, revision)).mt(12.0))
        .child(
            row()
                .mt(16.0)
                .gap(8.0)
                .justify_end()
                .child(outline(look, "flow/publish-cancel", None, "Cancel", false, |s: &mut State, _: &mut Tx| close(s)))
                .child(primary(
                    look,
                    "flow/publish-confirm",
                    if busy { "Publishing…" } else { &label },
                    busy,
                    |s: &mut State, _: &mut Tx| s.flow_publish(),
                )),
        );
    surface(look, "flow/publish-dialog", &label, "flow/publish", 380.0, true, body, layer);
    button
}

/// A note: a 14 glyph and 12 text on a tint.
pub fn note(look: Look, icon: &'static Icon, fill: rune::Color, ink: rune::Color, words: String) -> El {
    row()
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .radius(RADIUS_CONTROL)
        .fill(fill)
        .child(icons::glyph(icon, IconSize::S14, ink).mt(1.0))
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(ink).grow(1.0).min_w(0.0).wrap())
}

/// `EndRunButton`: End Run, asking first.
pub fn end_run(s: &State, look: Look, name: &str, layer: &mut Layer) -> El {
    let t = look.t;
    let open = s.routines.flow.pop == Some(Pop::End);
    let button =
        outline(look, "flow/end", Some(&icons::STOP), "End Run", false, toggle(Pop::End)).has_popup(HasPopup::Dialog).expanded(open);
    if !open {
        return button;
    }
    let body = col()
        .padding(10.0)
        .child(text(format!("End {name}?")).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(3))
        .child(
            text("It stops where it is. What it already did stays, and its Worktree too.")
                .mt(4.0)
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink2)
                .wrap(),
        )
        .child(
            row()
                .mt(16.0)
                .gap(8.0)
                .justify_end()
                .child(outline(look, "flow/end-cancel", None, "Cancel", false, |s: &mut State, _: &mut Tx| close(s)))
                .child(outline_danger(look, "flow/end-confirm", "End Run", false, |s: &mut State, _: &mut Tx| s.flow_act(Act::End))),
        );
    surface(look, "flow/end-dialog", &format!("End {name}"), "flow/end", 300.0, true, body, layer);
    button
}
