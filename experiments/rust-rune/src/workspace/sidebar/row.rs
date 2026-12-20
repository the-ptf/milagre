//! A Chat row (`ChatRow.tsx`, `InboxLines.tsx`), title first: the title with its time slot, then the Project, the
//! family badge, Linear, diff and computer, with the PR chip at the right. The time slot holds the turning spinner,
//! an attention mark, the age when Show › Last activity is on, the unread dot or the failed mark; hovering a row that
//! can go Done swaps it for the Done button.
//!
//! The row opens its Chat on a press, its menu on a secondary press, drags as a [`ChatDrag`] and takes drops.

use rune::{Color, DragPayload, El, Icon, TextStyle, col, el, row, text};
use rune_kit::TextInput;

use super::ROW_INSET;
use super::drag::ChatDrag;
use super::list::{Family, PrBadge, Row};
use crate::app::State;
use crate::icons;
use crate::logic::lists::chat_row::ChatRowShow;
use crate::logic::lists::order::{DropIntent, DropZone, format_line_count};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::logic::prs::blockers::{PrIcon, PrTone};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_12, TEXT_14, weight};
use crate::theme::{Look, Theme};
use crate::ui::motion::Press;
use crate::ui::{dot, spinner};

/// A row (`h-[54px]`).
pub const ROW_HEIGHT: f32 = 54.0;
/// The side padding (`px-3`) and top (`pt-2`).
pub const ROW_PAD_X: f32 = 12.0;
pub const ROW_PAD_TOP: f32 = 8.0;
/// The Project tile on the second line.
pub const SMALL_ICON: f32 = 14.0;
/// The title line (`h-5`).
pub const TITLE_LINE: f32 = 20.0;
/// The second line (`h-4`), 2 points under the title.
pub const FACT_LINE: f32 = 16.0;
pub const LINE_GAP: f32 = 2.0;
/// The space under a row (`pb-px`).
pub const EDGE_ROW_PAD: f32 = 1.0;
/// How far each Subchat level indents (`pl-4`, `pl-8`), and where its guide lines sit (`left-[19px]`, `left-[35px]`).
pub const SUBCHAT_INDENT: f32 = 16.0;
pub const SUBCHAT_GUIDE: f32 = 19.0;
/// The Done button's corner inside the row (`right-4 top-2`).
pub const DONE_INSET: f32 = 8.0;
/// The rename field's key, which takes focus when renaming starts.
pub const RENAME_FIELD: &str = "sidebar/rename";
/// The longest name the rename field keeps (`maxLength`).
pub const RENAME_MAX: usize = 120;

/// A row's pitch in the list: its height and the space under it.
pub fn row_pitch() -> f32 {
    ROW_HEIGHT + EDGE_ROW_PAD
}

fn hug(icon: &'static Icon, size: f32, stroke: f32, color: Color) -> El {
    rune::icon(icon, size).icon_stroke_scale(stroke / 1.8).color(color)
}

fn mark_tone(t: &Theme, mark: ChatMark) -> Color {
    match mark {
        ChatMark::Question => t.orange_ink,
        ChatMark::Running | ChatMark::Background | ChatMark::Delegated => t.ink3,
        _ => match chat_mark_presentation(mark).tone {
            crate::logic::marks::Tone::Orange => t.orange_ink,
            crate::logic::marks::Tone::Red => t.red_ink,
            crate::logic::marks::Tone::Ink3 | crate::logic::marks::Tone::Ink4 => t.ink3,
            _ => t.accent,
        },
    }
}

fn slot(mark: ChatMark, glyph: El) -> El {
    row().w(16.0).justify_center().child(glyph).key("mark").role("img").label(chat_mark_presentation(mark).label)
}

