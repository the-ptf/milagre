//! A Chat row (`ChatRow.tsx`) in its two styles: Title first (the title on top, then the Project, computer and the
//! facts Filters › Show picks) and Classic (the Project tile at the left of both lines). Its mark at the right: the
//! turning spinner while a turn runs, an attention glyph while it waits or asks, the unread dot, or its age.
//!
//! The row opens its Chat on a press, its menu on a secondary press, drags as a [`ChatDrag`] and takes drops.

use rune::{Color, DragPayload, El, col, el, row, text};
use rune_kit::TextInput;

use super::ROW_INSET;
use super::drag::ChatDrag;
use super::list::{Family, PrBadge, Row};
use super::state::RowStyle;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::lists::chat_row::ChatRowShow;
use crate::logic::lists::order::{DropIntent, DropZone, format_line_count};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::logic::prs::blockers::{PrIcon, PrTone};
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_14, weight};
use crate::theme::{Look, Theme};
use crate::ui::{dot, project_tile, spinner_turning, tone_color};

/// A Title first row: two lines, 8 points from the top.
pub const ROW_HEIGHT: f32 = 54.0;
/// A Classic row: the 20 point tile beside both lines.
pub const CLASSIC_HEIGHT: f32 = 50.0;
pub const ROW_PAD_X: f32 = 14.0;
pub const ROW_PAD_TOP: f32 = 8.0;
pub const CLASSIC_TILE: f32 = 20.0;
/// How far each Subchat level indents.
pub const SUBCHAT_INDENT: f32 = 14.0;
/// The rename field's key, which takes focus when renaming starts.
pub const RENAME_FIELD: &str = "sidebar/rename";

/// A row's height: its two lines grow with the sidebar text size.
pub fn row_height(look: Look, style: RowStyle) -> f32 {
    let base = match style {
        RowStyle::TitleFirst => ROW_HEIGHT,
        RowStyle::Classic => CLASSIC_HEIGHT,
    };
    base + 2.0 * look.ap.sidebar_delta
}

fn mark_icon(t: &Theme, mark: ChatMark) -> El {
    let p = chat_mark_presentation(mark);
    let color = tone_color(t, p.tone);
    let glyph = |icon| icons::glyph(icon, IconSize::S16, color);
    match p.icon {
        MarkIcon::Bubble => glyph(&icons::BUBBLE_CHAT_QUESTION),
        MarkIcon::ShieldAlert => glyph(&icons::SHIELD_QUESTION_MARK),
        MarkIcon::Link => glyph(&icons::LINK_04),
        MarkIcon::Alert => glyph(&icons::ALERT_CIRCLE),
        MarkIcon::Spinner => spinner_turning(t, 13.0),
        MarkIcon::Ring => glyph(&icons::DASHED_LINE_CIRCLE),
        MarkIcon::Dot => dot(color, 8.0),
    }
    .key("mark")
    .role("img")
    .label(p.label)
}

fn trailing(look: Look, r: &Row) -> El {
    let t = look.t;
    let mut out = row().gap(6.0).items_center();
    if r.pinned {
        out = out.child(icons::glyph(&icons::PIN, IconSize::S12, t.ink4).label("Pinned"));
    }
    if r.mark == ChatMark::Idle && r.failed {
        out = out.child(dot(t.red, 6.0).label("Last turn failed"));
    }
    if r.mark == ChatMark::Idle {
        out.child(text(r.age.clone()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(t.ink4))
    } else {
        out.child(mark_icon(t, r.mark))
    }
}

fn pr_glyph(icon: PrIcon) -> &'static rune::Icon {
    match icon {
        PrIcon::Merged => &icons::GIT_MERGE,
        PrIcon::Closed => &icons::GIT_PULL_REQUEST_CLOSED,
        PrIcon::Draft => &icons::GIT_PULL_REQUEST_DRAFT,
        PrIcon::Ready => &icons::TICK_02,
        PrIcon::Checking => &icons::CIRCLE,
        PrIcon::Open => &icons::GIT_PULL_REQUEST,
    }
}

fn pr_ink(t: &Theme, tone: PrTone) -> Color {
    match tone {
        PrTone::Ink3 => t.ink3,
        PrTone::Green => t.green,
        PrTone::Orange => t.orange,
        PrTone::Red => t.red,
        PrTone::Purple => t.purple,
    }
}

fn pr_badge(look: Look, pr: &PrBadge) -> El {
    let ink = pr_ink(look.t, pr.tone);
    let mut badge = row().gap(2.0).items_center().label(pr.description.clone()).child(icons::glyph(pr_glyph(pr.icon), IconSize::S12, ink));
    if let Some(number) = pr.number {
        badge = badge.child(text(format!("#{number}")).font(look.sidebar(weight(TEXT_12, REGULAR))).color(ink));
    }
    badge
}

