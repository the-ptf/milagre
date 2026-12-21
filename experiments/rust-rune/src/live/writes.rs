//! The live source's writes, each the daemon command main's desktop sends for it, with the same arguments:
//!
//! - The composer ([`composer`]): `chat:send` (`ChatSendRequest`, as `App.tsx`'s `executeSend` builds it, `compact`
//!   and `prAction` included), a new Chat (`worktree:create` first for a new Worktree, then `chat:send` to the Chat it
//!   made), `agent:interrupt`, `chat:queue-send`, `chat:queue-remove`, and Restore Chat as `chat:patch {archived:
//!   false}`. A side question (`chat:btw`) is a call the composer waits on, not a write.
//! - The Chat column ([`chat`]): `agent:respond-permission`, `agent:answer-question`, `subagent:stop`,
//!   `advisor:stop`, `advisor:create`, `subchat:create`, `chat:archive-subagent`, `chat:fork`, and a checkpoint
//!   restored as the Undo panel does it (`checkpoint:preview`, then `checkpoint:restore` with every file that has no
//!   conflict).
//! - The sidebar ([`host`]): `chat:patch`, `chat:detach`, `chat:reload`, `chat:fork`, `project:set-hidden`,
//!   `project:forget`, `canvas:link-*`, `linked:grant`, `chat:git-note`, and a deletion as `runArchive` with the
//!   `HIDE_ONLY` plan runs it ([`Archives`]): the turn stopped, the Chat hidden at once, `chat:delete` after the six
//!   seconds Undo holds it back.
//!
//! Every write starts at once ([`Commands::send`]) on the Chat's computer.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Map, Value, json};

use super::calls::{Commands, WRITES, client_message_id, started};
use crate::data::{
    Action, ActionReply, ChatAction, ChatId, ChatPatch, DataFuture, Delivery, GithubIssueStart, HostWrite, Isolation, LinkEnd,
    NewChatRequest, OutgoingMessage, PermissionMode, ScopeKey, SentAnswer, WorktreeId, ready, then,
};
use crate::logic::identity::scopes::computer_of_key;

/// How long a deleted Chat waits for Undo before `chat:delete` (`DELETE_UNDO_MS`).
pub const DELETE_UNDO: Duration = Duration::from_millis(6000);

/// Settings › Chat's reply style, which every send carries (`runChoices`' `style`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Style {
    pub concise: bool,
}

impl Default for Style {
    fn default() -> Self {
        Style { concise: true }
    }
}

/// What a write needs to know about the window's data.
pub trait Context: Send + Sync {
    /// The Worktree a Chat works in.
    fn worktree(&self, scope: &str, chat: ChatId) -> Option<WorktreeId>;
    /// The Worktree a new Chat in This checkout works in: the Project's own folder.
    fn checkout(&self, scope: &str) -> Option<WorktreeId>;
    fn worktree_at(&self, _computer: &str, _folder: &str) -> Option<(String, WorktreeId)> {
        None
    }
    fn style(&self) -> Style;
    /// A turn streams in the Chat.
    fn running(&self, chat_key: &str) -> bool;
    /// The provider and model a message the window sends for the user (Link and ask) runs on; an empty model leaves
    /// the Chat's own.
    fn model(&self, scope: &str, chat: ChatId) -> (Arc<str>, Arc<str>);
    /// Settings › Chat's default permission mode.
    fn permission(&self) -> PermissionMode;
    /// The Angelo task a Chat runs, when it isn't Angelo's own assistant Chat (`queuedChat`'s `taskId`).
    fn task_of(&self, _scope: &str, _chat: ChatId) -> Option<Arc<str>> {
        None
    }
}

/// `<scope>#<id>` split.
pub fn split_key(key: &str) -> Option<(&str, ChatId)> {
    let (scope, id) = key.rsplit_once('#')?;
    Some((scope, id.parse().ok()?))
}

/// The daemon the writes go to.
pub type Calls = Arc<dyn Commands>;