fn time_slot(look: Look, r: &Row, show: ChatRowShow) -> Option<El> {
    let t = look.t;
    let attention = |icon| slot(r.mark, hug(icon, 14.0, 1.8, mark_tone(t, r.mark)));
    let mark = match chat_mark_presentation(r.mark).icon {
        MarkIcon::Spinner => Some(slot(r.mark, spinner(t, 12.0))),
        MarkIcon::Bubble => Some(attention(&icons::BUBBLE_CHAT_QUESTION)),
        MarkIcon::ShieldAlert => Some(attention(&icons::SHIELD_ALERT)),
        MarkIcon::Link => Some(attention(&icons::LINK_04)),
        _ => None,
    };
    let base = row().key("sidebar/time").gap(6.0).items_center().pl(8.0);
    let unread = r.unread.then(|| dot(t.accent, 8.0).key("unread").role("img").label("Unread"));
    if let Some(mark) = mark {
        return Some(base.child(mark).children(unread.filter(|_| !r.tab_chats.is_empty())));
    }
    let ago = show.last_activity.then(|| {
        let (style, ink) = if r.unread { (weight(TEXT_12, MEDIUM), t.ink) } else { (weight(TEXT_12, REGULAR), t.ink3) };
        text(r.age.clone()).key("sidebar/ago").font(look.sidebar(style)).color(ink)
    });
    let failed = (!r.unread && r.failed).then(|| hug(&icons::ALERT_CIRCLE, 14.0, 1.8, t.red).key("mark").role("img").label("Failed"));
    if ago.is_none() && unread.is_none() && failed.is_none() {
        return None;
    }
    Some(base.children(ago).children(unread).children(failed))
}

fn title_style(look: Look, r: &Row) -> (TextStyle, Color) {
    let t = look.t;
    let quiet = r.mark == ChatMark::Idle && !r.unread && !r.failed;
    (look.sidebar(TEXT_14), if quiet { t.ink2 } else { t.ink })
}

fn title_line(look: Look, r: &Row, show: ChatRowShow, doneable: bool) -> El {
    let t = look.t;
    let (font, ink) = title_style(look, r);
    let mut line = row().key("sidebar/title-line").h(TITLE_LINE).min_w(0.0).gap(6.0).items_center();
    if r.pinned {
        line = line.child(hug(&icons::PIN, 12.0, 1.8, t.ink4).role("img").label("Pinned"));
    }
    line = line.child(text(r.title.clone()).key("title").font(font).color(ink).truncate().shrink().min_w(0.0).grow(1.0));
    if let Some(slot) = time_slot(look, r, show) {
        line = line.child(if doneable { slot.group_opacity(1.0, 0.0) } else { slot });
    }
    line
}

/// The family badge (`FamilyBadge`): the Subchat count, which folds and unfolds them.
fn family_badge(look: Look, r: &Row, family: Family) -> El {
    let asking = family.asking;
    let t = look.t;
    let (fill, ink) = if asking {
        (t.orange, Color::BLACK)
    } else if family.open {
        (t.accent_tint, t.accent_ink)
    } else {
        (t.line_strong, t.ink)
    };
    let parent = r.key.clone();
    let plural = if family.count == 1 { "" } else { "s" };
    let label = format!(
        "{} {} subchat{plural} of {}{}",
        if family.open { "Hide" } else { "Show" },
        family.count,
        r.title,
        if asking { ", one needs you" } else { "" }
    );
    row()
        .key(format!("sidebar/family/{}", r.key))
        .h(16.0)
        .min_w(16.0)
        .px(4.0)
        .center()
        .radius(8.0)
        .fill(fill)
        .role("button")
        .label(label)
        .expanded(family.open)
        .hover_alone()
        .on_press(move |s: &mut State| s.sidebar_toggle_family(&parent))
        .child(text(family.count.to_string()).font(look.sidebar(weight(TEXT_10, SEMIBOLD))).color(ink))
}

/// The Project tile (`RowProjectIcon`): its initial on ink, or the Chats bubble.
fn project_icon(look: Look, r: &Row) -> El {
    let t = look.t;
    if r.chats_home {
        return hug(&icons::BUBBLE_CHAT, SMALL_ICON, 1.8, t.ink4);
    }
    let letter = r.initial.trim().chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "P".into());
    let inner = text(letter).font(look.ui(weight(TEXT_10.lh(SMALL_ICON), SEMIBOLD))).color(t.on_ink);
    el().size(SMALL_ICON, SMALL_ICON).radius(RADIUS_INLINE).fill(t.ink).center().child(inner)
}

fn pr_glyph(icon: PrIcon) -> &'static Icon {
    match icon {
        PrIcon::Merged => &icons::GIT_MERGE,
        PrIcon::Closed => &icons::GIT_PULL_REQUEST_CLOSED,
        PrIcon::Draft => &icons::GIT_PULL_REQUEST_DRAFT,
        PrIcon::Ready => &icons::TICK_02,
        PrIcon::Checking => &icons::CIRCLE_DOT,
        PrIcon::Open => &icons::GIT_PULL_REQUEST,
    }
}

