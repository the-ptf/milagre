//! [`LiveSource`]: the [`DataSource`] a window reads while it shows Milagre's daemon. Every answer is ready at once,
//! read from the [`super::store::LiveStore`] the driver keeps current; what is not held yet (a Chat's window) is asked
//! of the driver and answered as missing until it lands and the window draws again.
//!
//! Read-only: `project:open` is refused, pull requests are not read (an empty snapshot). The composer's writes are
//! kept in a [`Recorder`] and never reach the daemon; files and skills come back empty, and models are this computer's
//! `agent:models`, read with the recent Projects.

use std::sync::Arc;

use anyhow::anyhow;

use super::driver::Live;
use crate::data::{Action, AgentModels, NewChatRequest, OutgoingMessage, Recorder, Skill};
use crate::data::{
    ChatId, ChatRuns, ComputerId, ComputersSnapshot, DataFuture, DataSource, LOCAL, MessagePage, OpenProject, PageRequest, Project,
    PullRequestSnapshot, ScopeKey, StateRead, StateStamp, UsageSnapshot, ready,
};

/// What the sidebar calls this computer while `computers:list` has not answered (the vault is locked).
pub const THIS_COMPUTER: &str = "This computer";

/// The live [`DataSource`] over a [`Live`] connection.
#[derive(Clone)]
pub struct LiveSource {
    live: Arc<Live>,
    recorder: Recorder,
}

impl LiveSource {
    pub fn new(live: Arc<Live>) -> LiveSource {
        LiveSource { live, recorder: Recorder::default() }
    }

    pub fn live(&self) -> &Arc<Live> {
        &self.live
    }

    /// The composer's writes this window kept instead of sending them.
    pub fn recorder(&self) -> &Recorder {
        &self.recorder
    }

    fn projects(&self, computer: &str) -> Vec<Project> {
        self.live.store.read(|reducer| {
            if computer == LOCAL {
                reducer.local_projects()
            } else {
                reducer.remote.get(computer).map(|remote| remote.projects.clone()).unwrap_or_default()
            }
        })
    }

    fn open(&self, project: Project) -> Option<OpenProject> {
        let read = self.live.store.read(|reducer| reducer.state_of(project.scope().as_str()))?;
        Some(OpenProject { project, state: Some(read.state), stamp: read.stamp })
    }
}

impl DataSource for LiveSource {
    fn computers(&self) -> DataFuture<ComputersSnapshot> {
        let mut snapshot = self.live.store.read(|reducer| reducer.computers.clone());
        if snapshot.this_mac.is_empty() {
            snapshot.this_mac = THIS_COMPUTER.into();
        }
        ready(Ok(snapshot))
    }

    fn recent_projects(&self, computer: ComputerId) -> DataFuture<Vec<Project>> {
        ready(Ok(self.projects(&computer)))
    }

    fn current_project(&self) -> DataFuture<Option<OpenProject>> {
        let projects = self.projects(LOCAL);
        ready(Ok(projects.into_iter().filter(|project| !project.hidden).find_map(|project| self.open(project))))
    }

    fn open_project(&self, _computer: ComputerId, folder: Arc<str>) -> DataFuture<OpenProject> {
        ready(Err(anyhow!("{folder}: this window reads Milagre's daemon and opens no Projects")))
    }

    fn read_project(&self, computer: ComputerId, path: Arc<str>, with_state: bool) -> DataFuture<OpenProject> {
        let project = self.projects(&computer).into_iter().find(|project| project.path == path);
        let Some(project) = project else { return ready(Err(anyhow!("{path} is not open on {computer}"))) };
        let open = self.open(project.clone()).unwrap_or(OpenProject { project, state: None, stamp: StateStamp::default() });
        ready(Ok(if with_state { open } else { OpenProject { state: None, ..open } }))
    }

    fn read_state(&self, scope: ScopeKey) -> DataFuture<StateRead> {
        let read = self.live.store.read(|reducer| reducer.state_of(scope.as_str()));
        ready(read.ok_or_else(|| anyhow!("{} has no state yet", scope.as_str())))
    }

    fn chat_runs(&self, computer: ComputerId) -> DataFuture<ChatRuns> {
        ready(Ok(self.live.store.read(|reducer| reducer.runs_of(&computer))))
    }

    fn chat_messages(&self, scope: ScopeKey, chat: ChatId, page: PageRequest) -> DataFuture<MessagePage> {
        let key = scope.chat_key(chat);
        if page.before.is_some() {
            return ready(Err(anyhow!("{key}: earlier pages load through Live::earlier")));
        }
        let (held, reading) = self
            .live
            .store
            .read(|reducer| (reducer.window(&key).map(|window| window.page()), reducer.windows.reader() == Some(key.as_str())));
        if held.is_none() || !reading {
            self.live.open(Some(&key));
        }
        ready(held.ok_or_else(|| anyhow!("{key}: its messages are loading")))
    }

    fn pull_requests(&self, _scope: ScopeKey) -> DataFuture<PullRequestSnapshot> {
        ready(Ok(PullRequestSnapshot::default()))
    }

    fn cached_usage(&self, computer: ComputerId) -> DataFuture<UsageSnapshot> {
        let usage = if &*computer == LOCAL { self.live.store.read(|reducer| reducer.usage.clone()) } else { UsageSnapshot::default() };
        ready(Ok(usage))
    }

    fn project_files(&self, _scope: ScopeKey) -> DataFuture<Vec<Arc<str>>> {
        ready(Ok(Vec::new()))
    }

    fn skills(&self, _scope: ScopeKey) -> DataFuture<Vec<Skill>> {
        ready(Ok(Vec::new()))
    }

    fn draft(&self, chat_key: Arc<str>) -> DataFuture<Option<Arc<str>>> {
        ready(Ok(self.recorder.draft(&chat_key)))
    }

    fn save_draft(&self, chat_key: Arc<str>, text: Arc<str>) -> DataFuture<()> {
        self.recorder.save_draft(&chat_key, text);
        ready(Ok(()))
    }

    fn send_message(&self, scope: ScopeKey, chat: ChatId, message: OutgoingMessage) -> DataFuture<()> {
        self.recorder.record(Action::Send { scope, chat, message });
        ready(Ok(()))
    }

    fn start_chat(&self, request: NewChatRequest) -> DataFuture<()> {
        self.recorder.record(Action::StartChat(request));
        ready(Ok(()))
    }

    fn interrupt(&self, scope: ScopeKey, chat: ChatId) -> DataFuture<()> {
        self.recorder.record(Action::Interrupt { scope, chat });
        ready(Ok(()))
    }

    fn send_queued_now(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::SendQueuedNow { scope, chat, id });
        ready(Ok(()))
    }

    fn remove_queued(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::RemoveQueued { scope, chat, id });
        ready(Ok(()))
    }

    fn models(&self, scope: ScopeKey) -> DataFuture<AgentModels> {
        let models = if scope.computer() == LOCAL { self.live.store.read(|reducer| reducer.models.clone()) } else { AgentModels::new() };
        ready(Ok(models))
    }

    fn write(&self, action: Action) -> DataFuture<()> {
        self.recorder.record(action);
        ready(Ok(()))
    }
}
