//! The transcript's dividers and cards. A divider is a 12 px `ink-3` line between hairlines. A card is the common
//! frame (448 wide, radius 10, `line` border on `surface`, text 13): a PR action, the issue a Chat started from, the
//! user's answers, a Delegation's report, an artifact, the usage limit; images draw as tiles, a strip or one large
//! image. Sources: `primitives/TranscriptDivider.tsx`, `agents/PullRequestActionCard.tsx`, `agents/IssueCard.tsx`,
//! `agents/AnswerCard.tsx`, `agents/ArtifactCard.tsx`, `UsageLimitCard.tsx` and `Attachments.tsx` in
//! `apps/desktop/app/src/components/`.

use rune::{El, TextStyle, col, el, row, text};

use super::build::{Card, DividerKind, DividerPart};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::chip::{PillTone, status_pill};
use crate::workspace::dock::PanelKind;

/// `max-w-md`.
pub const CARD_MAX: f32 = 448.0;
const ARTIFACT_MAX: f32 = 576.0;
const ARTIFACT_PREVIEW: f32 = 224.0;
const TILE: f32 = 80.0;
const TILE_NAME_MAX: f32 = 112.0;

fn divider_icon(kind: DividerKind) -> &'static rune::Icon {
    match kind {
        DividerKind::Handoff => &icons::ARROW_DATA_TRANSFER_HORIZONTAL,
        DividerKind::Compaction => &icons::ARROW_SHRINK_01,
        DividerKind::Reload => &icons::REFRESH_01,
        DividerKind::AccountSwitch => &icons::USER_SWITCH,
        DividerKind::LimitReset | DividerKind::Edit => &icons::PENCIL_EDIT_02,
        DividerKind::Routine | DividerKind::Babysit => &icons::PULSE_01,
        DividerKind::Linked => &icons::LINK_04,
        DividerKind::Restore => &icons::UNDO_02,
        DividerKind::Fork => &icons::GIT_FORK,
        DividerKind::Document => &icons::FILE_01,
    }
}

fn part(look: Look, piece: &DividerPart) -> El {
    let t = look.t;
    let base = look.ui(weight(TEXT_12, REGULAR));
    let mono = TextStyle { size: 11.0, line_height: 16.0, ..look.ap.code() };
    match piece {
        DividerPart::Plain(words) => text(words.clone()).font(base).color(t.ink3).nowrap().truncate().shrink(),
        DividerPart::Strong(words) => text(words.clone()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap().truncate().shrink(),
        DividerPart::Mono(words) => text(words.clone()).font(mono).color(t.ink3).nowrap(),
        DividerPart::Warn(words) => text(words.clone()).font(base).color(t.orange_ink).nowrap(),
        DividerPart::Logo(provider) => crate::workspace::chat::composer::catalog::logo(provider.id(), 12.0, t.ink3),
        DividerPart::Spinner => crate::ui::spinner(t, 12.0),
    }
}

/// `TranscriptDivider`: hairlines either side of the icon and the line.
fn divider(look: Look, key: &str, kind: DividerKind, label: &str, parts: &[DividerPart]) -> El {
    let t = look.t;
    let lead = (!parts.contains(&DividerPart::Spinner) && kind != DividerKind::Handoff && kind != DividerKind::LimitReset)
        .then(|| icons::glyph(divider_icon(kind), IconSize::S12, t.ink3));
    row()
        .key(key.to_owned())
        .w_full()
        .py(6.0)
        .gap(12.0)
        .items_center()
        .role("group")
        .label(label.to_owned())
        .child(el().grow(1.0).h(1.0).fill(t.line))
        .child(
            row()
                .min_w(0.0)
                .shrink()
                .gap(6.0)
                .items_center()
                .children(lead)
                .children(parts.iter().take_while(|p| **p == DividerPart::Spinner).map(|p| part(look, p)))
                .children(
                    (kind == DividerKind::Handoff)
                        .then(|| icons::glyph(&icons::ARROW_DATA_TRANSFER_HORIZONTAL, IconSize::S12, t.ink3))
                        .filter(|_| !parts.contains(&DividerPart::Spinner)),
                )
                .children(parts.iter().filter(|p| **p != DividerPart::Spinner).map(|p| part(look, p))),
        )
        .child(el().grow(1.0).h(1.0).fill(t.line))
}

/// The common card frame.
fn frame(look: Look, key: &str) -> El {
    let t = look.t;
    col().key(key.to_owned()).w_full().max_w(CARD_MAX).radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD)
}

/// A user's card: at the column's right edge past a 48 px gutter.
fn right(key: &str, card: El) -> El {
    row().key(format!("{key}/row")).w_full().justify_end().pl(48.0).child(card)
}

fn open_url(url: String) -> impl Fn(&mut State, &mut rune::Tx) + 'static {
    move |_s: &mut State, tx: &mut rune::Tx| {
        let _ = tx.open_url(&url);
    }
}