fn send(commands: &Calls, key: &str, method: &str, args: Value) -> DataFuture<Value> {
    commands.send(WRITES, computer_of_key(key), method, args)
}

fn done(future: DataFuture<Value>) -> DataFuture<ActionReply> {
    then(future, |_| Ok(ActionReply::default()))
}

/// `executeSend`'s words for a message that didn't go.
pub const NOT_SENT: &str = "Could not send the message";
/// `executeSend`'s words for a new Worktree the host didn't make.
pub const NO_WORKTREE: &str = "Could not create the worktree";

/// `what`, then the host's own words (`ipcErrorMessage`).
pub fn failed(what: &str, error: &anyhow::Error) -> anyhow::Error {
    let said = match error.downcast_ref::<milagre_daemon_client::Error>() {
        Some(milagre_daemon_client::Error::Remote { message, .. }) => message.clone(),
        _ => error.root_cause().to_string(),
    };
    anyhow::anyhow!("{what}: {}", crate::logic::activity::send_retry::ipc_error_message(&said))
}

/// `future` with a failure in `executeSend`'s words.
pub fn worded<T: Send + 'static>(future: DataFuture<T>, what: &'static str) -> DataFuture<T> {
    Box::pin(async move { future.await.map_err(|error| failed(what, &error)) })
}

fn bad_key<T: Send + 'static>(key: &str) -> DataFuture<T> {
    ready(Err(anyhow::anyhow!("{key} is not a Chat.")))
}

fn mode(permission: PermissionMode) -> &'static str {
    match permission {
        PermissionMode::Ask => "ask",
        PermissionMode::Auto => "auto",
        PermissionMode::Full => "full",
    }
}

/// `attachmentPrompt`: what the agent is sent, the attached files listed under the body.
pub fn attachment_prompt(body: &str, files: &[Arc<str>]) -> String {
    if files.is_empty() {
        return if body.is_empty() { "Describe the attached images.".into() } else { body.to_owned() };
    }
    let body = if body.is_empty() { "Please review the attached files." } else { body };
    let list: Vec<&str> = files.iter().map(AsRef::as_ref).collect();
    format!("{body}\n\nAttached files:\n{}", list.join("\n"))
}

/// The `ChatSendRequest` for `message` to `chat` (`None`: a new Chat) in `worktree` of `project`.
pub fn send_request(project: &str, chat: Option<ChatId>, worktree: WorktreeId, message: &OutgoingMessage, style: Style) -> Value {
    let images: Vec<Value> = message
        .images
        .iter()
        .filter_map(|image| {
            let path = image.path.as_deref()?;
            Some(json!({ "id": format!("image-{}", image.index), "name": image.name.as_ref(), "path": path }))
        })
        .collect();
    let files: Vec<&str> = message.files.iter().map(AsRef::as_ref).collect();
    let mut request = json!({
        "projectPath": project,
        "clientMessageId": client_message_id(),
        "sessionId": chat,
        "worktreeId": worktree,
        "body": message.body.as_ref(),
        "images": images,
        "files": files,
        "prompt": attachment_prompt(&message.body, &message.files),
        "provider": message.provider.as_ref(),
        "model": message.model.as_ref(),
        "permissionMode": mode(message.permission),
        "ultracode": message.ultracode,
        "fastMode": message.fast_mode,
        "replies": if style.concise { "concise" } else { "normal" },
    });
    if let Some(effort) = &message.effort {
        request["effort"] = json!(effort.as_ref());
    }
    if message.delivery == Delivery::Queue {
        request["delivery"] = json!("queue");
    }
    request
}

fn merged(mut request: Value, extra: Value) -> Value {
    if let (Some(request), Value::Object(extra)) = (request.as_object_mut(), extra) {
        request.extend(extra);
    }
    request
}

