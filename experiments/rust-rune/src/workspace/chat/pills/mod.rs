//! The pill row over the composer (WP-27): Go to bottom, a PR blocker's action ("Resolve conflicts"), review
//! comments, Tasks n/m with the plan, the Agents pill with the Chat's Subchats, subagents and advisors (stop one,
//! Stop all, start a Subchat or ask an advisor), and Undo with the turns that changed files. Each pill opens its
//! panel above the row. Sources: `ComposerPills`, `TasksPill`, `AgentsPill`, `AgentStart`, `UndoPanel` in
//! `apps/desktop/app/src/chat/`, `packages/shared/src/agents-pill.ts`.

mod agents;
mod panels;

#[cfg(test)]
mod tests;

use rune::{El, TextEdit, Tx, el, row, text};

use crate::app::{PanelTab, State};
use crate::data::{Checkpoint, Polled, poll_once};
use crate::icons::{self, IconSize};
use crate::logic::plan::task_counts;
use crate::logic::prs::action::{PrActionContext, pr_action, pull_request_action_prompt};
use crate::logic::prs::blockers::{Blocker, pull_request_blockers};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_SM;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};

pub use agents::{AgentEntry, AgentKind, agents, agents_label};

/// The pill row's height and the space under it.
pub const ROW_HEIGHT: f32 = CONTROL_SM;
pub const ROW_GAP: f32 = 8.0;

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
}

fn pill(look: Look, key: &str, icon: &'static rune::Icon, label: &str, active: bool) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .h(ROW_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(ROW_HEIGHT / 2.0)
        .fill(if active { t.hover2 } else { t.surface })
        .border(1.0, t.line)
        .hover(t.hover)
        .role("button")
        .label(label.to_owned())
        .child(icons::glyph(icon, IconSize::S14, t.ink2))
        .child(text(label.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
}

fn toggle(panel: Panel) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| {
        let pills = &mut s.chat_column.pills;
        pills.open = if pills.open == Some(panel) { None } else { Some(panel) };
        pills.start_menu = false;
        pills.start = None;
    }
}

/// The blockers of the Chat's open PRs, most urgent first: (number, url, blocker).
pub fn blockers(s: &State) -> Vec<(u32, String, Blocker)> {
    s.model
        .chat
        .thread
        .pull_requests
        .iter()
        .filter_map(|pr| pull_request_blockers(Some(pr)).first().map(|blocker| (pr.number.unwrap_or(0), pr.url.clone(), *blocker)))
        .collect()
}

/// The pill row; empty when no pill applies.
pub fn row_view(s: &State, look: Look, column: f32) -> El {
    let pills = &s.chat_column.pills;
    let thread = &s.model.chat.thread;
    let mut items: Vec<El> = Vec::new();
    if s.chat_column.far {
        items.push(pill(look, "pills/bottom", &icons::ARROW_DOWN_01, "Go to bottom", false).on_press_tx(|_: &mut State, tx: &mut Tx| {
            tx.scroll_to_bottom("chat/scroll");
        }));
    }
    for (number, url, blocker) in blockers(s) {
        let label = pr_action(blocker).label;
        items.push(pill(look, &format!("pills/pr/{number}"), &icons::GIT_PULL_REQUEST, label, false).help(format!("#{number}")).on_press(
            move |s: &mut State| {
                let prompt = pull_request_action_prompt(&PrActionContext { action: blocker, pr: u64::from(number), url: url.clone() });
                s.chat_column.pills.sent.push(prompt.clone());
                s.markdown.sent.push(prompt);
            },
        ));
    }
    if let Some(n) = pills.review.filter(|n| *n > 0) {
        let label = if n == 1 { "1 review comment".to_owned() } else { format!("{n} review comments") };
        items.push(pill(look, "pills/review", &icons::COMMENT_01, &label, false).on_press(|s: &mut State| {
            s.panel_open = true;
            s.panel_tab = PanelTab::PullRequest;
        }));
    }
    if let Some(plan) = thread.chat.as_ref().and_then(|chat| chat.plan.as_ref()).filter(|plan| !plan.tasks.is_empty()) {
        let (done, total) = task_counts(&plan.tasks);
        items.push(
            pill(look, "pills/tasks", &icons::LIST_TODO, &format!("Tasks {done}/{total}"), pills.open == Some(Panel::Tasks))
                .on_press(toggle(Panel::Tasks)),
        );
    }
    let entries = agents(s);
    if !entries.is_empty() {
        items.push(
            pill(look, "pills/agents", &icons::BOT, &agents_label(&entries), pills.open == Some(Panel::Agents))
                .on_press(toggle(Panel::Agents)),
        );
    }
    if pills.checkpoints.as_ref().is_some_and(|points| !points.is_empty()) {
        items.push(pill(look, "pills/undo", &icons::UNDO_02, "Undo", pills.open == Some(Panel::Undo)).on_press(toggle(Panel::Undo)));
    }
    if items.is_empty() {
        return el().key("pills").w_full().max_w(column);
    }
    row().key("pills").w_full().max_w(column).gap(6.0).pb(ROW_GAP).flex_wrap().children(items)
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
        for url in open {
            if let Polled::Ready(Ok(n)) = poll_once(s.source.review_threads(scope.clone(), url.into())) {
                total += n;
            }
        }
        s.chat_column.pills.review = Some(total);
        changed = true;
    }
    changed
}
