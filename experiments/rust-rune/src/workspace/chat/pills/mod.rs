//! The pill row over the composer (WP-27), left to right: a PR's action ("Resolve conflicts", or "Merge #N"), its
//! review comments, Tasks with the plan, the Agents pill with the Chat's Subchats, subagents and advisors (stop one,
//! Stop all, start a Subchat or ask an advisor), and Go to bottom. Each pill opens its panel above the row; the Undo
//! panel opens from the composer. Sources: `ChatComposer.tsx`, `primitives/StatusPill.tsx`, `agents/TaskTrack.tsx`,
//! `agents/SubagentTrack.tsx`, `composer/JumpToBottomPill.tsx` in `apps/desktop/app/src/components/`, and
//! `packages/shared/src/agents-pill.ts`.

mod agents;
mod faces;
mod panels;

#[cfg(test)]
mod tests;

use rune::{El, Shadow, TextEdit, Tx, el, row, text};

use crate::app::{PanelTab, State};
use crate::data::{Checkpoint, Polled, poll_once};
use crate::icons::{self, IconSize};
use crate::logic::plan::{current_phase, task_counts};
use crate::logic::prs::action::{PrActionContext, pr_action, pull_request_action_prompt};
use crate::logic::prs::blockers::{Blocker, BlockerTone, PullRequestStatus, pull_request_action, update_blocker_dismissals};
use crate::theme::Look;
use crate::theme::elevation::BLUR_CHIP;
use crate::theme::metrics::CONTROL_SM;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, weight};
use crate::ui::chip::PillTone;

pub use agents::{AgentEntry, AgentKind, agents, agents_label, agents_spoken};

/// The pill row's height and the space under it (`h-7`, `mb-3`).
pub const ROW_HEIGHT: f32 = CONTROL_SM;
pub const ROW_GAP: f32 = 12.0;
/// `chat-gutter px-3`.
const ROW_PX: f32 = 12.0;

/// A pill's panel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Panel {
    Tasks,
    Agents,
    Undo,
}

/// What the + of the Agents panel starts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StartMode {
    Subchat,
    Advisor,
}

/// The pills' state.
#[derive(Default)]
pub struct PillsState {
    pub open: Option<Panel>,
    /// The + menu of the Agents panel, open.
    pub start_menu: bool,
    pub start: Option<StartMode>,
    pub draft: TextEdit,
    /// A subagent that can only stop with the Chat's turn, by title: the confirm shows.
    pub confirm_stop: Option<String>,
    /// The Chat's undo points, once read.
    pub checkpoints: Option<Vec<Checkpoint>>,
    /// Open review threads on the Chat's PRs, once read.
    pub review: Option<u32>,
    /// The PR actions pressed, as the prompt the composer sends.
    pub sent: Vec<String>,
    /// Blockers the agent was asked to fix (`updateBlockerDismissals`): their action stays hidden.
    pub dismissed: Vec<String>,
    /// Parent tasks folded in the Tasks panel, by id.
    pub folded: std::collections::BTreeSet<String>,
}

fn tone_colors(look: Look, tone: PillTone) -> (rune::Color, rune::Color, rune::Color) {
    let t = look.t;
    match tone {
        PillTone::Ink => (t.ink2, t.surface, t.line),
        PillTone::Orange => (t.orange_ink, t.orange, t.orange.alpha(0.25)),
        PillTone::Green => (t.green_ink, t.green, t.green.alpha(0.25)),
        PillTone::Red => (t.red_ink, t.red, t.red.alpha(0.25)),
    }
}

/// `.status-pill`: the glass behind a pill, tinted 9% by its tone at 68%, ringed in the tone at 25%.
fn glass(look: Look, base: El, tone: PillTone) -> El {
    let t = look.t;
    let (_, tint, ring) = tone_colors(look, tone);
    let fill = t.surface.mix(tint, 0.09);
    let (highlight, drop) = if t.is_dark() {
        (rune::Color::WHITE.alpha(0.08), rune::Color::BLACK.alpha(0.24))
    } else {
        (rune::Color::WHITE.alpha(0.55), rune::Color::BLACK.alpha(0.05))
    };
    base.fill(fill.alpha(0.68))
        .backdrop_blur(BLUR_CHIP)
        .hover(t.hover)
        .box_shadow(Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color: ring, inset: false })
        .box_shadow(Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: highlight, inset: true })
        .box_shadow(Shadow { x: 0.0, y: 1.0, blur: 2.0, spread: 0.0, color: drop, inset: false })
}