fn pr_tone(t: &Theme, tone: PrTone) -> Color {
    match tone {
        PrTone::Ink3 => t.ink3,
        PrTone::Green => t.green,
        PrTone::Orange => t.orange,
        PrTone::Red => t.red,
        PrTone::Purple => t.purple,
    }
}

fn pr_label_ink(t: &Theme, tone: PrTone) -> Color {
    match tone {
        PrTone::Ink3 => t.ink3,
        PrTone::Green => t.green_ink,
        PrTone::Orange => t.orange_ink,
        PrTone::Red => t.red_ink,
        PrTone::Purple => t.purple_ink,
    }
}

/// The PR chip (`PullRequestChip`): the number (or `+N` for several) in the PR's colour.
fn pr_chip(look: Look, prs: &[PrBadge]) -> El {
    let t = look.t;
    let pr = &prs[0];
    let several = prs.len() > 1;
    let shown = if several { format!("+{}", prs.len()) } else { pr.number.map(|n| n.to_string()).unwrap_or_default() };
    let label = if several { format!("{} pull requests", prs.len()) } else { pr.description.clone() };
    row()
        .key("sidebar/pr")
        .gap(4.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .role("link")
        .label(label)
        .child(icons::glyph(pr_glyph(pr.icon), icons::IconSize::S12, pr_tone(t, pr.tone)))
        .child(text(shown).font(look.sidebar(weight(TEXT_12, REGULAR))).color(pr_label_ink(t, pr.tone)))
}

fn linear_chip(look: Look, issue: &str) -> El {
    let t = look.t;
    row()
        .key("sidebar/linear")
        .gap(6.0)
        .items_center()
        .role("link")
        .label(format!("Open Linear issue {issue}"))
        .child(rune::icon(&icons::LOGO_LINEAR_MONO, 11.0).color(t.ink2))
        .child(text(issue.to_owned()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(t.ink2))
}

fn diff_text(look: Look, (added, removed): (u64, u64)) -> El {
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    row()
        .key("sidebar/diff")
        .gap(4.0)
        .child(text(format!("+{}", format_line_count(added as f64))).font(small).color(look.t.diff_add))
        .child(text(format!("−{}", format_line_count(removed as f64))).font(small).color(look.t.diff_remove))
}

pub(super) fn computer_icon(r: &Row) -> &'static Icon {
    let name = r.computer.to_lowercase();
    if r.offline {
        &icons::CLOUD_OFF
    } else if ["studio", "mini", "imac"].iter().any(|word| name.contains(word)) {
        &icons::COMPUTER
    } else {
        &icons::LAPTOP
    }
}

fn computer(look: Look, r: &Row, stroke: f32, icon_ink: Option<Color>, ink: Color) -> El {
    let label = if r.offline { format!("{}, offline", r.computer) } else { r.computer.clone() };
    row()
        .key("sidebar/computer")
        .gap(4.0)
        .min_w(0.0)
        .shrink()
        .items_center()
        .child(hug(computer_icon(r), 12.0, stroke, icon_ink.unwrap_or(ink)))
        .child(text(label).font(look.sidebar(weight(TEXT_12, REGULAR))).color(ink).truncate().shrink())
}

/// What a row's second line shows, from Filters › Show.
struct Facts<'a> {
    show: ChatRowShow,
    computer: bool,
    linear: Option<&'a str>,
    diff: Option<(u64, u64)>,
    prs: &'a [PrBadge],
}

fn facts_of<'a>(s: &State, r: &'a Row) -> Facts<'a> {
    let show = s.sidebar.show;
    Facts {
        show,
        computer: show.computer && s.sidebar.data.computers.ids().len() > 1,
        linear: r.linear.as_deref().filter(|_| show.linear_issue),
        diff: r.diff.filter(|(added, removed)| show.diff && added + removed > 0),
        prs: if show.pull_requests { &r.prs } else { &[] },
    }
}

fn separator(look: Look, ink: Color) -> El {
    text("·").font(look.sidebar(weight(TEXT_12, REGULAR))).color(ink)
}

/// A fact after the Project: with its dot, as one piece that wraps out of the clipped line whole when it doesn't fit.
fn extra(look: Look, fact: El) -> El {
    row().gap(6.0).ml(6.0).items_center().child(separator(look, look.t.ink4)).child(fact)
}

