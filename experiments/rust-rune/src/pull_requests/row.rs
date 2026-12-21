//! One PR (`PullRequestItem.tsx`): its state glyph, title and number, where it lives, then its checks (with the
//! hover card listing them, `ChecksHover.tsx`), Review for me or the review badge, its size and age.

use rune::{Color, Current, El, Icon, Tx, col, el, row, text};

use crate::app::State;
use crate::icons;
use crate::logic::prs::list::{
    Check, CheckState, ChecksState, PrRow, PrState, StateBadge, Tone, badge_shows, check_duration, checks_label, checks_summary,
    pull_request_badge, review_badge,
};
use crate::logic::usage::time::parse_iso_ms;
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13};
use crate::ui::motion::Press;
use crate::ui::overlay::popover::hover_card;
use crate::ui::overlay::{Layer, Spot};
use crate::workspace::panel::changes::kit::{counts, ic, spinner_ring, ui};
use crate::workspace::panel::pr::rules::age;

/// What a row shows besides its PR.
pub struct RowLook {
    pub selected: bool,
    pub narrow: bool,
    /// The computer it is on, when the list spans several: its name and whether it is away.
    pub computer: Option<(String, bool)>,
    /// Review for me, with Angelo's colour and whether it is reviewing.
    pub review: Option<(String, bool)>,
    /// The review agent's open findings on an open PR.
    pub findings: Option<super::findings::Counts>,
    pub now: i64,
}

/// `stateGlyph`.
pub fn glyph(look: Look, row: &PrRow) -> (&'static Icon, Color, &'static str) {
    let t = look.t;
    match (row.state, row.is_draft) {
        (PrState::Merged, _) => (&icons::GIT_MERGE, t.purple, "Merged"),
        (PrState::Closed, _) => (&icons::GIT_PULL_REQUEST_CLOSED, t.red, "Closed"),
        (_, true) => (&icons::GIT_PULL_REQUEST_DRAFT, t.ink4, "Draft"),
        _ => (&icons::GIT_PULL_REQUEST, t.green, "Open"),
    }
}

const STATE_MARK: f32 = 16.0;
const BADGE_SIZE: f32 = 13.0;
const BADGE_RING: f32 = 2.0;
const BADGE_OUT: f32 = 6.0;

/// A PR's state icon with the one status it most needs as a badge at its corner (`StateMark`).
fn state_mark(look: Look, pr: &PrRow) -> El {
    let t = look.t;
    let (icon, color, state) = glyph(look, pr);
    let badge = pull_request_badge(pr);
    let label = badge.map_or_else(|| state.to_owned(), |badge| format!("{state}, {}", badge.label().to_lowercase()));
    let mut mark = el().key(format!("pr-row/{}/state", pr.url)).size(STATE_MARK, STATE_MARK).child(ic(icon, STATE_MARK, color));
    if let Some(badge) = badge {
        let (glyph, fill, ink, size, stroke) = match badge {
            StateBadge::Conflict => (&icons::ALERT_02, t.red, t.on_red, 9.0, 2.4),
            StateBadge::Failed => (&icons::CANCEL_01, t.red, t.on_red, 9.0, 2.4),
            StateBadge::Changes => (&icons::PENCIL_EDIT_02, t.orange, t.on_orange, 9.0, 2.4),
            StateBadge::Running => (&icons::DASHED_LINE_CIRCLE, t.page, t.orange, BADGE_SIZE, 2.0),
            StateBadge::Ready => (&icons::TICK_02, t.green, t.on_green, 9.0, 2.4),
        };
        let outer = BADGE_SIZE + 2.0 * BADGE_RING;
        let at = STATE_MARK + BADGE_OUT - BADGE_SIZE - BADGE_RING;
        mark = mark.child(
            el().key(format!("pr-row/{}/state-badge", pr.url))
                .size(outer, outer)
                .radius(outer / 2.0)
                .fill(t.page)
                .center()
                .absolute(at, at)
                .child(
                    el().size(BADGE_SIZE, BADGE_SIZE)
                        .radius(BADGE_SIZE / 2.0)
                        .fill(fill)
                        .center()
                        .child(rune::icon(glyph, size).icon_stroke_scale(stroke / 1.8).color(ink)),
                ),
        );
    }
    mark.role("img").label(label)
}