/// What a pill shows besides its label.
#[derive(Default)]
struct Parts {
    leading: Option<El>,
    icon: Option<&'static rune::Icon>,
    medium: bool,
}

/// `StatusPill`: `h-7 gap-1.5 px-2.5 text-12 rounded-full`, `leading`, then a 12 px icon, then the label.
fn status_pill(look: Look, key: &str, tone: PillTone, parts: Parts, label: &str) -> El {
    let (ink, _, _) = tone_colors(look, tone);
    let font = look.ui(weight(TEXT_12, if parts.medium { MEDIUM } else { REGULAR }));
    let base = row()
        .key(key.to_owned())
        .h(ROW_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label(label.to_owned())
        .children(parts.leading)
        .children(parts.icon.map(|icon| icons::glyph(icon, IconSize::S12, ink)))
        .children((!label.is_empty()).then(|| text(label.to_owned()).font(font).color(ink).nowrap()));
    glass(look, base, tone)
}

fn toggle(panel: Panel) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| {
        let pills = &mut s.chat_column.pills;
        pills.open = if pills.open == Some(panel) { None } else { Some(panel) };
        pills.start_menu = false;
        pills.start = None;
    }
}

/// The Undo panel, from the composer (Esc Esc): opens it, or closes it when open.
pub fn toggle_undo(s: &mut State) {
    toggle(Panel::Undo)(s);
}

fn statuses(s: &State) -> Vec<PullRequestStatus> {
    s.model.chat.thread.pull_requests.clone()
}

/// The composer's PR action: the PR and the first blocker the agent isn't already fixing.
pub fn blocker_action(s: &State) -> Option<(u32, String, Blocker)> {
    pull_request_action(&statuses(s), &s.chat_column.pills.dismissed).map(|(pr, blocker)| (pr.number.unwrap_or(0), pr.url, blocker))
}

fn pr_panel_shown(s: &State) -> bool {
    s.panel_open && s.panel_tab == PanelTab::PullRequest
}

fn open_pr_panel(s: &mut State) {
    s.panel_open = true;
    s.panel_tab = PanelTab::PullRequest;
}

/// `mergePill`: "Merge #N" on an open PR that's ready, while its panel is closed.
fn merge_pill(s: &State) -> Option<u32> {
    let pr = s.model.chat.thread.pull_requests.first()?;
    (pr.state == crate::logic::prs::blockers::PrState::Open && pr.ready_to_merge && !pr_panel_shown(s)).then(|| pr.number.unwrap_or(0))
}

fn pr_action_pill(s: &State, look: Look) -> Option<El> {
    let busy = s.model.chat.thread.run.is_some();
    if let Some((number, url, blocker)) = blocker_action(s) {
        let tone = if blocker.tone() == BlockerTone::Orange { PillTone::Orange } else { PillTone::Red };
        let parts = Parts { icon: Some(&icons::GIT_PULL_REQUEST), medium: true, ..Parts::default() };
        let pill = status_pill(look, &format!("pills/pr/{number}"), tone, parts, pr_action(blocker).label);
        return Some(if busy {
            pill.opacity(0.4).disabled(true)
        } else {
            pill.on_press(move |s: &mut State| {
                let prompt = pull_request_action_prompt(&PrActionContext { action: blocker, pr: u64::from(number), url: url.clone() });
                let status = statuses(s).into_iter().find(|pr| pr.url == url);
                s.chat_column.pills.dismissed = update_blocker_dismissals(&s.chat_column.pills.dismissed, status.as_ref(), Some(blocker));
                s.chat_column.pills.sent.push(prompt.clone());
                s.markdown.sent.push(prompt);
            })
        });
    }
    let number = merge_pill(s)?;
    let parts = Parts { icon: Some(&icons::GIT_MERGE), medium: true, ..Parts::default() };
    let pill = status_pill(look, "pills/merge", PillTone::Green, parts, &format!("Merge #{number}"));
    Some(if busy { pill.opacity(0.4).disabled(true) } else { pill.on_press(open_pr_panel) })
}

