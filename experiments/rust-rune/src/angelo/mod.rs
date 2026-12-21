//! Angelo, the orchestrator (`components/orchestrator/OrchestratorPage.tsx`): what the window knows of it from
//! `orchestrator:read` (on, its name and colour, the thread and the tasks), read at start and again on
//! `orchestrator:changed`, and the page the palette's Angelo opens in place of the Chat: the thread and a box that
//! sends with `orchestrator:send`.
//!
//! The Pull requests page reads it too: Review for me shows while Angelo is on and is busy while a running task's
//! prompt names the PR (`reviewingUrls`).

pub mod actions;
mod asked;
pub mod board;
pub mod cards;
pub mod checks;
mod composer;
mod disclosure;
pub mod header;
mod ideas;
pub mod pane;
pub(crate) mod photos;
pub mod queue;
pub mod quick;
mod route;
pub mod row;
pub mod scenes;
pub mod side;
pub mod snapshot;
pub(crate) mod started;
pub mod tasks;
mod thread;
mod thread_tasks;
pub mod today;
mod tour;
pub mod view;

#[cfg(test)]
mod board_tests;
#[cfg(test)]
mod ideas_tests;
#[cfg(test)]
mod pane_tests;
#[cfg(test)]
mod queue_tests;
#[cfg(test)]
mod row_tests;
#[cfg(test)]
mod side_tests;
#[cfg(test)]
mod tests;

use rune::{TextEdit, Tx};
use serde_json::json;

use crate::app::State;
use crate::data::LOCAL;
use crate::data::{Millis, SessionStatus};
use crate::logic::prs::list::mentions_url;

pub use snapshot::{Message, Snapshot, Task};

pub const READ: &str = "angelo-page/read";
pub const PROJECTS: &str = "angelo-page/projects";
pub const ACCOUNTS: &str = "angelo-page/accounts";
pub const SEND: &str = "angelo-page/send";
pub const INPUT: &str = "angelo/input";
/// The empty thread's suggestions (`SUGGESTIONS`).
pub const SUGGESTIONS: [&str; 3] = ["What's running?", "Review today's PRs", "Pause everything tonight"];

/// The page and what it read.
#[derive(Default)]
pub struct Angelo {
    pub open: bool,
    /// Files hover the conversation, which takes them anywhere on it.
    pub drop_over: bool,
    pub snapshot: Snapshot,
    /// The window asked once.
    pub asked: bool,
    /// `orchestrator:changed` pushes the snapshot was read after.
    pub pushes: u64,
    pub draft: TextEdit,
    reply: Option<Message>,
    images: Vec<crate::workspace::chat::composer::attachments::Attachment>,
    image_error: Option<String>,
    sending: bool,
    photos: photos::Photos,
    expanded: std::collections::HashSet<String>,
    confirmed: Option<String>,
    running_actions: std::collections::HashSet<String>,
    idea_busy: std::collections::HashSet<String>,
    check_drafts: std::collections::HashMap<String, checks::Draft>,
    other: std::collections::HashMap<String, TextEdit>,
    asked_busy: std::collections::HashSet<String>,
    tour: tour::Tour,
    started: started::Started,
    pub error: Option<String>,
    pub side: side::SidePanel,
    /// The time the task rows read; `None` is the system clock. Scenes and tests pin it.
    pub clock: Option<Millis>,
    pub view: View,
    /// The Projects Angelo routes to (`orchestrator:projects`, the included ones), by name: path and name.
    pub projects: Vec<(String, String)>,
    /// The task's Chat open beside the thread, in the side panel's place, by Chat key.
    pub pane: Option<String>,
    /// The board's Project filter; `None` is All Projects.
    pub board_project: Option<String>,
    /// The board column a dragged card is over.
    pub board_over: Option<tasks::Column>,
    /// The task pane's header shows how the task was routed.
    pub why: bool,
    /// The pane's Task actions show Re-route's rows.
    pub rerouting: bool,
    /// A re-routed task whose next Chat opens once it has one: its id and the Chat it left.
    pub follow: Option<(String, Option<String>)>,
    /// The accounts a task can use, by id: id and label (`listAccounts`).
    pub accounts: Vec<(String, String)>,
    /// The accounts were asked for, once (`accountsRead`).
    pub accounts_asked: bool,
    /// Above the box: the tasks waiting on the owner, one at a time (`useAnswerQueue`).
    pub queue: queue::Queue,
    /// The sidebar's row ([`row`]): where its button sits, and the sidebar card's right edge.
    pub row_rect: Option<[f32; 4]>,
    pub row_right: f32,
    /// The waiting panel beside the row shows, and holds focus.
    pub waiting: bool,
    pub waiting_focus: bool,
    /// The row's menu, at the pointer.
    pub menu: Option<rune::PointerPress>,
    /// The row's name field while renaming.
    pub rename: Option<TextEdit>,
    /// Where a closed field's last edits land.
    pub scratch: TextEdit,
    pub quick: Option<quick::Quick>,
    pub today: today::Today,
}