fn facts(look: Look, r: &Row, show: ChatRowShow, with_project: bool) -> El {
    let t = look.t;
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    let mut line = row().gap(6.0).items_center().min_w(0.0);
    if with_project {
        let tile = if r.chats_home {
            icons::glyph(&icons::BUBBLE_CHAT, IconSize::S14, t.ink3)
        } else {
            project_tile(look, &r.initial, r.tile, 14.0)
        };
        let project = if r.hidden { format!("{} · hidden", r.project) } else { r.project.clone() };
        line = line.child(tile).child(text(project).font(small).color(t.ink3).truncate().shrink());
    }
    if show.computer || r.offline {
        let label = if r.offline { format!("{}, offline", r.computer) } else { r.computer.clone() };
        let ink = if r.offline { t.orange } else { t.ink4 };
        line = line
            .child(icons::glyph(&icons::LAPTOP, IconSize::S12, ink).ml(if with_project { 4.0 } else { 0.0 }))
            .child(text(label).font(small).color(ink).truncate().shrink());
    }
    if show.branch
        && let Some(branch) = &r.branch
    {
        line = line
            .child(icons::glyph(&icons::GIT_BRANCH, IconSize::S12, t.ink4))
            .child(text(branch.clone()).font(small).color(t.ink4).truncate().shrink());
    }
    if show.pull_requests {
        line = line.children(r.prs.iter().take(2).map(|pr| pr_badge(look, pr)));
    }
    if show.linear_issue
        && let Some(issue) = &r.linear
    {
        line = line.child(text(issue.clone()).font(small).color(t.ink4));
    }
    if show.diff
        && let Some((added, removed)) = r.diff
        && added + removed > 0
    {
        line = line
            .child(text(format!("+{}", format_line_count(added as f64))).font(small).color(t.green))
            .child(text(format!("−{}", format_line_count(removed as f64))).font(small).color(t.red));
    }
    if show.last_activity && r.mark != ChatMark::Idle {
        line = line.child(text(r.age.clone()).font(small).color(t.ink4));
    }
    line
}

fn title_line(look: Look, s: &State, r: &Row, family: Option<Family>) -> El {
    let t = look.t;
    let ink = if r.offline || r.hidden { t.ink3 } else { t.ink };
    let title = match &s.sidebar.renaming {
        Some((key, edit)) if *key == r.key => el().key(RENAME_FIELD).grow(1.0).shrink().child(
            TextInput::new(edit)
                .label("Chat name")
                .plain()
                .width(None)
                .height(20.0)
                .text_style(look.sidebar(TEXT_14))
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
        ),
        _ => text(r.title.clone()).key("title").font(look.sidebar(TEXT_14)).color(ink).truncate().shrink().grow(1.0),
    };
    let mut line = row().items_center().gap(6.0);
    if let Some(family) = family {
        let parent = r.key.clone();
        let glyph = if family.open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 };
        line = line.child(
            row()
                .key(format!("sidebar/family/{}", r.key))
                .role("button")
                .label(if family.open { "Hide Subchats" } else { "Show Subchats" })
                .expanded(family.open)
                .gap(2.0)
                .px(2.0)
                .items_center()
                .radius(4.0)
                .hover(t.hover2)
                .on_press(move |s: &mut State| s.sidebar_toggle_family(&parent))
                .child(icons::glyph(glyph, IconSize::S12, t.ink3))
                .child(text(family.count.to_string()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(t.ink3)),
        );
    }
    line.child(title).child(trailing(look, r))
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

/// One Chat row.
pub fn chat_row(s: &State, look: Look, r: &Row, depth: usize, family: Option<Family>) -> El {
    let t = look.t;
    let selected = s.open.as_deref() == Some(r.key.as_str());
    let style = s.sidebar.style;
    let indent = depth as f32 * SUBCHAT_INDENT;
    let key = r.key.clone();
    let (menu_key, drag_key, over_key, drop_key, key_key) = (key.clone(), key.clone(), key.clone(), key.clone(), key.clone());
    let base = match style {
        RowStyle::TitleFirst => col()
            .pl(ROW_PAD_X + indent)
            .pr(ROW_PAD_X)
            .pt(ROW_PAD_TOP)
            .gap(2.0)
            .child(title_line(look, s, r, family))
            .child(facts(look, r, s.sidebar.show, true)),
        RowStyle::Classic => {
            let tile = if r.chats_home {
                el().size(CLASSIC_TILE, CLASSIC_TILE).center().child(icons::glyph(&icons::BUBBLE_CHAT, IconSize::S16, t.ink3))
            } else {
                project_tile(look, &r.initial, r.tile, CLASSIC_TILE)
            };
            row().pl(10.0 + indent).pr(ROW_PAD_X).gap(10.0).items_center().child(tile).child(
                col().grow(1.0).shrink().min_w(0.0).gap(2.0).child(title_line(look, s, r, family)).child(facts(
                    look,
                    r,
                    s.sidebar.show,
                    false,
                )),
            )
        }
    };
    let dragging = s.sidebar.drag.as_ref().is_some_and(|drag| drag.key == r.key);
    let mut out = base
        .key(r.key.clone())
        .h(row_height(look, style))
        .mx(ROW_INSET)
        .radius(RADIUS_CONTROL)
        .fill(if selected { t.hover2 } else { Color::TRANSPARENT })
        .hover(t.hover)
        .opacity(if dragging {
            0.5
        } else if r.hidden {
            0.7
        } else {
            1.0
        })
        .role("button")
        .label(r.title.clone())
        .description(format!("{} · {}", r.project, chat_mark_presentation(r.mark).label))
        .checked(selected)
        .focusable(true)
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
    if let Some(mark) = drop_mark(s, look, &r.key) {
        out = out.child(mark);
    }
    out
}
