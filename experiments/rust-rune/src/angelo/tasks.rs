//! Angelo's tasks as the side panel lists them (`lib/orchestrator-board.ts`): each task's board column, from its own
//! state before it has a Chat, else from its Chat in the sidebar's data (`boardColumn`), with the line under its
//! title. A task the router is still reading is left out (`listed`).

use super::Task;
use crate::app::State;
use crate::data::{LOCAL, Millis, Outcome, SessionStatus};

/// Done starts folded and shows this many rows until the owner asks for all of them (`DONE_PREVIEW`).
pub const DONE_PREVIEW: usize = 8;

/// A board column (`BoardColumn`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Column {
    Running,
    Needs,
    Review,
    Done,
}

impl Column {
    /// Left to right, as the board and the side panel's sections show them (`COLUMNS`).
    pub const ALL: [Column; 4] = [Column::Running, Column::Needs, Column::Review, Column::Done];

    pub fn id(self) -> &'static str {
        match self {
            Column::Running => "running",
            Column::Needs => "needs",
            Column::Review => "review",
            Column::Done => "done",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Column::Running => "Running",
            Column::Needs => "Needs you",
            Column::Review => "In review",
            Column::Done => "Done",
        }
    }

    pub fn from_id(id: &str) -> Option<Column> {
        Column::ALL.into_iter().find(|column| column.id() == id)
    }
}

/// How a card's status mark reads (`StatusMark`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Spinner,
    Waiting,
    Failed,
    None,
}

/// One task's row.
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub id: String,
    pub title: String,
    pub column: Column,
    pub mark: Mark,
    /// Its Chat, when it has one.
    pub key: Option<String>,
    pub project: Option<String>,
    pub detail: String,
    pub computer: Option<String>,
    pub created_at: Millis,
}

/// `sinceLabel`.
pub fn since_label(at: Millis, now: Millis) -> String {
    let minutes = (now - at).max(0) / 60_000;
    match minutes {
        0 => "now".into(),
        1..60 => format!("{minutes}m"),
        _ if minutes / 60 < 24 => format!("{}h", minutes / 60),
        _ => format!("{}d", minutes / 60 / 24),
    }
}

fn before_chat(task: &Task, now: Millis) -> Option<(Column, Mark, String)> {
    Some(match task.state.as_str() {
        "routing" => (Column::Running, Mark::Spinner, "Picking the Project, model and account\u{2026}".into()),
        "waiting" => {
            let label = task
                .start_at
                .map_or_else(|| "Waiting for you".into(), |at| format!("Starts in {} s", ((at - now) as f64 / 1000.0).ceil().max(1.0)));
            (Column::Running, Mark::Spinner, label)
        }
        "needs-answer" => (Column::Needs, Mark::Waiting, task.question.clone().unwrap_or_else(|| "It has a question for you".into())),
        "needs-project" => (Column::Needs, Mark::Waiting, "Which Project is this for?".into()),
        "failed" => (Column::Needs, Mark::Failed, task.error.clone().unwrap_or_else(|| "Couldn't start this task".into())),
        _ => return None,
    })
}

impl State {
    fn task_project(&self, task: &Task) -> Option<&crate::workspace::sidebar::list::ScopeData> {
        let computer = task.computer.as_deref().unwrap_or(LOCAL);
        let path = task.project.as_deref()?;
        self.sidebar.data.scopes.iter().find(|scope| &*scope.project.computer == computer && &*scope.project.path == path)
    }

    fn task_card(&self, task: &Task, now: Millis) -> Card {
        let scope = self.task_project(task);
        let project = scope.map(|scope| scope.project.name.to_string());
        let card = |column, mark, detail: String, key| Card {
            id: task.id.clone(),
            title: task.title.clone(),
            column,
            mark,
            key,
            project: project.clone(),
            detail,
            computer: task.computer.clone(),
            created_at: task.created_at,
        };
        if let Some((column, mark, detail)) = before_chat(task, now) {
            return card(column, mark, detail, None);
        }
        let chat = scope.zip(task.session).and_then(|(scope, id)| scope.state.chat(id).map(|chat| (scope, chat)));
        let Some((scope, chat)) = chat else { return card(Column::Running, Mark::None, String::new(), None) };
        let key = Some(scope.project.scope().chat_key(chat.id));
        let running = chat.status == SessionStatus::Running;
        let outcome = chat.summary.as_ref().and_then(|summary| summary.last_outcome);
        let pull_request = chat.summary.as_ref().is_some_and(|summary| !summary.pull_requests.is_empty());
        let column = if outcome == Some(Outcome::Failed) && !running {
            Column::Needs
        } else if running {
            Column::Running
        } else if chat.done_at.is_some() || chat.archived {
            Column::Done
        } else {
            match (task.outcome.as_str(), pull_request) {
                ("reply", _) if outcome.is_some() => Column::Done,
                ("reply", _) => Column::Running,
                ("merged", true) => Column::Review,
                (_, true) => Column::Done,
                _ if outcome.is_some() => Column::Needs,
                _ => Column::Running,
            }
        };
        let mark = match column {
            Column::Running if running => Mark::Spinner,
            Column::Needs if outcome == Some(Outcome::Failed) => Mark::Failed,
            Column::Needs => Mark::Waiting,
            _ => Mark::None,
        };
        card(column, mark, String::new(), key)
    }

    /// Every task but those the router is still reading, the newest first (`boardCards` and `listed`).
    pub fn angelo_cards(&self) -> Vec<Card> {
        let now = self.angelo.now();
        let mut tasks: Vec<&Task> = self.angelo.snapshot.tasks.iter().filter(|task| task.state != "routing").collect();
        tasks.sort_by_key(|task| std::cmp::Reverse(task.created_at));
        tasks.into_iter().map(|task| self.task_card(task, now)).collect()
    }
}