/// The header's View tabs (`View`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum View {
    #[default]
    Chat,
    Today,
    Board,
    Routines,
}

impl Angelo {
    pub fn now(&self) -> Millis {
        self.clock.unwrap_or_else(crate::routines::timer::system_now)
    }

    /// The view on screen: the Board falls back to the Chat while the board is hidden.
    pub fn shown_view(&self) -> View {
        if self.view == View::Board && self.snapshot.board_hidden { View::Chat } else { self.view }
    }
}

impl State {
    /// Whether Angelo is on, as its last read said.
    pub fn angelo_enabled(&self) -> bool {
        self.angelo.snapshot.enabled
    }

    /// Reads Angelo's snapshot again.
    pub fn angelo_read(&mut self) {
        self.angelo.asked = true;
        self.angelo.pushes = self.source.topic("orchestrator:changed");
        self.settings_request(READ, LOCAL, "orchestrator:read", json!([]), |s, answer| match answer {
            Ok(snapshot) => {
                let snapshot = Snapshot::parse(&snapshot);
                s.angelo_check_started(&snapshot);
                s.angelo.snapshot = snapshot;
                s.angelo_prune_photos();
                s.angelo_prune_asked();
                s.angelo_tour_refresh();
                s.angelo_follow();
            }
            Err(error) => s.angelo.error = Some(error.to_string()),
        });
        self.settings_request(PROJECTS, LOCAL, "orchestrator:projects", json!([]), |s, answer| {
            if let Ok(serde_json::Value::Array(list)) = answer {
                let mut projects: Vec<(String, String)> = list
                    .iter()
                    .filter(|project| project["included"].as_bool() != Some(false))
                    .filter_map(|project| Some((project["path"].as_str()?.to_string(), project["name"].as_str()?.to_string())))
                    .collect();
                projects.sort_by(|a, b| a.1.cmp(&b.1));
                s.angelo.projects = projects;
            }
        });
    }

    /// The palette's Angelo (`orchestrator.open`), its box focused.
    pub fn open_angelo(&mut self, tx: &mut Tx) {
        self.show_angelo();
        tx.focus(INPUT, false);
    }

