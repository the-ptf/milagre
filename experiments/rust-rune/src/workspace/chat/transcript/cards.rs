//! The transcript's cards and dividers: handoffs, compactions, reloads and the other dividers, a PR action, the
//! Linear issue a Chat started from, a Delegation's report, the user's answers, attachments, images, artifacts and
//! the usage-limit card. Sources: `TranscriptDivider`, `PrActionCard`, `LinearIssueCard`, `DelegationReport`,
//! `AnswerCard`, `AttachmentStrip`, `ArtifactCard`, `UsageLimitCard` in `apps/desktop/app/src/chat/`.

use rune::{El, col, el, row, text};

use super::build::{Card, DividerKind};
use crate::app::{PanelTab, State};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::chip::{PillTone, status_pill};

fn divider_icon(kind: DividerKind) -> &'static rune::Icon {
    match kind {
        DividerKind::Handoff => &icons::ARROW_DATA_TRANSFER_HORIZONTAL,
        DividerKind::Compaction => &icons::ARROW_SHRINK_02,
        DividerKind::Reload => &icons::REFRESH,
        DividerKind::AccountSwitch => &icons::USER_SWITCH,
        DividerKind::LimitReset => &icons::CLOCK_01,
        DividerKind::Routine => &icons::TIME_SCHEDULE,
        DividerKind::Linked => &icons::LINK_04,
        DividerKind::Restore => &icons::UNDO_02,
        DividerKind::Babysit => &icons::STOP_CIRCLE,
    }
}

fn divider(look: Look, key: &str, kind: DividerKind, label: &str) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .w_full()
        .gap(10.0)
        .items_center()
        .role("separator")
        .label(label.to_owned())
        .child(el().grow(1.0).h(1.0).fill(t.line))
        .child(icons::glyph(divider_icon(kind), IconSize::S12, t.ink4))
        .child(text(label.to_owned()).font(look.ui(TEXT_12)).color(t.ink3).nowrap())
        .child(el().grow(1.0).h(1.0).fill(t.line))
}

fn boxed(look: Look, key: &str) -> El {
    let t = look.t;
    col().key(key.to_owned()).w_full().gap(6.0).padding(12.0).radius(RADIUS_CARD).fill(t.surface).border(1.0, t.line)
}

fn line(look: Look, icon: &'static rune::Icon, title: String, trailing: Option<El>) -> El {
    let t = look.t;
    row()
        .w_full()
        .gap(8.0)
        .items_center()
        .child(icons::glyph(icon, IconSize::S14, t.ink3))
        .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink())
        .child(el().grow(1.0))
        .children(trailing)
}

fn muted(look: Look, body: &str) -> El {
    text(body.to_owned()).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink2).wrap().selectable(true)
}

/// A card row's element.
pub fn card(s: &State, look: Look, key: &str, card: &Card) -> El {
    let t = look.t;
    match card {
        Card::Divider { kind, text } => divider(look, key, *kind, text),
        Card::PrAction { label, number, url } => row().key(key.to_owned()).w_full().justify_end().child(
            row()
                .gap(6.0)
                .items_center()
                .px(10.0)
                .h(28.0)
                .radius(RADIUS_CHIP)
                .fill(t.field)
                .role("link")
                .label(format!("{label} on pull request #{number}"))
                .help(url.clone())
                .child(icons::glyph(&icons::GIT_PULL_REQUEST, IconSize::S14, t.ink2))
                .child(text(label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(format!("#{number}")).font(look.ui(TEXT_13)).color(t.ink3)),
        ),
        Card::Linear { key: issue, title, state, note, url } => boxed(look, key)
            .child(line(
                look,
                &icons::TARGET_02,
                format!("{issue} {title}"),
                Some(status_pill(look, &format!("{key}/state"), PillTone::Orange, None, state)),
            ))
            .children(note.as_ref().map(|n| text(n.clone()).font(look.ui(TEXT_12)).color(t.ink4)))
            .help(url.clone()),
        Card::Report { from, status, body } => {
            let tone = match status.as_str() {
                "failed" => PillTone::Red,
                "completed" => PillTone::Green,
                _ => PillTone::Ink,
            };
            boxed(look, key)
                .child(line(
                    look,
                    &icons::CORNER_DOWN_RIGHT,
                    format!("Report from {from}"),
                    Some(status_pill(look, &format!("{key}/status"), tone, None, status)),
                ))
                .children((!body.trim().is_empty()).then(|| muted(look, body)))
        }
        Card::Answered(answers) => boxed(look, key).child(line(look, &icons::BUBBLE_CHAT_QUESTION, "Answered".into(), None)).children(
            answers.iter().map(|answer| {
                col()
                    .gap(2.0)
                    .child(text(answer.question.to_string()).font(look.ui(TEXT_12)).color(t.ink3).wrap())
                    .child(text(answer.answers.join(", ")).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).selectable(true))
            }),
        ),
        Card::Attachments { images, files } => row()
            .key(key.to_owned())
            .w_full()
            .justify_end()
            .gap(8.0)
            .flex_wrap()
            .children(images.iter().map(|name| super::images::thumbnail(look, &format!("{key}/{name}"), name, 72.0)))
            .children(files.iter().map(|name| {
                row()
                    .gap(6.0)
                    .items_center()
                    .px(10.0)
                    .h(28.0)
                    .radius(RADIUS_CHIP)
                    .border(1.0, t.line)
                    .child(icons::glyph(&icons::FILE_01, IconSize::S14, t.ink3))
                    .child(text(name.clone()).font(look.ui(TEXT_13)).color(t.ink2))
            })),
        Card::Viewed(names) => col()
            .key(key.to_owned())
            .w_full()
            .gap(6.0)
            .child(
                text(format!("Viewed {} image{}", names.len(), if names.len() == 1 { "" } else { "s" }))
                    .font(look.ui(TEXT_12))
                    .color(t.ink4),
            )
            .child(row().gap(6.0).children(names.iter().map(|name| super::images::thumbnail(look, &format!("{key}/{name}"), name, 56.0)))),
        Card::Generated(name) => super::images::generated(look, key, name),
        Card::Artifact { id, title, format, version, group } => {
            let tab = if format == "html" { PanelTab::Artifact } else { PanelTab::Designs };
            let what = if format == "html" { "Page" } else { "Design" };
            let sub = match group {
                Some(group) => format!("{what} · {group} · v{version}"),
                None => format!("{what} · v{version}"),
            };
            boxed(look, key)
                .child(line(look, if format == "html" { &icons::BOOK_OPEN_01 } else { &icons::PAINT_BOARD }, title.clone(), None))
                .child(text(sub).font(look.ui(TEXT_12)).color(t.ink4))
                .child(
                    row().child(
                        Button::new(format!("{key}/open"), "Open")
                            .variant(Variant::Secondary)
                            .size(Size::Xs)
                            .on_press(move |s: &mut State, _| {
                                s.panel_open = true;
                                s.panel_tab = tab;
                            })
                            .build(look),
                    ),
                )
                .label(format!("{what} {title} ({id})"))
        }
        Card::Limit { provider } => {
            let _ = s;
            boxed(look, key)
                .child(line(look, &icons::HOURGLASS, format!("{} hit its usage limit", provider.name()), None))
                .child(muted(look, "The reply stopped here. It continues on another account or once the limit resets."))
        }
    }
}
