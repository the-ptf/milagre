//! A Chat row (`ChatRow.tsx`, `InboxLines.tsx`) in its two styles. Classic: the Project icon at the left, the title
//! with its time slot, then Project · Linear · PR · diff · computer. Title first: the title with its time slot, then
//! the Project, the family badge, Linear, diff and computer, with the PR chip at the right. The time slot holds the
//! turning spinner, an attention mark, the age when Show › Last activity is on, the unread dot or the failed mark;
//! hovering a row that can go Done swaps it for the Done button.
//!
//! The row opens its Chat on a press, its menu on a secondary press, drags as a [`ChatDrag`] and takes drops.

use rune::{Color, DragPayload, El, Icon, TextStyle, col, el, row, text};
use rune_kit::TextInput;

use super::ROW_INSET;
use super::drag::ChatDrag;
use super::list::{Family, PrBadge, Row};
use super::state::RowStyle;
use crate::app::State;
use crate::icons;
use crate::logic::lists::chat_row::ChatRowShow;
use crate::logic::lists::order::{DropIntent, DropZone, format_line_count};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::logic::prs::blockers::{PrIcon, PrTone};
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_12, TEXT_13, TEXT_14, resize, weight};
use crate::theme::{Look, Theme};
use crate::ui::{dot, spinner_turning};

/// A Title first row (`h-[54px]`).
pub const ROW_HEIGHT: f32 = 54.0;
/// A Classic row (`h-[50px]`).
pub const CLASSIC_HEIGHT: f32 = 50.0;
/// Title first's side padding (`px-3`) and top (`pt-2`).
pub const ROW_PAD_X: f32 = 12.0;
pub const ROW_PAD_TOP: f32 = 8.0;
/// Classic's padding (`px-2 py-[7px]`) and the gap after its icon (`gap-2`).
pub const CLASSIC_PAD_X: f32 = 8.0;
pub const CLASSIC_PAD_Y: f32 = 7.0;
pub const CLASSIC_GAP: f32 = 8.0;
/// The Project icon: 20 points beside a Classic row, 14 on a Title first second line.
pub const CLASSIC_ICON: f32 = 20.0;
pub const SMALL_ICON: f32 = 14.0;
/// The title line: `h-5` Title first, `h-[18px]` Classic.
pub const TITLE_LINE: f32 = 20.0;
pub const CLASSIC_TITLE_LINE: f32 = 18.0;
/// The second line (`h-4`), 2 points under the title.
pub const FACT_LINE: f32 = 16.0;
pub const LINE_GAP: f32 = 2.0;
/// The space under a Title first row (`pb-px`).
pub const EDGE_ROW_PAD: f32 = 1.0;
/// How far each Subchat level indents (`pl-4`, `pl-8`), and where its guide lines sit (`left-[19px]`, `left-[35px]`).
pub const SUBCHAT_INDENT: f32 = 16.0;
pub const SUBCHAT_GUIDE: f32 = 19.0;
/// The family badge over a Classic row's icon (`top-[18px] left-[26px]`).
pub const CLASSIC_BADGE: (f32, f32) = (26.0, 18.0);
/// The Done button's corner inside the row (`right-4 top-2`, `top-[7px]` on Classic).
pub const DONE_INSET: f32 = 8.0;
/// The rename field's key, which takes focus when renaming starts.
pub const RENAME_FIELD: &str = "sidebar/rename";
/// The longest name the rename field keeps (`maxLength`).
pub const RENAME_MAX: usize = 120;

/// A row's height. It stays put as the sidebar text grows, as the desktop's fixed `h-[54px]` and `h-[50px]` do.
pub fn row_height(_look: Look, style: RowStyle) -> f32 {
    match style {
        RowStyle::TitleFirst => ROW_HEIGHT,
        RowStyle::Classic => CLASSIC_HEIGHT,
    }
}

