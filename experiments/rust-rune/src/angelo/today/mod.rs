//! Today on Angelo's page (`OrchestratorToday.tsx`, `lib/use-orchestrator-today.ts`, `lib/orchestrator-today.ts`): the
//! Board's tasks, this computer's open and merged PRs (`pull-requests:list`), the issues assigned to the owner in
//! Linear (`linear:issues`) and in each Project (`github:issues`), and Angelo's Routines (`routines:list`), read when
//! the view opens, on `pull-requests:changed` and every two minutes while it shows.

pub mod logic;
mod view;

#[cfg(test)]
mod logic_tests;
#[cfg(test)]
mod tests;

use std::collections::HashMap;

use serde_json::json;

use self::logic::{Github, Kind, Linear, Routine, Sections, Sources, Task};
use super::tasks::{Card, Column};
use crate::app::State;
use crate::data::{LOCAL, Outcome, SentAnswer};
use crate::logic::prs::list::{PrList, PrRow};
use crate::logic::usage::time::{DAY, SystemZone, Zone};

pub use view::view;

const REFRESH: f64 = 120.0;
const TIMER: &str = "angelo/today";
const OPEN: &str = "angelo/today/open";
const MERGED: &str = "angelo/today/merged";
const LINEAR: &str = "angelo/today/linear";
const ROUTINES: &str = "angelo/today/routines";

/// Which reads failed the last time they ran.
#[derive(Clone, Copy, Debug, Default)]
struct Failed {
    pull_requests: bool,
    linear: bool,
    github: bool,
    routines: bool,
}

/// Where one row's button stands (`TodayActionButton`'s stage).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Confirm,
    Busy,
    Done,
}

/// This computer's zone, or a pinned offset in minutes for scenes and tests.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Clock(pub Option<i32>);

impl Zone for Clock {
    fn offset_minutes(&self, utc_ms: i64) -> i32 {
        self.0.unwrap_or_else(|| SystemZone.offset_minutes(utc_ms))
    }
}

#[derive(Default)]
pub struct Today {
    /// The Project the view is filtered to; `None` is All Projects.
    pub project: Option<String>,
    pub zone: Clock,
    open: Vec<PrRow>,
    merged: Vec<PrRow>,
    linear: HashMap<String, Vec<Linear>>,
    linear_order: Vec<String>,
    github: HashMap<String, Vec<Github>>,
    routines: Vec<Routine>,
    stages: HashMap<String, Stage>,
    failed: Failed,
    pushes: u64,
    read: bool,
}

impl Today {
    fn linear(&self) -> Vec<Linear> {
        self.linear_order.iter().flat_map(|id| self.linear.get(id).into_iter().flatten().cloned()).collect()
    }

    fn github(&self, projects: &[(String, String)]) -> Vec<Github> {
        let mut seen = std::collections::HashSet::new();
        projects
            .iter()
            .flat_map(|(path, _)| self.github.get(path).into_iter().flatten())
            .filter(|issue| seen.insert(issue.url.clone()))
            .cloned()
            .collect()
    }

    pub fn stage(&self, key: &str) -> Option<Stage> {
        self.stages.get(key).copied()
    }

    fn set_stage(&mut self, key: &str, stage: Option<Stage>) {
        match stage {
            Some(stage) => self.stages.insert(key.to_string(), stage),
            None => self.stages.remove(key),
        };
    }
}

impl State {
    /// `todayTasks`: the Board's tasks as Today places them; a task the router is still reading is left out.
    pub fn today_tasks(&self) -> Vec<Task> {
        self.angelo_cards().iter().map(|card| self.today_task(card)).collect()
    }