fn chat_send(
    commands: &Calls,
    at: &dyn Context,
    scope: &ScopeKey,
    chat: ChatId,
    message: &OutgoingMessage,
    extra: Value,
) -> DataFuture<Value> {
    let link = crate::logic::identity::scopes::link_id_of(scope.as_str()).map(str::to_owned);
    let worktree = match (&link, at.worktree(scope.as_str(), chat)) {
        (Some(_), _) => 0,
        (None, Some(worktree)) => worktree,
        (None, None) => return ready(Err(anyhow::anyhow!("{NOT_SENT}: {} isn't loaded yet.", scope.chat_key(chat)))),
    };
    let (owner, style) = (scope.as_str().to_owned(), at.style());
    let method = if link.is_some() { "link:send" } else { "chat:send" };
    let task = at.task_of(scope.as_str(), chat).filter(|_| link.is_none());
    let extra = match &task {
        Some(task) => merged(extra, json!({ "expectedTaskId": task.as_ref() })),
        None => extra,
    };
    let checked = task.map(|task| (chat, task.to_string()));
    super::uploads::send_to_task_after_uploads(commands, scope.as_str(), checked, message.clone(), method, move |message| {
        let mut request = merged(send_request(&owner, Some(chat), worktree, message, style), extra);
        if let (Some(link), Some(fields)) = (link, request.as_object_mut()) {
            fields.remove("projectPath");
            fields.remove("worktreeId");
            fields.insert("linkId".into(), json!(link));
        }
        json!([request])
    })
}

/// One composer write.
pub fn composer(commands: &Calls, at: &dyn Context, action: Action) -> DataFuture<ActionReply> {
    match action {
        Action::Send { scope, chat, message } => done(chat_send(commands, at, &scope, chat, &message, json!({}))),
        Action::Compact { scope, chat, message } => done(chat_send(commands, at, &scope, chat, &message, json!({ "compact": true }))),
        Action::PrAction { scope, chat, message, pr } => {
            let extra =
                json!({ "prompt": pr.prompt.as_ref(), "prAction": { "action": pr.action.as_ref(), "pr": pr.pr, "url": pr.url.as_ref() } });
            done(chat_send(commands, at, &scope, chat, &message, extra))
        }
        Action::StartChat(request) => {
            then(start_chat(commands, at, request), |key| Ok(ActionReply { chat_key: key, ..ActionReply::default() }))
        }
        Action::Interrupt { scope, chat } => done(interrupt(commands, &scope.chat_key(chat))),
        Action::SendQueuedNow { scope, chat, id } => {
            let key = scope.chat_key(chat);
            done(send(commands, &key, "chat:queue-send", json!([key, id.as_ref()])))
        }
        Action::RemoveQueued { scope, chat, id } => {
            let key = scope.chat_key(chat);
            done(send(commands, &key, "chat:queue-remove", json!([key, id.as_ref()])))
        }
        Action::Restore { scope, chat } => done(patch(commands, &scope.chat_key(chat), json!({ "archived": false }))),
    }
}

/// `agent:interrupt [chatKey]`.
pub fn interrupt(commands: &Calls, key: &str) -> DataFuture<Value> {
    send(commands, key, "agent:interrupt", json!([key]))
}

fn patch(commands: &Calls, key: &str, patch: Value) -> DataFuture<Value> {
    let Some((scope, id)) = split_key(key) else { return bad_key(key) };
    send(commands, key, "chat:patch", json!([scope, id, patch]))
}

/// The `worktree:create` request a new Chat in its own Worktree sends first (`issueWorktreeFields`: a GitHub issue
/// names its branch).
pub fn worktree_request(project: &str, prompt: &str, issue: Option<&GithubIssueStart>) -> Value {
    let mut request = json!({ "projectPath": project, "useProjectBase": true, "prompt": prompt });
    if let Some(issue) = issue {
        request["githubIssue"] = json!({ "repo": issue.repo.as_ref(), "number": issue.number });
    }
    request
}

/// `issueSendFields`: the first message's `githubIssue`, which has the host read the issue and write the body, prompt
/// and card itself.
pub fn issue_send_fields(issue: Option<&GithubIssueStart>) -> Value {
    let Some(issue) = issue else { return json!({}) };
    let mut fields = json!({ "repo": issue.repo.as_ref(), "number": issue.number });
    if let Some(note) = issue.note.as_deref().map(str::trim).filter(|note| !note.is_empty()) {
        fields["note"] = json!(note);
    }
    json!({ "githubIssue": fields })
}