/// A row's pitch in the list: its height and the space under it.
pub fn row_pitch(look: Look, style: RowStyle) -> f32 {
    row_height(look, style) + if style == RowStyle::TitleFirst { EDGE_ROW_PAD } else { 0.0 }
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

fn time_slot(look: Look, r: &Row, style: RowStyle, show: ChatRowShow) -> Option<El> {
    let t = look.t;
    let classic = style == RowStyle::Classic;
    let mark_size = if classic { 13.0 } else { 14.0 };
    let mark_stroke = if mark_size > 13.0 { 1.8 } else { 2.0 };
    let attention = |icon| slot(r.mark, hug(icon, mark_size, mark_stroke, mark_tone(t, r.mark)));
    let mark = match chat_mark_presentation(r.mark).icon {
        MarkIcon::Spinner => Some(slot(r.mark, spinner_turning(t, 12.0))),
        MarkIcon::Bubble => Some(attention(&icons::BUBBLE_CHAT_QUESTION)),
        MarkIcon::ShieldAlert => Some(attention(&icons::SHIELD_ALERT)),
        MarkIcon::Link => Some(attention(&icons::LINK_04)),
        _ => None,
    };
    let base = row().key("sidebar/time").gap(6.0).items_center().pl(if classic { 4.0 } else { 8.0 });
    if let Some(mark) = mark {
        return Some(base.child(mark));
    }
    let ago = show.last_activity.then(|| {
        let style = if classic { resize(TEXT_12, -0.5) } else { TEXT_12 };
        let (style, ink) = match (r.unread, classic) {
            (true, true) => (weight(style, SEMIBOLD), t.accent),
            (true, false) => (weight(style, MEDIUM), t.ink),
            (false, _) => (weight(style, REGULAR), t.ink3),
        };
        text(r.age.clone()).key("sidebar/ago").font(look.sidebar(style)).color(ink)
    });
    let unread = r.unread.then(|| {
        let mark = dot(t.accent, 8.0).key("mark").role("img").label("Unread");
        if classic { mark.mx(4.0) } else { mark }
    });
    let failed = (!r.unread && r.failed).then(|| {
        let mark = if classic { dot(t.red, 8.0).mx(4.0) } else { hug(&icons::ALERT_CIRCLE, 14.0, 1.8, t.red) };
        mark.key("mark").role("img").label("Failed")
    });
    if ago.is_none() && unread.is_none() && failed.is_none() {
        return None;
    }
    Some(base.children(ago).children(unread).children(failed))
}

fn title_style(look: Look, r: &Row, style: RowStyle) -> (TextStyle, Color) {
    let t = look.t;
    match style {
        RowStyle::Classic => (look.sidebar(weight(TEXT_13, if r.unread { SEMIBOLD } else { MEDIUM })), t.ink),
        RowStyle::TitleFirst => {
            let quiet = r.mark == ChatMark::Idle && !r.unread && !r.failed;
            (look.sidebar(TEXT_14), if quiet { t.ink2 } else { t.ink })
        }
    }
}

fn title_line(look: Look, r: &Row, style: RowStyle, show: ChatRowShow, doneable: bool) -> El {
    let t = look.t;
    let classic = style == RowStyle::Classic;
    let (font, ink) = title_style(look, r, style);
    let mut line =
        row().key("sidebar/title-line").h(if classic { CLASSIC_TITLE_LINE } else { TITLE_LINE }).min_w(0.0).gap(6.0).items_center();
    if r.pinned {
        let (ink, stroke) = if classic { (t.ink3, 2.0) } else { (t.ink4, 1.8) };
        line = line.child(hug(&icons::PIN, 12.0, stroke, ink).role("img").label("Pinned"));
    }
    line = line.child(text(r.title.clone()).key("title").font(font).color(ink).truncate().shrink().min_w(0.0).grow(1.0));
    if let Some(slot) = time_slot(look, r, style, show) {
        line = line.child(if doneable { slot.group_opacity(1.0, 0.0) } else { slot });
    }
    line
}

/// The family badge (`FamilyBadge`): the Subchat count, which folds and unfolds them.
fn family_badge(look: Look, r: &Row, family: Family, asking: bool) -> El {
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

/// The Project icon (`RowProjectIcon`): its initial on ink, or the Chats bubble.
fn project_icon(look: Look, r: &Row, small: bool) -> El {
    let t = look.t;
    if small && r.chats_home {
        return hug(&icons::BUBBLE_CHAT, SMALL_ICON, 1.8, t.ink4);
    }
    let size = if small { SMALL_ICON } else { CLASSIC_ICON };
    let inner = if r.chats_home {
        icons::glyph(&icons::BUBBLE_CHAT, icons::IconSize::S12, t.on_ink)
    } else {
        let letter = r.initial.trim().chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "P".into());
        text(letter).font(look.ui(weight(TEXT_10.lh(size), SEMIBOLD))).color(t.on_ink)
    };
    el().size(size, size).radius(if small { RADIUS_INLINE } else { RADIUS_CHIP }).fill(t.ink).center().child(inner)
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

/// The PR chip (`PullRequestChip`): Classic shows `#12` in ink-2, Title first the number (or `+N` for several) in
/// the PR's colour.
fn pr_chip(look: Look, prs: &[PrBadge], edge: bool) -> El {
    let t = look.t;
    let pr = &prs[0];
    let several = edge && prs.len() > 1;
    let ink = if edge { pr_label_ink(t, pr.tone) } else { t.ink2 };
    let number = pr.number.map(|n| n.to_string()).unwrap_or_default();
    let shown = if several {
        format!("+{}", prs.len())
    } else if edge {
        number
    } else {
        format!("#{number}")
    };
    let label = if several { format!("{} pull requests", prs.len()) } else { pr.description.clone() };
    row()
        .key("sidebar/pr")
        .gap(4.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .role("link")
        .label(label)
        .child(icons::glyph(pr_glyph(pr.icon), icons::IconSize::S12, pr_tone(t, pr.tone)))
        .child(text(shown).font(look.sidebar(weight(TEXT_12, REGULAR))).color(ink))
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

fn computer_icon(r: &Row) -> &'static Icon {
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

fn separator(look: Look, ink: Color, classic: bool) -> El {
    let dot = text("·").font(look.sidebar(weight(TEXT_12, REGULAR))).color(ink);
    if classic { dot.px(4.0) } else { dot }
}

/// The Title first second line (`InboxLine`).
fn edge_line(look: Look, r: &Row, facts: &Facts, family: Option<(Family, bool)>, active: bool) -> El {
    let t = look.t;
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    let mut left = row().grow(1.0).shrink().min_w(0.0).gap(6.0).items_center().child(
        row()
            .gap(6.0)
            .min_w(0.0)
            .shrink()
            .items_center()
            .child(project_icon(look, r, true))
            .child(text(r.project.clone()).key("sidebar/project").font(small).color(t.ink3).truncate().shrink()),
    );
    if let Some((family, asking)) = family {
        left = left.child(family_badge(look, r, family, asking));
    }
    if let Some(issue) = facts.linear {
        left = left.child(separator(look, t.ink4, false)).child(linear_chip(look, issue));
    }
    if let Some(diff) = facts.diff {
        left = left.child(separator(look, t.ink4, false)).child(diff_text(look, diff));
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
    let mut line = row().key("sidebar/fact-line").h(FACT_LINE).min_w(0.0).gap(8.0).items_center().child(left);
    if facts.show.pull_requests && !facts.prs.is_empty() {
        line = line.child(pr_chip(look, facts.prs, true));
    }
    line
}

/// The Classic second line (`ClassicInboxLine`).
fn classic_line(look: Look, r: &Row, facts: &Facts) -> El {
    let t = look.t;
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    let mut parts: Vec<El> = vec![text(r.project.clone()).key("sidebar/project").font(small).color(t.ink2).truncate().shrink().min_w(0.0)];
    if let Some(issue) = facts.linear {
        parts.push(linear_chip(look, issue));
    }
    if facts.show.pull_requests && !facts.prs.is_empty() {
        parts.push(pr_chip(look, &facts.prs[..1], false));
        if facts.prs.len() > 1 {
            let more = facts.prs.len() - 1;
            let plural = if more == 1 { "" } else { "s" };
            parts.push(text(format!("+{more}")).font(small).color(t.ink3).label(format!("{more} more pull request{plural}")));
        }
    }
    if let Some(diff) = facts.diff {
        parts.push(diff_text(look, diff));
    }
    if facts.computer {
        let (icon, ink) = if r.offline { (None, t.orange_ink) } else { (Some(t.ink3), t.ink2) };
        parts.push(computer(look, r, 2.0, icon, ink));
    }
    let mut line = row().key("sidebar/fact-line").h(FACT_LINE).min_w(0.0).items_center();
    for (at, part) in parts.into_iter().enumerate() {
        if at > 0 {
            line = line.child(separator(look, t.ink3, true));
        }
        line = line.child(part);
    }
    line
}

fn rename_field(s: &State, look: Look, style: RowStyle) -> El {
    let edit = match &s.sidebar.renaming {
        Some((_, edit)) => edit,
        None => &s.sidebar.scratch,
    };
    let (height, font) = match style {
        RowStyle::TitleFirst => (TITLE_LINE, TEXT_14),
        RowStyle::Classic => (CLASSIC_TITLE_LINE, TEXT_13),
    };
    el().key(RENAME_FIELD).grow(1.0).shrink().min_w(0.0).child(
        TextInput::new(edit)
            .label("Chat name")
            .plain()
            .width(None)
            .height(height)
            .text_style(look.sidebar(font))
            .on_edit(|s: &mut State| match &mut s.sidebar.renaming {
                Some((_, edit)) => edit,
                None => &mut s.sidebar.scratch,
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

fn done_button(look: Look, r: &Row, style: RowStyle) -> El {
    let t = look.t;
    let edge = style == RowStyle::TitleFirst;
    let key = r.key.clone();
    let (font, tick, stroke) =
        if edge { (weight(TEXT_12, MEDIUM), 14.0, 1.8) } else { (weight(resize(TEXT_12, -0.5), SEMIBOLD), 12.0, 2.5) };
    row()
        .key(format!("sidebar/done/{}", r.key))
        .pin(None, Some(if edge { DONE_INSET } else { CLASSIC_PAD_Y }), Some(DONE_INSET), None)
        .h(20.0)
        .px(4.0)
        .gap(4.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .group_opacity(0.0, 1.0)
        .press_color(t.ink)
        .role("button")
        .label(format!("Mark {} Done", r.title))
        .hover_alone()
        .on_press(move |s: &mut State| s.sidebar_done(&key))
        .child(hug(&icons::TICK_02, tick, stroke, t.ink2))
        .child(text("Done").font(look.sidebar(font)).color(t.ink2))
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

fn asking(s: &State, r: &Row) -> bool {
    s.sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| entry.row())
        .any(|child| child.parent.as_deref() == Some(r.key.as_str()) && matches!(child.mark, ChatMark::Question | ChatMark::Waiting))
}

fn body(s: &State, look: Look, r: &Row, style: RowStyle, family: Option<Family>, active: bool, doneable: bool) -> El {
    let renaming = s.sidebar.renaming.as_ref().is_some_and(|(key, _)| *key == r.key);
    let facts = facts_of(s, r);
    let family = family.map(|family| (family, asking(s, r)));
    match style {
        RowStyle::TitleFirst => {
            let mut out = col().px(ROW_PAD_X).pt(ROW_PAD_TOP).gap(LINE_GAP);
            if renaming {
                return out.child(rename_field(s, look, style));
            }
            out = out.child(title_line(look, r, style, facts.show, doneable)).child(edge_line(look, r, &facts, family, active));
            out
        }
        RowStyle::Classic => {
            let mut out = row().px(CLASSIC_PAD_X).py(CLASSIC_PAD_Y).gap(CLASSIC_GAP).items_start().child(project_icon(look, r, false));
            if renaming {
                return out.child(rename_field(s, look, style));
            }
            out = out.child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(LINE_GAP)
                    .child(title_line(look, r, style, facts.show, doneable))
                    .child(classic_line(look, r, &facts)),
            );
            if let Some((family, asking)) = family {
                out = out.child(
                    family_badge(look, r, family, asking)
                        .absolute(CLASSIC_BADGE.0 - ROW_INSET, CLASSIC_BADGE.1)
                        .border(2.0, look.t.surface),
                );
            }
            out
        }
    }
}

/// One Chat row: its wrapper (Subchat indent and guides) around the row itself, keyed by the Chat.
pub fn chat_row(s: &State, look: Look, r: &Row, depth: usize, family: Option<Family>) -> El {
    let t = look.t;
    let style = s.sidebar.style;
    let active = s.open.as_deref() == Some(r.key.as_str()) || s.sidebar_stand_in().as_deref() == Some(r.key.as_str());
    let renaming = s.sidebar.renaming.as_ref().is_some_and(|(key, _)| *key == r.key);
    let doneable = !r.done() && !renaming && s.sidebar.drag.is_none();
    let key = r.key.clone();
    let (menu_key, drag_key, over_key, drop_key, key_key) = (key.clone(), key.clone(), key.clone(), key.clone(), key.clone());
    let hover = if style == RowStyle::TitleFirst { t.hover } else { t.hover2 };
    let mut button = body(s, look, r, style, family, active, doneable)
        .key(r.key.clone())
        .h(row_height(look, style))
        .mx(ROW_INSET)
        .radius(RADIUS_CONTROL)
        .fill(if active || renaming { t.hover2 } else { Color::TRANSPARENT })
        .hover_group_pointer()
        .press_scale(0.98)
        .role("button")
        .label(r.title.clone())
        .description(format!("{} · {}", r.project, chat_mark_presentation(r.mark).label))
        .checked(active)
        .focusable(true);
    if !active && !renaming {
        button = button.hover(hover);
    }
    if !renaming {
        button = button
            .on_press(move |s: &mut State| s.open_chat(&key))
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
            .on_payload_hover(move |s: &mut State, hover: &rune::PayloadHover, _| s.sidebar_drag_over(&over_key, hover))
            .on_payload_drop_as::<State, ChatDrag>(move |s: &mut State, _: &ChatDrag, point, _| s.sidebar_drop_on(&drop_key, &point));
    }
    if doneable {
        button = button.child(done_button(look, r, style));
    }
    if let Some(mark) = drop_mark(s, look, &r.key) {
        button = button.child(mark);
    }
    let dragging = s.sidebar.drag.as_ref().is_some_and(|drag| drag.key == r.key);
    let dim = dragging || (r.offline && r.remote);
    let mut wrap = col()
        .w_full()
        .pl(depth as f32 * SUBCHAT_INDENT)
        .pb(if style == RowStyle::TitleFirst { EDGE_ROW_PAD } else { 0.0 })
        .opacity(if dim { 0.5 } else { 1.0 })
        .child(button);
    for level in 0..depth.min(2) {
        wrap = wrap.child(el().pin(Some(SUBCHAT_GUIDE + level as f32 * SUBCHAT_INDENT), Some(0.0), None, Some(0.0)).w(1.0).fill(t.line));
    }
    wrap
}