    fn today_task(&self, card: &Card) -> Task {
        let task = &card.task;
        let chat = self.task_scope(task).zip(task.session).and_then(|(scope, id)| scope.state.chat(id));
        let kind = match card.kind {
            super::tasks::Kind::Answer => Kind::Answer,
            super::tasks::Kind::PickProject => Kind::PickProject,
            _ => Kind::Other,
        };
        let waiting_without_start = task.state == "waiting" && task.start_at.is_none();
        let (column, kind) = logic::place(waiting_without_start, card.column, kind);
        let last_at = chat.and_then(|chat| chat.summary.as_ref()).and_then(|summary| summary.last_at);
        Task {
            id: card.id.clone(),
            title: card.title.clone(),
            project: task.project.clone(),
            column,
            kind,
            ask: logic::today_ask(card.ask.as_ref(), card.key.as_deref()),
            question: task.question.as_ref().map(|question| question.text.clone()),
            detail: card.detail.clone(),
            since: Some(if card.column == Column::Needs { last_at.unwrap_or(card.created_at) } else { card.created_at }),
            done_at: chat.and_then(|chat| {
                if chat.done_at.is_some() {
                    return chat.done_at;
                }
                let summary = chat.summary.as_ref()?;
                if !summary.pull_requests.is_empty() || super::tasks::blocked_text(chat, false).is_some() {
                    return None;
                }
                matches!(summary.last_outcome, Some(Outcome::Completed | Outcome::Cancelled)).then_some(summary.last_at).flatten()
            }),
        }
    }

    /// Today's rows now: the filter's Project only, read against Angelo's clock.
    pub fn today_sections(&self) -> Sections {
        let today = &self.angelo.today;
        let requests: Vec<String> =
            self.angelo.snapshot.tasks.iter().flat_map(|task| std::iter::once(task.prompt.clone()).chain(task.request.clone())).collect();
        let linear = today.linear();
        let github = today.github(&self.angelo.projects);
        let pull_requests: Vec<PrRow> = today.open.iter().chain(&today.merged).cloned().collect();
        let sources =
            Sources { pull_requests: &pull_requests, linear: &linear, github: &github, routines: &today.routines, requests: &requests };
        logic::sections(&self.today_tasks(), &sources, today.project.as_deref(), self.angelo.now(), &today.zone)
    }

    /// Reads every source again.
    pub fn today_read(&mut self) {
        self.angelo.today.pushes = self.source.topic("pull-requests:changed");
        self.angelo.today.read = true;
        let since = self.angelo.now() - self.angelo.now().rem_euclid(DAY);
        for (state, slot) in [("open", OPEN), ("merged", MERGED)] {
            let request = if state == "merged" { json!({ "state": state, "updatedSince": since }) } else { json!({ "state": state }) };
            self.settings_request(slot, LOCAL, "pull-requests:list", json!([request]), move |s, answer| {
                let Ok(value) = answer else {
                    s.angelo.today.failed.pull_requests = true;
                    return;
                };
                if state == "open" {
                    s.angelo.today.failed.pull_requests = false;
                }
                let rows = PrList::parse(&value, LOCAL).items;
                if state == "open" {
                    s.angelo.today.open = rows;
                } else {
                    s.angelo.today.merged = rows;
                }
            });
        }
        self.settings_request(LINEAR, LOCAL, "linear:issues", json!([{ "query": "", "fresh": false }]), |s, answer| {
            let Some((issues, workspaces, workspace)) = answer.ok().and_then(|value| logic::linear_answer(&value)) else {
                s.angelo.today.failed.linear = true;
                return;
            };
            s.angelo.today.failed.linear = false;
            let others: Vec<String> = workspaces.into_iter().filter(|id| *id != workspace).collect();
            let mut order = vec![workspace.clone()];
            order.extend(others.iter().cloned());
            s.angelo.today.linear.retain(|id, _| order.contains(id));
            s.angelo.today.linear.insert(workspace, issues);
            s.angelo.today.linear_order = order;
            for id in others {
                let request = json!([{ "query": "", "fresh": false, "workspace": id }]);
                s.settings_request(format!("{LINEAR}/{id}"), LOCAL, "linear:issues", request, move |s, answer| {
                    match answer.ok().and_then(|value| logic::linear_answer(&value)) {
                        Some((issues, ..)) => drop(s.angelo.today.linear.insert(id, issues)),
                        None => s.angelo.today.failed.linear = true,
                    }
                });
            }
        });
        for (path, name) in self.angelo.projects.clone() {
            let request = json!([{ "projectPath": path, "query": "assignee:@me", "fresh": false }]);
            self.settings_request(format!("angelo/today/github/{path}"), LOCAL, "github:issues", request, move |s, answer| match answer {
                Ok(value) => {
                    s.angelo.today.failed.github = false;
                    let issues = logic::github_answer(&value, &path, Some(&name));
                    s.angelo.today.github.insert(path, issues);
                }
                Err(_) => s.angelo.today.failed.github = true,
            });
        }
        self.settings_request(ROUTINES, LOCAL, "routines:list", json!([]), |s, answer| {
            let Ok(value) = answer else {
                s.angelo.today.failed.routines = true;
                return;
            };
            s.angelo.today.failed.routines = false;
            let list = value["routines"].as_array().or_else(|| value.as_array()).map(Vec::as_slice).unwrap_or_default();
            s.angelo.today.routines = list.iter().filter_map(Routine::parse).collect();
        });
    }