/// The Chat `worktree:create` made for its Worktree (`sessionForWorktree`).
pub fn session_for_worktree(created: &Value) -> Option<(ChatId, WorktreeId)> {
    let worktree = created["worktreeId"].as_u64()?;
    let sessions = created["project"]["state"]["sessions"].as_object()?;
    let session = sessions.values().find(|s| s["worktree_id"].as_u64() == Some(worktree))?;
    Some((session["id"].as_u64()?, worktree))
}

/// A new Chat's first message, in This checkout or a new Worktree; answers the new Chat's key when the host names it.
pub fn start_chat(commands: &Calls, at: &dyn Context, request: NewChatRequest) -> DataFuture<Option<String>> {
    if let Some(link) = crate::logic::identity::scopes::link_id_of(&request.project).map(str::to_owned) {
        return link_start_chat(commands, at, request, link);
    }
    let selected = ScopeKey::project(&request.computer, &request.project);
    let worktree = at.worktree_at(&request.computer, &request.project);
    let scope = worktree.as_ref().map_or_else(|| selected.clone(), |(scope, _)| ScopeKey(scope.as_str().into()));
    let style = at.style();
    let message = request.message;
    let issue = request.github_issue;
    match (request.isolation, &issue) {
        (Isolation::Local, None) => {
            let Some(worktree) = request.checkout.or(worktree.map(|(_, id)| id)).or_else(|| at.checkout(scope.as_str())) else {
                return ready(Err(anyhow::anyhow!("{NOT_SENT}: {} isn't loaded yet.", request.project)));
            };
            let owner = scope.as_str().to_owned();
            let sent = super::uploads::send_after_uploads(commands, scope.as_str(), message, "chat:send", move |message| {
                json!([send_request(&owner, None, worktree, message, style)])
            });
            then(sent, move |receipt| Ok(receipt["sessionId"].as_u64().map(|id| scope.chat_key(id))))
        }
        _ => {
            let commands = commands.clone();
            started(Box::pin(async move {
                let message = if super::uploads::needed(scope.as_str(), &message) {
                    super::uploads::prepare(&commands, scope.as_str(), message)
                        .await
                        .map_err(|error| failed(super::uploads::NOT_UPLOADED, &error))?
                } else {
                    message
                };
                let made = worktree_request(scope.as_str(), &message.body, issue.as_ref());
                let created = commands
                    .request(WRITES, scope.computer(), "worktree:create", json!([made]))
                    .await
                    .map_err(|error| failed(NO_WORKTREE, &error))?;
                let (chat, worktree) =
                    session_for_worktree(&created).ok_or_else(|| anyhow::anyhow!("The new worktree has no Chat: nothing was sent."))?;
                let body = merged(send_request(scope.as_str(), Some(chat), worktree, &message, style), issue_send_fields(issue.as_ref()));
                commands.request(WRITES, scope.computer(), "chat:send", json!([body])).await.map_err(|error| failed(NOT_SENT, &error))?;
                Ok(Some(scope.chat_key(chat)))
            }))
        }
    }
}

/// A Link's new Chat: `link:send` without a Chat id.
fn link_start_chat(commands: &Calls, at: &dyn Context, request: NewChatRequest, link: String) -> DataFuture<Option<String>> {
    let scope = ScopeKey(request.project.as_ref().into());
    let (owner, style) = (scope.as_str().to_owned(), at.style());
    let sent = super::uploads::send_after_uploads(commands, scope.as_str(), request.message, "link:send", move |message| {
        let mut body = send_request(&owner, None, 0, message, style);
        if let Some(fields) = body.as_object_mut() {
            fields.remove("projectPath");
            fields.remove("worktreeId");
            fields.insert("linkId".into(), json!(link));
        }
        json!([body])
    });
    then(sent, move |receipt| Ok(receipt["sessionId"].as_u64().map(|id| scope.chat_key(id))))
}