/// The second line (`InboxLine`).
fn edge_line(look: Look, r: &Row, facts: &Facts, family: Option<Family>, active: bool) -> El {
    let t = look.t;
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    let mut left = row().grow(1.0).shrink().min_w(0.0).h(FACT_LINE).flex_wrap().gap(0.0).items_center().child(
        row()
            .gap(6.0)
            .min_w(0.0)
            .shrink()
            .items_center()
            .child(project_icon(look, r))
            .child(text(r.project.clone()).key("sidebar/project").font(small).color(t.ink3).truncate().shrink()),
    );
    if let Some(family) = family {
        left = left.child(family_badge(look, r, family));
    }
    if let Some(issue) = facts.linear {
        left = left.child(extra(look, linear_chip(look, issue)));
    }
    if let Some(diff) = facts.diff {
        left = left.child(extra(look, diff_text(look, diff)));
    }
    if facts.computer {
        let ink = if r.offline {
            t.orange_ink
        } else if active {
            t.ink2
        } else {
            t.ink3
        };
        let mut chip = computer(look, r, 1.8, None, ink).ml(2.0);
        if !r.offline && !active {
            chip = chip.group_color(t.ink2);
        }
        left = left.child(chip);
    }
    let mut line = row().key("sidebar/fact-line").h(FACT_LINE).min_w(0.0).gap(8.0).items_center().child(left.clip_rounded(0.0));
    if facts.show.pull_requests && !facts.prs.is_empty() {
        line = line.child(pr_chip(look, facts.prs));
    }
    line
}

fn rename_field(s: &State, look: Look) -> El {
    let edit = match &s.sidebar.renaming {
        Some((_, edit)) => edit,
        None => &s.sidebar.scratch,
    };
    el().key(RENAME_FIELD).grow(1.0).shrink().min_w(0.0).child(
        TextInput::new(edit)
            .label("Chat name")
            .plain()
            .width(None)
            .height(TITLE_LINE)
            .text_style(look.sidebar(TEXT_14))
            .on_edit(|s: &mut State| {
                let sidebar = &mut *s.sidebar;
                match &mut sidebar.renaming {
                    Some((_, edit)) => edit,
                    None => &mut sidebar.scratch,
                }
            })
            .on_submit(|s: &mut State, _| s.sidebar_commit_rename())
            .on_key(|s: &mut State, key: &rune::KeyEvent, _| {
                if key.key == rune::Key::Escape {
                    s.sidebar_cancel_rename();
                    return true;
                }
                false
            })
            .on_blur(|s: &mut State, _| s.sidebar_commit_rename())
            .build(&crate::theme::kit(look)),
    )
}

fn hover_actions(look: Look, r: &Row) -> El {
    let t = look.t;
    let key = r.key.clone();
    let done = row()
        .key(format!("sidebar/done/{}", r.key))
        .h(20.0)
        .px(4.0)
        .gap(4.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .press_color_now(t.ink)
        .role("button")
        .label(format!("Mark {} Done", r.title))
        .hover_alone()
        .on_press(move |s: &mut State| s.sidebar_row_done(&key))
        .child(hug(&icons::TICK_02, 14.0, 1.8, t.ink2))
        .child(text("Done").font(look.sidebar(weight(TEXT_12, MEDIUM))).color(t.ink2));
    row()
        .key(format!("sidebar/actions/{}", r.key))
        .pin(None, Some(DONE_INSET), Some(DONE_INSET), None)
        .gap(2.0)
        .items_center()
        .group_opacity(0.0, 1.0)
        .child(super::snooze::button(look, r))
        .child(done)
}

fn drop_mark(s: &State, look: Look, key: &str) -> Option<El> {
    let drag = s.sidebar.drag.as_ref()?;
    let target = drag.target.as_ref().filter(|target| target.key == key)?;
    let intent = s.sidebar_drop_intent();
    let t = look.t;
    match (intent, target.zone) {
        (DropIntent::None, _) => None,
        (DropIntent::Link | DropIntent::Invalid(_), DropZone::On) => {
            let ring = if matches!(intent, DropIntent::Invalid(_)) { t.red } else { t.accent };
            Some(el().key("sidebar/drop-target").pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).radius(RADIUS_CONTROL).border(2.0, ring))
        }
        (_, zone) => {
            let edge = if zone == DropZone::Before { (Some(-1.0), None) } else { (None, Some(-1.0)) };
            Some(el().key("sidebar/drop-line").pin(Some(4.0), edge.0, Some(4.0), edge.1).h(2.0).radius(1.0).fill(t.accent))
        }
    }
}