    fn today_loading(&self) -> logic::Flags {
        let busy = |slots: &[&str]| slots.iter().any(|slot| self.settings_loading(slot));
        let github = self.angelo.projects.iter().any(|(path, _)| self.settings_loading(&format!("angelo/today/github/{path}")));
        let linear = self.settings_loading(LINEAR)
            || self.angelo.today.linear_order.iter().any(|id| self.settings_loading(&format!("{LINEAR}/{id}")));
        logic::section_flags(busy(&[OPEN, MERGED]), github, linear, busy(&[ROUTINES]), false)
    }

    fn today_unavailable(&self) -> logic::Flags {
        let failed = self.angelo.today.failed;
        logic::section_flags(
            failed.pull_requests,
            failed.github,
            failed.linear && self.angelo.today.project.is_none(),
            failed.routines,
            false,
        )
    }

    /// Today's bars: PRs merged today and open Linear issues.
    pub fn today_activity(&self, sections: &Sections) -> Vec<logic::Bar> {
        let today = &self.angelo.today;
        let linear = today.project.is_none().then(|| today.linear().len());
        logic::activity(&sections.done, linear, today.failed.pull_requests, false, today.failed.linear)
    }

    /// `open(item)`: a task opens its Chat; a link opens on GitHub when asked, a PR in the Pull requests page, any
    /// other link in the browser.
    pub fn today_open(&mut self, task_id: Option<&str>, url: Option<&str>, is_pr: bool, tx: &mut rune::Tx) {
        let on_github = self.angelo.snapshot.today_open_on_github;
        match logic::destination(task_id, url, is_pr, on_github) {
            Some(logic::Destination::Task(id)) => self.today_open_task(&id),
            Some(logic::Destination::External(url) | logic::Destination::Browser(url)) => drop(tx.open_url(&url)),
            Some(logic::Destination::PullRequest(url)) => {
                self.open_pull_requests();
                self.pull_request_select(&url);
            }
            None => {}
        }
    }

    /// The Project filter (`onProject`): the view stays, the filter changes.
    pub fn today_set_project(&mut self, project: Option<String>) {
        self.angelo.today.project = project;
    }

    /// The Board's card for a task, when it has one.
    fn today_card(&self, id: &str) -> Option<Card> {
        self.angelo_all_cards().into_iter().find(|card| card.id == id)
    }

    /// `openTask`: a question Angelo asked before starting shows in the conversation, a task with a Chat opens it,
    /// else the Board (or the conversation while the Board is hidden).
    pub fn today_open_task(&mut self, id: &str) {
        match self.today_card(id) {
            Some(card) if card.kind == super::tasks::Kind::Answer => self.angelo_show_question(id),
            Some(Card { key: Some(key), .. }) => self.angelo_open_task(&key),
            _ => {
                let view = if self.angelo.snapshot.board_hidden { super::View::Chat } else { super::View::Board };
                self.angelo_show_view(view);
            }
        }
    }

    /// `answer`: a question Angelo asked shows in the conversation, any other task's ask opens in the box.
    pub fn today_answer(&mut self, id: &str) {
        if self.today_card(id).is_some_and(|card| card.kind == super::tasks::Kind::Answer) {
            self.angelo_show_question(id);
        } else {
            self.angelo_queue_focus(id);
            self.angelo_show_view(super::View::Chat);
        }
    }

    fn today_fail(&mut self, key: &str, message: &str, error: &str) {
        self.angelo.today.set_stage(key, None);
        self.sidebar.book.history.notify(&format!("{message}: {error}"), None);
    }