    /// The page in place of the Chat, read again; from a Link, once the Link has closed on a Project.
    pub fn show_angelo(&mut self) {
        if self.link.open.is_some() && !self.leave_link_for_angelo() {
            return;
        }
        if self.canvas.open {
            self.close_canvas();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        self.leave_routines();
        self.leave_pull_requests();
        self.close_settings();
        self.angelo.open = true;
        self.angelo.draft.focused = true;
        self.angelo_read();
        if !self.angelo.accounts_asked {
            self.angelo.accounts_asked = true;
            self.settings_request(ACCOUNTS, LOCAL, "accounts:list", json!([false]), |s, answer| {
                if let Ok(snapshot) = answer {
                    s.angelo.accounts = snapshot["providers"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .flat_map(|group| group["accounts"].as_array().into_iter().flatten())
                        .filter_map(|account| Some((account["id"].as_str()?.to_string(), account["label"].as_str()?.to_string())))
                        .collect();
                }
            });
        }
        self.angelo_show_view(self.angelo.view);
    }

    pub fn leave_angelo(&mut self) {
        self.angelo.open = false;
        self.angelo.photos.preview = None;
        self.angelo.pane = None;
        if self.routines.orchestrated {
            self.routines.orchestrated = false;
            self.routines.page = None;
            self.routines.editor = None;
            self.routines.run_chat = None;
        }
    }

    /// A View tab: the thread, the board, or the Routines whose Runs become Angelo tasks.
    pub fn angelo_show_view(&mut self, view: View) {
        self.angelo.view = view;
        if view != View::Board {
            self.angelo.board_project = None;
        }
        if view == View::Today {
            self.today_read();
        }
        let routines = self.angelo.shown_view() == View::Routines;
        if routines && !self.routines.orchestrated {
            self.routines.orchestrated = true;
            self.routines.page = None;
            self.routines.editor = None;
            self.routines.confirm_delete = None;
            self.routines_load();
        } else if !routines && self.routines.orchestrated {
            self.routines.orchestrated = false;
            self.routines.page = None;
            self.routines.editor = None;
            self.routines.run_chat = None;
        }
    }

    /// The PR URLs a running task is working on (`reviewingUrls`): deciding or waiting to start, or started with its
    /// Chat still running.
    pub fn angelo_reviewing(&self, url: &str) -> bool {
        self.angelo.snapshot.tasks.iter().any(|task| self.task_running(task) && mentions_url(&task.prompt, url))
    }

    fn task_running(&self, task: &Task) -> bool {
        match task.state.as_str() {
            "routing" | "waiting" => true,
            "started" => {
                let computer = task.remote.as_deref().unwrap_or(LOCAL);
                let (Some(project), Some(id)) = (task.project.as_deref(), task.session) else { return false };
                self.sidebar
                    .data
                    .scopes
                    .iter()
                    .filter(|scope| &*scope.project.computer == computer && &*scope.project.path == project)
                    .any(|scope| scope.state.chat(id).is_some_and(|chat| chat.status == SessionStatus::Running && !chat.archived))
            }
            _ => false,
        }
    }
}

/// A task's model and effort as its card says them (`routeLabel`): "Opus 5.5 · High", or "No model".
pub fn route_label(_: &State, task: &Task) -> String {
    let Some(model) = task.model.as_deref() else { return "No model".into() };
    let name = crate::logic::routines::model_name(task.provider.as_deref().and_then(crate::data::Provider::from_id), model);
    match task.effort.as_deref() {
        Some(effort) => format!("{name} \u{b7} {}", crate::logic::copy::model_copy::effort_copy(effort).name),
        None => name,
    }
}

/// Redraws the countdowns ("Starts in 8 s", "Answering for you in 5 s", Done's time left) each second while one
/// counts, else every 30 seconds (`TICK_MS`, `COUNTDOWN_TICK_MS`).
pub const TICK: &str = "angelo/tick";

/// `AppSpec::poll`: the first read, then each `orchestrator:changed`; the Routines tab's lists on `routines:changed`;
/// the countdowns' tick while the page shows on the system clock.
pub fn poll(s: &mut State) -> bool {
    let mut changed = false;
    if !s.angelo.asked || s.source.topic("orchestrator:changed") != s.angelo.pushes {
        s.angelo_read();
        changed = true;
    }
    if s.angelo.open && s.routines.orchestrated && s.source.topic("routines:changed") != s.routines.pushes {
        s.routines_load();
        changed = true;
    }
    row::poll(s);
    today::poll(s);
    changed |= crate::workspace::chat::composer::suggestion::poll(s);
    s.angelo_tour_refresh();
    if !s.angelo.open || s.angelo.clock.is_some() {
        s.timers.cancel(TICK);
    } else {
        let counting =
            s.angelo.snapshot.tasks.iter().any(|task| matches!(task.state.as_str(), "waiting" | "routing") || !task.answered.is_empty())
                || s.angelo.snapshot.messages.iter().any(|message| message.pending);
        s.timers.every(TICK, if counting { 1.0 } else { 30.0 }, |s| s.angelo.open);
    }
    changed
}

/// Escape on Angelo's page with a task's Chat open: Back to the tasks.
pub fn escape_key(s: &mut State, key: &rune::KeyEvent, tx: &mut Tx) -> bool {
    if !s.angelo.open || key.key != rune::Key::Escape || s.surfaces.any_open() || s.settings.open {
        return false;
    }
    if s.angelo.reply.is_some() && !s.angelo.sending {
        s.angelo.reply = None;
        tx.focus(INPUT, false);
        return true;
    }
    if s.angelo.pane.is_some() {
        s.angelo_close_pane();
        return true;
    }
    false
}