fn decision(answer: SentAnswer) -> Option<&'static str> {
    match answer {
        SentAnswer::Allow => Some("allow"),
        SentAnswer::AllowForChat => Some("allow-for-chat"),
        SentAnswer::Deny => Some("deny"),
        SentAnswer::Answered | SentAnswer::Dismissed => None,
    }
}

fn with_provider(mut request: Value, provider: Option<crate::data::Provider>) -> Value {
    if let Some(provider) = provider {
        request["provider"] = json!(provider.id());
    }
    request
}

/// One Chat column write.
pub fn chat(commands: &Calls, action: ChatAction) -> DataFuture<ActionReply> {
    match action {
        ChatAction::RespondPermission { chat, request_id, answer } => {
            let Some(decision) = decision(answer) else { return ready(Err(anyhow::anyhow!("That isn't an answer to a permission."))) };
            let request = json!({ "chatId": chat, "requestId": request_id.as_ref(), "decision": decision });
            done(send(commands, &chat, "agent:respond-permission", json!([request])))
        }
        ChatAction::AnswerQuestion { chat, request_id, answers } => {
            let answers = answers.map(|answers| {
                let map: Map<String, Value> = answers
                    .into_iter()
                    .map(|(id, labels)| (id.to_string(), json!(labels.iter().map(AsRef::as_ref).collect::<Vec<&str>>())))
                    .collect();
                Value::Object(map)
            });
            let request = json!({ "chatId": chat, "requestId": request_id.as_ref(), "answers": answers });
            done(send(commands, &chat, "agent:answer-question", json!([request])))
        }
        ChatAction::Interrupt { chat } => done(interrupt(commands, &chat)),
        ChatAction::StopSubagent { chat, id, session } => {
            then(send(commands, &chat, "subagent:stop", json!([chat, id.as_ref(), session])), |answer| {
                Ok(ActionReply { requires_session_stop: answer["requiresSessionStop"] == true, ..ActionReply::default() })
            })
        }
        ChatAction::StopAdvisor { chat, id } => done(send(commands, &chat, "advisor:stop", json!([chat, id.as_ref()]))),
        ChatAction::ArchiveSubagent { chat, id } => {
            let Some((scope, session)) = split_key(&chat) else { return bad_key(&chat) };
            done(send(commands, &chat, "chat:archive-subagent", json!([scope, session, id.as_ref(), true])))
        }
        ChatAction::CreateSubchat { parent, body, provider } => {
            let request = with_provider(json!({ "body": body.as_ref() }), provider);
            then(send(commands, &parent, "subchat:create", json!([parent, request])), |answer| {
                Ok(ActionReply { chat_key: answer["chatKey"].as_str().map(str::to_owned), ..ActionReply::default() })
            })
        }
        ChatAction::CreateAdvisor { chat, prompt, provider } => {
            let request = with_provider(json!({ "prompt": prompt.as_ref() }), provider);
            done(send(commands, &chat, "advisor:create", json!([chat, request])))
        }
        ChatAction::RestoreCheckpoint { chat, checkpoint } => done(restore_checkpoint(commands, chat, checkpoint.to_string())),
        ChatAction::ForkChat { chat, message } => {
            let Some((scope, session)) = split_key(&chat) else { return bad_key(&chat) };
            let scope = scope.to_owned();
            then(send(commands, &chat, "chat:fork", json!([scope, session, { "messageId": message }])), move |answer| {
                Ok(ActionReply { chat_key: forked(&scope, &answer), ..ActionReply::default() })
            })
        }
    }
}

fn forked(scope: &str, answer: &Value) -> Option<String> {
    answer["chatKey"].as_str().map(str::to_owned).or_else(|| answer["sessionId"].as_u64().map(|id| format!("{scope}#{id}")))
}