fn body(look: Look) -> TextStyle {
    look.ui(weight(TEXT_13, REGULAR))
}

fn pr_action(look: Look, key: &str, label: &str, number: u32, url: &str) -> El {
    let t = look.t;
    let tone = if label == "Update branch" { t.orange_ink } else { t.red_ink };
    right(
        key,
        frame(look, key).child(
            row()
                .w_full()
                .gap(8.0)
                .px(12.0)
                .py(8.0)
                .items_center()
                .child(icons::glyph(&icons::GIT_PULL_REQUEST, IconSize::S16, tone))
                .child(text(label.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().grow(1.0).min_w(0.0))
                .child(
                    text(format!("Pull request #{number}"))
                        .key(format!("{key}/link"))
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink3)
                        .nowrap()
                        .role("link")
                        .label(format!("Pull request #{number}"))
                        .help(url.to_owned())
                        .on_press_tx(open_url(url.to_owned())),
                ),
        ),
    )
}

/// The dot of a Linear state by its usual name; the host doesn't send the state's own colour.
fn state_color(look: Look, state: &str) -> rune::Color {
    let t = look.t;
    match state.to_ascii_lowercase().as_str() {
        "in progress" | "started" => t.orange,
        "in review" => t.green,
        "done" | "completed" => t.purple,
        _ => t.ink4,
    }
}