fn body(s: &State, look: Look, r: &Row, family: Option<Family>, active: bool, doneable: bool) -> El {
    let renaming = s.sidebar.renaming.as_ref().is_some_and(|(key, _)| *key == r.key);
    let facts = facts_of(s, r);
    let out = col().px(ROW_PAD_X).pt(ROW_PAD_TOP).gap(LINE_GAP);
    if renaming {
        return out.child(rename_field(s, look));
    }
    out.child(title_line(look, r, facts.show, doneable)).child(edge_line(look, r, &facts, family, active))
}

/// One Chat row: its wrapper (Subchat indent and guides) around the row itself, keyed by the Chat.
pub fn chat_row(s: &State, look: Look, r: &Row, depth: usize, family: Option<Family>) -> El {
    let t = look.t;
    let active = !super::new_chat_open(s)
        && (s.open.as_deref().is_some_and(|key| r.represents(key)) || s.sidebar_stand_in().as_deref() == Some(r.key.as_str()));
    let renaming = s.sidebar.renaming.as_ref().is_some_and(|(key, _)| *key == r.key);
    let doneable = !r.done() && !renaming && s.sidebar.drag.is_none();
    let key = r.key.clone();
    let (menu_key, drag_key, over_key, drop_key, key_key) = (key.clone(), key.clone(), key.clone(), key.clone(), key.clone());
    let mut button = body(s, look, r, family, active, doneable)
        .key(r.key.clone())
        .h(ROW_HEIGHT)
        .mx(ROW_INSET)
        .radius(RADIUS_CONTROL)
        .fill(if active || renaming { t.hover2 } else { Color::TRANSPARENT })
        .hover_group_pointer()
        .role("button")
        .label(r.title.clone())
        .description(format!("{} · {}", r.project, chat_mark_presentation(r.mark).label))
        .checked(active)
        .focusable(true)
        .press_on_return();
    if !active && !renaming {
        button = button.hover(t.hover);
    }
    if !renaming {
        button = button
            .on_press_tx(move |s: &mut State, tx| super::fold::pick(s, &key, tx))
            .on_secondary_press(move |s: &mut State, at, _| s.sidebar_open_menu(&menu_key, at))
            .on_key(move |s: &mut State, event: &rune::KeyEvent, _| s.sidebar_drag_key(&key_key, event))
            .drag_threshold(4.0)
            .drag_preview_label(r.title.clone())
            .on_drag_payload(move |_: &State| Some(DragPayload::new(ChatDrag { key: drag_key.clone() })))
            .on_payload_drag_start(|s: &mut State, payload: &DragPayload, _| {
                if let Some(drag) = payload.downcast_ref::<ChatDrag>() {
                    s.sidebar_begin_drag(&drag.key, false);
                }
            })
            .on_payload_drag_end(|s: &mut State, outcome, _| {
                if outcome != rune::PayloadDragOutcome::Dropped {
                    s.sidebar_cancel_drag();
                }
            })
            .accepts_payload(|_: &State, payload: &DragPayload| payload.downcast_ref::<ChatDrag>().is_some())
            .on_payload_hover(move |s: &mut State, hover: &rune::PayloadHover, tx: &mut rune::Tx| {
                super::drag::unless_moved(s, tx, |s| s.sidebar_drag_over(&over_key, hover))
            })
            .on_payload_drop_as::<State, ChatDrag>(move |s: &mut State, _: &ChatDrag, point, _| s.sidebar_drop_on(&drop_key, &point));
    }
    if doneable {
        button = button.child(hover_actions(look, r));
    }
    if let Some(mark) = drop_mark(s, look, &r.key) {
        button = button.child(mark);
    }
    let dragging = s.sidebar.drag.as_ref().is_some_and(|drag| drag.key == r.key);
    let dim = dragging || (r.offline && r.remote);
    let closed = dragging && s.sidebar.gap.is_some();
    let mut wrap = col().w_full().pl(depth as f32 * SUBCHAT_INDENT).pb(EDGE_ROW_PAD).opacity(if dim { 0.5 } else { 1.0 }).child(button);
    for level in 0..depth.min(2) {
        wrap = wrap.child(el().pin(Some(SUBCHAT_GUIDE + level as f32 * SUBCHAT_INDENT), Some(0.0), None, Some(0.0)).w(1.0).fill(t.line));
    }
    if closed {
        wrap = wrap.h(0.0).clip_rounded(0.0);
    }
    wrap
}