/// The decisions the Undo panel starts with: every file without a conflict restored, the others kept.
pub fn decisions(preview: &Value) -> Value {
    let files = preview["files"].as_array().map(Vec::as_slice).unwrap_or_default();
    let map: Map<String, Value> = files
        .iter()
        .filter_map(|file| Some((file["key"].as_str()?.to_owned(), json!(if file["conflict"] == true { "keep" } else { "restore" }))))
        .collect();
    Value::Object(map)
}

/// `checkpoint:preview [{chatId, id}]`, then `checkpoint:restore [{chatId, token, decisions, approved: true}]`.
pub fn restore_checkpoint(commands: &Calls, chat: String, checkpoint: String) -> DataFuture<Value> {
    let commands = commands.clone();
    started(Box::pin(async move {
        let computer = computer_of_key(&chat).to_owned();
        let asked = json!([{ "chatId": chat, "id": checkpoint }]);
        let preview = commands.request(WRITES, &computer, "checkpoint:preview", asked).await?;
        let token = preview["token"].as_str().ok_or_else(|| anyhow::anyhow!("The checkpoint can't be restored now."))?;
        let request = json!({ "chatId": chat, "token": token, "decisions": decisions(&preview), "approved": true });
        commands.request(WRITES, &computer, "checkpoint:restore", json!([request])).await
    }))
}

fn end(end: &LinkEnd) -> Value {
    match &end.worktree_path {
        Some(path) => json!({ "projectId": end.project_id, "worktreePath": path }),
        None => json!({ "projectId": end.project_id }),
    }
}

fn chat_patch(patch: &ChatPatch) -> Value {
    match patch {
        ChatPatch::Title(title) => json!({ "title": title }),
        ChatPatch::Unread(unread) => json!({ "unread": unread }),
        ChatPatch::DoneAt(at) => json!({ "done": at.is_some() }),
        ChatPatch::SnoozedUntil(until) => json!({ "snoozed_until": until.map_or(Value::Bool(false), Value::from) }),
        ChatPatch::Detach => Value::Null,
    }
}

fn ask(commands: &Calls, at: &dyn Context, chat: &str, body: String, prompt: String) -> DataFuture<Value> {
    let Some((scope, id)) = split_key(chat) else { return bad_key(chat) };
    let Some(worktree) = at.worktree(scope, id) else { return ready(Err(anyhow::anyhow!("That chat is no longer in its Project."))) };
    let (provider, model) = at.model(scope, id);
    let message = OutgoingMessage {
        body: body.into(),
        files: Vec::new(),
        images: Vec::new(),
        provider,
        model,
        effort: None,
        fast_mode: false,
        ultracode: false,
        permission: at.permission(),
        delivery: Delivery::Now,
    };
    let mut request = send_request(scope, Some(id), worktree, &message, at.style());
    request["prompt"] = json!(prompt);
    if message.model.is_empty()
        && let Some(request) = request.as_object_mut()
    {
        request.remove("model");
    }
    send(commands, chat, "chat:send", json!([request]))
}