fn checks_look(look: Look, state: ChecksState) -> (&'static Icon, Color) {
    let t = look.t;
    match state {
        ChecksState::Pass => (&icons::CHECKMARK_CIRCLE_02, t.green_ink),
        ChecksState::Fail => (&icons::CANCEL_CIRCLE, t.red_ink),
        ChecksState::Running => (&icons::LOADING_03, t.orange),
        ChecksState::None => (&icons::CIRCLE, t.ink3),
    }
}

fn check_look(look: Look, state: CheckState) -> (&'static Icon, Color) {
    let t = look.t;
    match state {
        CheckState::Pass => (&icons::CHECKMARK_CIRCLE_02, t.green),
        CheckState::Fail => (&icons::CANCEL_CIRCLE, t.red),
        CheckState::Running => (&icons::LOADING_03, t.orange),
        CheckState::Skipped => (&icons::MINUS_SIGN_CIRCLE, t.ink3),
        CheckState::Neutral => (&icons::CIRCLE, t.ink3),
    }
}

/// A check's lead: its icon, or the default spinner while it runs (#1690).
fn lead(look: Look, running: bool, icon: &'static Icon, color: Color, size: f32) -> El {
    if running { spinner_ring(look, size, look.t.orange) } else { ic(icon, size, color) }
}

fn check_row(look: Look, key: String, check: &Check) -> El {
    let t = look.t;
    let (icon, color) = check_look(look, check.state);
    let mut name = row().grow(1.0).min_w(0.0);
    if let Some(workflow) = &check.workflow {
        name = name.child(text(format!("{workflow} / ")).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).nowrap());
    }
    let name = name.child(text(check.name.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).truncate());
    let mut line = row()
        .key(key)
        .h(28.0)
        .w_full()
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(4.0)
        .child(lead(look, check.state == CheckState::Running, icon, color, 14.0))
        .child(name)
        .child(text(check_duration(check)).font(ui(look, TEXT_11, MEDIUM)).color(t.ink3).nowrap());
    if let Some(url) = check.url.clone() {
        line = line.role("button").label(check.name.clone()).hover_fill(t.hover2).on_press_tx(move |_: &mut State, tx: &mut Tx| {
            let _ = tx.open_url(&url);
        });
    }
    line
}

fn checks_card(s: &State, look: Look, pr: &PrRow) -> El {
    let t = look.t;
    let mut card = col().key(format!("pr-row/{}/checks-card", pr.url)).w(320.0).child(
        el().w_full()
            .px(8.0)
            .pt(4.0)
            .pb(8.0)
            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
            .child(text(checks_summary(&pr.checks)).font(ui(look, TEXT_12, MEDIUM)).color(t.ink3)),
    );
    let note = |words: String, color: Color| text(words).font(ui(look, TEXT_12, REGULAR)).color(color).w_full().wrap();
    card = match s.pull_requests.checks.get(&pr.url) {
        None => card.child(
            row()
                .px(8.0)
                .py(8.0)
                .gap(8.0)
                .center_y()
                .child(spinner_ring(look, 12.0, t.ink3))
                .child(note("Reading the checks…".into(), t.ink3)),
        ),
        Some(Err(error)) => card.child(el().px(8.0).py(8.0).child(note(error.clone(), t.red_ink))),
        Some(Ok(checks)) if checks.is_empty() => {
            card.child(el().px(8.0).py(8.0).child(note("No checks on the head commit.".into(), t.ink3)))
        }
        Some(Ok(checks)) => {
            let mut list = col().w_full().gap(1.0).pt(4.0);
            for (i, check) in checks.iter().enumerate() {
                list = list.child(check_row(look, format!("pr-row/{}/check/{i}", pr.url), check));
            }
            card.child(list)
        }
    };
    card
}