fn review_pill(s: &State, look: Look) -> Option<El> {
    let n = s.chat_column.pills.review.filter(|n| *n > 0 && !pr_panel_shown(s))?;
    let t = look.t;
    let words = if n == 1 { "review comment" } else { "review comments" };
    let base = row()
        .key("pills/review")
        .h(ROW_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label(format!("{n} {words}"))
        .on_press(open_pr_panel)
        .child(icons::glyph(&icons::BUBBLE_CHAT, IconSize::S12, t.ink2))
        .child(text(n.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap());
    Some(glass(look, base, PillTone::Ink))
}

fn tasks_pill(s: &State, look: Look) -> Option<El> {
    let plan = s.model.chat.thread.chat.as_ref().and_then(|chat| chat.plan.as_ref()).filter(|plan| !plan.is_empty())?;
    let (done, total) = task_counts(&plan.tasks);
    let phase = current_phase(plan).map_or("", |phase| phase.label());
    let (label, spoken) = if total > 0 {
        (format!("{done}/{total}"), format!("Tasks, {done} of {total} done"))
    } else {
        (phase.to_owned(), format!("Phase: {phase}"))
    };
    let open = s.chat_column.pills.open == Some(Panel::Tasks);
    Some(
        status_pill(look, "pills/tasks", PillTone::Ink, Parts { icon: Some(&icons::LIST_TODO), ..Parts::default() }, &label)
            .label(spoken)
            .help("Tasks")
            .expanded(open)
            .on_press(toggle(Panel::Tasks)),
    )
}

fn agents_pill(s: &State, look: Look) -> Option<El> {
    let entries = agents(s);
    if entries.is_empty() {
        return None;
    }
    let summary = agents::agents_summary(&entries);
    let tone = match entries.first().map(|entry| entry.tone) {
        Some(crate::workspace::chat::transcript::SubchatTone::NeedsYou) => PillTone::Orange,
        Some(crate::workspace::chat::transcript::SubchatTone::Failed) => PillTone::Red,
        _ => PillTone::Ink,
    };
    let label = agents_label(&entries);
    let spoken = if summary.is_empty() { "Agents".to_owned() } else { agents_spoken(&entries) };
    let open = s.chat_column.pills.open == Some(Panel::Agents);
    let parts = Parts { leading: faces::pill_faces(s, look, &entries), ..Parts::default() };
    let pill = status_pill(look, "pills/agents", tone, parts, if label.is_empty() { "Agents" } else { &label });
    Some(pill.gap(8.0).label(spoken).help("Subchats and subagents").expanded(open).on_press(toggle(Panel::Agents)))
}

fn bottom_pill(look: Look) -> El {
    let t = look.t;
    let base = row()
        .key("pills/bottom")
        .size(ROW_HEIGHT, ROW_HEIGHT)
        .center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label("Go to bottom")
        .help("Go to bottom")
        .on_press_tx(|_: &mut State, tx: &mut Tx| tx.scroll_to_bottom("chat/scroll"))
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink2));
    glass(look, base, PillTone::Ink)
}

/// The pill row; empty when no pill applies. The PR pills sit at the left, the rest at the right.
pub fn row_view(s: &State, look: Look, column: f32) -> El {
    let left: Vec<El> = [pr_action_pill(s, look), review_pill(s, look)].into_iter().flatten().collect();
    let mut right: Vec<El> = [tasks_pill(s, look), agents_pill(s, look)].into_iter().flatten().collect();
    if s.chat_column.far {
        right.push(bottom_pill(look));
    }
    if left.is_empty() && right.is_empty() {
        return el().key("pills").w_full().max_w(column);
    }
    row()
        .key("pills")
        .w_full()
        .max_w(column)
        .px(ROW_PX)
        .gap(8.0)
        .mb(ROW_GAP)
        .items_center()
        .children(left)
        .child(el().grow(1.0))
        .children(right)
}

/// The open panel and the stop confirm, over the card.
pub fn overlay(s: &State, look: Look, column: f32, bottom: f32) -> Option<El> {
    panels::overlay(s, look, column, bottom)
}

/// Reads the Chat's undo points and review threads once it opens.
pub fn poll(s: &mut State) -> bool {
    let mut changed = false;
    let thread = &s.model.chat.thread;
    if s.chat_column.pills.checkpoints.is_none() && !s.model.chat.key.is_empty() {
        let points = match poll_once(s.source.checkpoints(s.model.chat.key.clone())) {
            Polled::Ready(points) => points.unwrap_or_default(),
            Polled::Pending(_) => Vec::new(),
        };
        s.chat_column.pills.checkpoints = Some(points);
        changed = true;
    }
    if s.chat_column.pills.review.is_none()
        && let Some(scope) = thread.scope.clone()
    {
        let open: Vec<String> =
            thread.pull_requests.iter().filter(|pr| pr.state == crate::data::PrState::Open).map(|pr| pr.url.clone()).collect();
        let mut total = 0;
        if let Some(url) = open.into_iter().next()
            && let Polled::Ready(Ok(n)) = poll_once(s.source.review_threads(scope, url.into()))
        {
            total = n;
        }
        s.chat_column.pills.review = Some(total);
        changed = true;
    }
    changed
}