/// One sidebar write. Device-local ones (pins, row fields, open families, hidden computers) and the ones the window
/// opens a view for answer at once.
pub fn host(commands: &Calls, at: &dyn Context, archives: &Archives, write: HostWrite) -> DataFuture<ActionReply> {
    match write {
        HostWrite::PatchChat { chat, patch: ChatPatch::Detach } => {
            let Some((scope, id)) = split_key(&chat) else { return bad_key(&chat) };
            done(send(commands, &chat, "chat:detach", json!([scope, id])))
        }
        HostWrite::PatchChat { chat, patch: change } => done(patch(commands, &chat, chat_patch(&change))),
        HostWrite::ReloadChat { chat } => done(send(commands, &chat, "chat:reload", json!([chat]))),
        HostWrite::ForkChat { chat } => {
            let Some((scope, id)) = split_key(&chat) else { return bad_key(&chat) };
            let scope = scope.to_owned();
            then(send(commands, &chat, "chat:fork", json!([scope, id])), move |answer| {
                Ok(ActionReply { chat_key: forked(&scope, &answer), ..ActionReply::default() })
            })
        }
        HostWrite::ArchiveChat { chat } => done(archives.archive(commands, &chat, at.running(&chat))),
        HostWrite::UnarchiveChat { chat } => done(archives.undo(commands, &chat)),
        HostWrite::SetProjectHidden { scope, hidden } => done(send(commands, &scope, "project:set-hidden", json!([scope, hidden]))),
        HostWrite::RemoveProject { scope } => done(send(commands, &scope, "project:forget", json!([scope]))),
        HostWrite::AddLink { a, b } => done(send(commands, "", "canvas:link-add", json!([end(&a), end(&b)]))),
        HostWrite::RemoveLink { id } => done(send(commands, "", "canvas:link-remove", json!([id]))),
        HostWrite::RestoreLink { link } => {
            let raw = json!({ "id": link.id, "a": end(&link.a), "b": end(&link.b) });
            done(send(commands, "", "canvas:link-restore", json!([raw])))
        }
        HostWrite::GrantDelegations { chat, link } => done(send(commands, "", "linked:grant", json!([chat, link]))),
        HostWrite::GitNote { chat, body } => done(send(commands, &chat, "chat:git-note", json!([chat, body]))),
        HostWrite::RetrySave { scope } => done(send(commands, &scope, "scope:retry-save", json!([scope]))),
        HostWrite::AskChat { chat, body, prompt } => done(ask(commands, at, &chat, body, prompt)),
        HostWrite::Pin { .. }
        | HostWrite::SetComputerHidden { .. }
        | HostWrite::SetRowField { .. }
        | HostWrite::SetFamilyOpen { .. }
        | HostWrite::AddProject
        | HostWrite::NewChat
        | HostWrite::NewChatIn { .. }
        | HostWrite::AddComputer => ready(Ok(ActionReply::default())),
    }
}

/// Runs a task after a delay: [`rune::task::spawn_after`] in the window, by hand in tests.
pub type Schedule = Arc<dyn Fn(Duration, Box<dyn FnOnce() + Send>) + Send + Sync>;

/// The window's schedule.
pub fn after() -> Schedule {
    Arc::new(|delay, task| {
        let _ = rune::task::spawn_after("milagre-live-undo", delay, task);
    })
}

/// Deletions waiting out their Undo, by Chat key.
pub struct Archives {
    schedule: Schedule,
    next: AtomicU64,
    waiting: Arc<Mutex<HashMap<String, u64>>>,
}

impl Archives {
    pub fn new(schedule: Schedule) -> Archives {
        Archives { schedule, next: AtomicU64::new(1), waiting: Arc::default() }
    }

    /// Stops the turn when one runs, hides the Chat, and deletes it once [`DELETE_UNDO`] passes without an Undo.
    pub fn archive(&self, commands: &Calls, chat: &str, running: bool) -> DataFuture<Value> {
        let Some((scope, id)) = split_key(chat) else { return bad_key(chat) };
        let token = self.next.fetch_add(1, Ordering::Relaxed);
        self.waiting.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(chat.to_owned(), token);
        if running {
            drop(interrupt(commands, chat));
        }
        let hidden = patch(commands, chat, json!({ "archived": true, "unread": false }));
        let (waiting, later, key, scope) = (self.waiting.clone(), commands.clone(), chat.to_owned(), scope.to_owned());
        (self.schedule)(
            DELETE_UNDO,
            Box::new(move || {
                let current = {
                    let mut waiting = waiting.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    let current = waiting.get(&key) == Some(&token);
                    if current {
                        waiting.remove(&key);
                    }
                    current
                };
                if current {
                    drop(send(&later, &key, "chat:delete", json!([scope, id])));
                }
            }),
        );
        hidden
    }

    /// Calls off a deletion still waiting and shows the Chat again.
    pub fn undo(&self, commands: &Calls, chat: &str) -> DataFuture<Value> {
        self.waiting.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(chat);
        patch(commands, chat, json!({ "archived": false }))
    }

    /// Whether a deletion of `chat` waits for its Undo.
    pub fn waiting(&self, chat: &str) -> bool {
        self.waiting.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).contains_key(chat)
    }
}