    /// The row's one button (`TodayActionButton`). Merge asks once more, as the Angelo thread's does; the other kinds
    /// run at once.
    pub fn today_act(&mut self, action: &logic::Action, tx: &mut rune::Tx) {
        let key = action.key();
        let stage = self.angelo.today.stage(&key);
        if matches!(stage, Some(Stage::Busy | Stage::Done)) {
            return;
        }
        match action.clone() {
            logic::Action::Allow { chat_id, request_id, .. } => {
                self.angelo.today.set_stage(&key, Some(Stage::Done));
                let action = crate::data::ChatAction::RespondPermission {
                    chat: chat_id,
                    request_id: request_id.as_str().into(),
                    answer: SentAnswer::Allow,
                };
                crate::workspace::chat::transcript::state::act(self, action, crate::workspace::chat::transcript::state::Then::Nothing);
            }
            logic::Action::Answer { task_id } => self.today_answer(&task_id),
            logic::Action::OpenTask { task_id, .. } => self.today_open_task(&task_id),
            logic::Action::OpenPr { url, .. } => self.today_open(None, Some(&url), true, tx),
            logic::Action::Merge { url, number, cwd, head } => {
                let Some(cwd) = cwd else { return self.today_open(None, Some(&url), true, tx) };
                if stage.is_none() {
                    self.angelo.today.set_stage(&key, Some(Stage::Confirm));
                    return;
                }
                self.angelo.today.set_stage(&key, Some(Stage::Busy));
                let args = json!([{ "cwd": cwd, "number": number, "method": "squash", "head": head }]);
                let slot = format!("angelo/today/act/{key}");
                self.settings_request(slot, LOCAL, "pr:merge", args, move |s, answer| {
                    let refused = match answer {
                        Ok(value) if value["ok"].as_bool() == Some(false) => {
                            Some(value["message"].as_str().unwrap_or("GitHub didn't merge it.").to_string())
                        }
                        Ok(_) => None,
                        Err(error) => Some(error.to_string()),
                    };
                    match refused {
                        Some(error) => s.today_fail(&key, &format!("Couldn't merge #{number}"), &error),
                        None => s.angelo.today.set_stage(&key, Some(Stage::Done)),
                    }
                });
            }
            logic::Action::Start { task_id } => {
                self.angelo.today.set_stage(&key, Some(Stage::Busy));
                self.settings_request(
                    format!("angelo/today/act/{key}"),
                    LOCAL,
                    "orchestrator:task:start",
                    json!([task_id]),
                    move |s, answer| {
                        match answer {
                            Ok(_) => s.angelo.today.set_stage(&key, None),
                            Err(error) => s.today_fail(&key, "Couldn't start it", &error.to_string()),
                        }
                        s.angelo_read();
                    },
                );
            }
            logic::Action::Give { prompt, .. } => {
                self.angelo.today.set_stage(&key, Some(Stage::Busy));
                let options = json!({ "permissionMode": self.settings.store.default_permission_mode });
                self.settings_request(
                    format!("angelo/today/act/{key}"),
                    LOCAL,
                    "orchestrator:send",
                    json!([prompt, options]),
                    move |s, answer| {
                        match answer {
                            Ok(value) => {
                                s.angelo.today.set_stage(&key, None);
                                s.angelo_sent(&value);
                            }
                            Err(error) => s.today_fail(&key, "Couldn't give it to Angelo", &error.to_string()),
                        }
                        s.angelo_read();
                    },
                );
            }
        }
    }
}

/// `AppSpec::poll`'s part: the sources again on `pull-requests:changed`, and every two minutes while Today shows.
pub fn poll(s: &mut State) {
    if !s.angelo.open || s.angelo.shown_view() != super::View::Today {
        s.timers.cancel(TIMER);
        return;
    }
    s.timers.every(TIMER, REFRESH, |s| {
        let showing = s.angelo.open && s.angelo.shown_view() == super::View::Today;
        if showing {
            s.today_read();
        }
        showing
    });
    if s.source.topic("pull-requests:changed") != s.angelo.today.pushes && s.angelo.today.read {
        s.today_read();
    }
}