fn issue(look: Look, key: &str, issue_key: &str, title: &str, state: &str, note: Option<&str>, url: &str) -> El {
    let t = look.t;
    let link = col()
        .key(format!("{key}/link"))
        .w_full()
        .gap(4.0)
        .px(12.0)
        .py(8.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .hover_border(t.line_strong)
        .role("link")
        .label(format!("Open {issue_key}: {title}"))
        .on_press_tx(open_url(url.to_owned()))
        .child(
            row()
                .gap(6.0)
                .items_center()
                .child(icons::glyph(&icons::TARGET_02, IconSize::S12, t.ink3))
                .child(text(issue_key.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).truncate().shrink())
                .child(el().size(6.0, 6.0).radius(3.0).fill(state_color(look, state)))
                .child(text(state.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap()),
        )
        .child(text(title.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap().max_lines(2));
    right(
        key,
        col().key(key.to_owned()).w_full().max_w(CARD_MAX).gap(8.0).child(link).children(note.map(|note| {
            row().w_full().justify_end().child(
                el().px(12.0)
                    .py(6.0)
                    .radius(RADIUS_CARD)
                    .fill(t.field)
                    .child(text(note.to_owned()).font(look.ap.chat()).color(t.ink).wrap()),
            )
        })),
    )
}

fn answered(look: Look, key: &str, answers: &[crate::data::AnsweredQuestion]) -> El {
    let t = look.t;
    let title = if answers.len() == 1 { "Answered the question".to_owned() } else { format!("Answered {} questions", answers.len()) };
    right(
        key,
        frame(look, key)
            .child(
                row()
                    .w_full()
                    .gap(8.0)
                    .px(12.0)
                    .py(8.0)
                    .items_center()
                    .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                    .child(icons::glyph(&icons::BUBBLE_CHAT_QUESTION, IconSize::S14, t.ink2))
                    .child(text(title).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2)),
            )
            .children(answers.iter().enumerate().map(|(i, answer)| {
                col()
                    .w_full()
                    .px(12.0)
                    .py(8.0)
                    .border_sides([if i == 0 { 0.0 } else { 1.0 }, 0.0, 0.0, 0.0], t.line)
                    .child(text(answer.question.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap())
                    .child(crate::markdown::prompt::prompt_text(
                        look,
                        &format!("{key}/answer/{i}"),
                        &answer.answers.join(", "),
                        look.ui(weight(TEXT_13, MEDIUM)),
                    ))
            })),
    )
}

/// One attachment tile: the image at 80 (or a file's extension) on `inset`, its name under it.
fn tile(look: Look, key: &str, name: &str, image: bool) -> El {
    let t = look.t;
    let square: El = if image {
        super::images::thumbnail(look, &format!("{key}/{name}"), name, TILE)
            .radius(RADIUS_INLINE)
            .border(0.0, t.line)
            .clip_rounded(RADIUS_INLINE)
    } else {
        let ext = name.rsplit_once('.').map(|(_, ext)| ext.to_uppercase()).unwrap_or_default();
        col()
            .size(TILE, TILE)
            .radius(RADIUS_INLINE)
            .fill(t.surface)
            .center()
            .gap(4.0)
            .child(icons::glyph(&icons::FILE_01, IconSize::S18, t.ink3))
            .child(text(ext).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2))
    };
    col().gap(4.0).padding(4.0).items_center().radius(RADIUS_CONTROL).border(1.0, t.line).fill(t.inset).child(square).child(
        text(name.to_owned()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2).truncate().max_w(if image {
            TILE_NAME_MAX
        } else {
            TILE
        }),
    )
}

/// `Attachments`: the images and files a user sent, as tiles.
pub fn attachments(look: Look, key: &str, images: &[String], files: &[String]) -> El {
    row()
        .key(key.to_owned())
        .gap(8.0)
        .flex_wrap()
        .children(images.iter().map(|name| tile(look, key, name, true)))
        .children(files.iter().map(|name| tile(look, key, name, false)))
}

fn artifact(look: Look, key: &str, id: &str, title: &str, format: &str, version: u64) -> El {
    let t = look.t;
    let html = format == "html";
    let sub = if html { "Artifact".to_owned() } else { format!("Design · Version {version}") };
    let design = (!html).then(|| id.to_owned());
    col()
        .key(key.to_owned())
        .w_full()
        .max_w(ARTIFACT_MAX)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .label(format!("{title} ({id})"))
        .child(
            el().w_full()
                .h(ARTIFACT_PREVIEW)
                .fill(t.page)
                .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
                .center()
                .child(text(if html { "Loading page…" } else { "Loading design…" }).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .px(12.0)
                .py(8.0)
                .items_center()
                .child(icons::glyph(if html { &icons::FILE_01 } else { &icons::PAINT_BOARD }, IconSize::S16, t.ink2))
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(text(title.to_owned()).font(body(look)).color(t.ink).truncate())
                        .child(text(sub).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate()),
                )
                .child(
                    Button::new(format!("{key}/open"), "Open")
                        .variant(Variant::Secondary)
                        .size(Size::Sm)
                        .on_press(move |s: &mut State, _| match &design {
                            Some(id) => s.designs_focus(id),
                            None => s.open_dock(PanelKind::Artifacts),
                        })
                        .build(look),
                ),
        )
}

fn report(look: Look, key: &str, from: &str, status: &str, body_text: &str) -> El {
    let t = look.t;
    let tone = match status {
        "failed" => PillTone::Red,
        "completed" => PillTone::Green,
        _ => PillTone::Ink,
    };
    frame(look, key)
        .gap(6.0)
        .padding(12.0)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .items_center()
                .child(icons::glyph(&icons::CORNER_DOWN_RIGHT, IconSize::S14, t.ink3))
                .child(text(format!("Report from {from}")).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink())
                .child(el().grow(1.0))
                .child(status_pill(look, &format!("{key}/status"), tone, None, status)),
        )
        .children((!body_text.trim().is_empty()).then(|| text(body_text.to_owned()).font(body(look)).color(t.ink2).wrap().selectable(true)))
}

fn limit(look: Look, key: &str, provider: crate::data::Provider, resets_at: Option<&str>, notice: &str) -> El {
    let t = look.t;
    let usage = crate::logic::usage::limit::UsageLimit { provider, account_id: None, resets_at: resets_at.map(str::to_owned) };
    let headline =
        crate::logic::usage::limit::limit_headline(&usage, crate::settings::usage::now(), &crate::logic::usage::time::SystemZone, notice);
    frame(look, key).gap(8.0).px(12.0).py(8.0).child(
        row().w_full().gap(8.0).items_start().child(icons::glyph(&icons::CLOCK_01, IconSize::S16, t.orange_ink)).child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(headline.title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap())
                .child(text(headline.detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        ),
    )
}

/// A card row's element.
pub fn card(look: Look, key: &str, card: &Card) -> El {
    let t = look.t;
    match card {
        Card::Divider { kind, text: label, parts } => divider(look, key, *kind, label, parts),
        Card::PrAction { label, number, url } => pr_action(look, key, label, *number, url),
        Card::Linear { key: issue_key, title, state, note, url } => issue(look, key, issue_key, title, state, note.as_deref(), url),
        Card::Report { from, status, body } => report(look, key, from, status, body),
        Card::Answered(answers) => answered(look, key, answers),
        Card::Attachments { images, files } => right(key, attachments(look, key, images, files)),
        Card::Viewed(names) => row()
            .key(key.to_owned())
            .w_full()
            .pb(8.0)
            .gap(8.0)
            .scroll_x()
            .children(names.iter().map(|name| super::images::thumbnail(look, &format!("{key}/{name}"), name, TILE).fill(t.field))),
        Card::Generated(name) => super::images::generated(look, key, name),
        Card::Artifact { id, title, format, version, .. } => artifact(look, key, id, title, format, *version),
        Card::Limit { provider, resets_at, notice } => limit(look, key, *provider, resets_at.as_deref(), notice),
        Card::Thought(thought) => text(thought.clone()).key(key.to_owned()).font(look.ap.chat()).color(t.ink2).wrap().selectable(true),
        Card::Stopped => text("Turn stopped").key(key.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(8.0),
    }
}