fn checks(s: &State, look: Look, pr: &PrRow, layer: &mut Layer) -> Option<El> {
    let label = checks_label(&pr.checks);
    if label.is_empty() {
        return None;
    }
    let (icon, color) = checks_look(look, pr.checks.state);
    let key = format!("pr-row/{}/checks", pr.url);
    let aria = format!("Checks: {}", checks_summary(&pr.checks));
    let open = s.surfaces.is_open(&key);
    let trigger = row()
        .key(format!("{key}-label"))
        .h(24.0)
        .px(4.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .hover_fill(look.t.hover)
        .role("button")
        .label(aria.clone())
        .child(lead(look, pr.checks.state == ChecksState::Running, icon, color, 14.0))
        .child(text(label).font(ui(look, TEXT_12, MEDIUM)).color(color).nowrap());
    let row_for_read = pr.clone();
    let toggle = key.clone();
    let card = checks_card(s, look, pr);
    Some(hover_card(
        look,
        Spot { key: &key, label: "Checks", open },
        trigger,
        card,
        move |s: &mut State, on| {
            if on {
                s.surfaces.open(&toggle);
                s.pull_request_checks(&row_for_read);
            } else if s.surfaces.is_open(&toggle) {
                s.surfaces.close();
            }
        },
        layer,
    ))
}

fn badge(look: Look, pr: &PrRow) -> El {
    let t = look.t;
    let (label, tone) = review_badge(pr);
    let (fill, ink) = match tone {
        Tone::Green => (t.green_tint, t.green_ink),
        Tone::Red => (t.red_tint, t.red_ink),
        Tone::Orange => (t.orange_tint, t.orange_ink),
        Tone::Purple => (t.purple_tint, t.purple_ink),
        Tone::Neutral => (t.field, t.ink2),
    };
    row()
        .key(format!("pr-row/{}/review", pr.url))
        .h(20.0)
        .px(8.0)
        .center_y()
        .radius(10.0)
        .fill(fill)
        .child(text(label).font(ui(look, TEXT_11, SEMIBOLD)).color(ink).nowrap())
}

/// `ReviewForMeButton`: Review for me, or "{name} reviewing" while Angelo has it.
pub fn review_button(s: &State, look: Look, pr: &PrRow, color: &str, reviewing: bool, key: String) -> El {
    let t = look.t;
    let pill = row().key(key).h(24.0).pl(4.0).pr(10.0).gap(6.0).center_y().radius(12.0).child(mascot(look, 16.0, color));
    if reviewing {
        let words = format!("{} reviewing", s.angelo.snapshot.name);
        return pill.fill(t.field).role("status").child(text(words).font(ui(look, TEXT_12, MEDIUM)).color(t.ink2).nowrap());
    }
    let row_for_review = pr.clone();
    let button = pill
        .fill(t.surface)
        .hover_fill(t.hover)
        .role("button")
        .label("Review for me")
        .on_press(move |s: &mut State| s.pull_request_review(&row_for_review))
        .child(text("Review for me").font(ui(look, TEXT_12, MEDIUM)).color(t.ink).nowrap());
    with_shadows(button, shadow_btn(t))
}

fn dot(look: Look) -> El {
    text("·").font(ui(look, TEXT_12, REGULAR)).color(look.t.ink3).a11y_hidden()
}

fn where_line(s: &State, look: Look, pr: &PrRow, spec: &RowLook) -> El {
    let computer = spec.computer.as_ref();
    let t = look.t;
    let small = ui(look, TEXT_12, REGULAR);
    let mut line = row().gap(6.0).center_y().min_w(0.0).child(text(pr.repo.clone()).font(small).color(t.ink3).truncate().shrink());
    if let Some(author) = &pr.author {
        line = line
            .child(dot(look))
            .child(super::avatars::face(s, look, author, 16.0))
            .child(text(author.clone()).font(small).color(t.ink3).truncate().shrink());
    }
    if let Some(findings) = spec.findings.as_ref().filter(|findings| findings.open > 0) {
        let color = if findings.high > 0 { t.red_ink } else { t.ink2 };
        let words = super::findings::label(findings.open);
        line = line.child(text(words).key(format!("pr-row/{}/findings", pr.url)).font(small).color(color).nowrap());
    }
    if let Some(chat) = pr.chats.first() {
        let (computer, project, id) = (chat.computer.clone(), chat.project_path.clone(), chat.chat_id);
        let title = if chat.title.is_empty() { "Chat".to_string() } else { chat.title.clone() };
        line = line.child(dot(look)).child(
            row()
                .key(format!("pr-row/{}/chat", pr.url))
                .gap(4.0)
                .center_y()
                .min_w(0.0)
                .shrink()
                .role("button")
                .label(format!("Open {title}"))
                .press_color_now(t.ink)
                .on_press(move |s: &mut State| s.pull_request_open_chat(&computer, &project, id))
                .child(ic(&icons::BUBBLE_CHAT, 12.0, t.ink2))
                .child(text(title).font(small).color(t.ink2).truncate()),
        );
    }
    if let Some((name, offline)) = computer {
        let words = if *offline { format!("{name} (offline)") } else { name.clone() };
        line = line.child(dot(look)).child(text(words).key(format!("pr-row/{}/computer", pr.url)).font(small).color(t.ink3).truncate());
    }
    line
}

/// One row; pressing it opens the PR in the panel.
pub fn view(s: &State, look: Look, pr: &PrRow, spec: RowLook, layer: &mut Layer) -> El {
    let t = look.t;
    let url = pr.url.clone();
    let title = row()
        .gap(6.0)
        .min_w(0.0)
        .child(text(pr.title.clone()).font(ui(look, TEXT_13, MEDIUM)).color(t.ink).truncate().shrink())
        .child(text(format!("#{}", pr.number)).font(ui(look, TEXT_13, REGULAR)).color(t.ink3).nowrap());
    let mut trailing = row().gap(12.0).center_y();
    let (checks_shown, review_shown) = badge_shows(pull_request_badge(pr));
    if let Some(checks) = checks(s, look, pr, layer).filter(|_| !checks_shown) {
        trailing = trailing.child(checks);
    }
    match &spec.review {
        Some((color, reviewing)) => {
            trailing = trailing.child(review_button(s, look, pr, color, *reviewing, format!("pr-row/{}/review-for-me", pr.url)));
        }
        None if !review_shown => trailing = trailing.child(badge(look, pr)),
        None => {}
    }
    if !spec.narrow {
        let updated = parse_iso_ms(&pr.updated_at).and_then(|at| age(at, spec.now)).unwrap_or_default();
        trailing = trailing
            .child(row().w(80.0).justify_end().child(counts(look, pr.additions, pr.deletions, false)))
            .child(text(updated).font(ui(look, TEXT_11, MEDIUM)).color(t.ink3).w(32.0).align(rune::Align::End));
    }
    let mut line = row()
        .key(format!("pr-row/{}", pr.url))
        .h(48.0)
        .w_full()
        .px(16.0)
        .gap(12.0)
        .center_y()
        .role("button")
        .label(format!("{} #{}", pr.title, pr.number))
        .on_press(move |s: &mut State| s.pull_request_select(&url))
        .child(state_mark(look, pr))
        .child(col().grow(1.0).shrink().gap(2.0).child(title).child(where_line(s, look, pr, &spec)))
        .child(trailing);
    line = if spec.selected { line.fill(t.hover2).current(Current::True) } else { line.hover_fill(t.hover) };
    if pr.offline {
        line = line.opacity(0.6);
    }
    line
}
