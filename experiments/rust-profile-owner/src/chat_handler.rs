//! Multi-Project ChatHost composition. The profile mutex is the actor: commands and ticks acquire it
//! inside the wire publication transaction, so state, runs and events have one ordering.
use super::*;
use milagre_owner_store::{
    agent_runs::project_of_key,
    chat_host::{Notice, Provider},
};
use milagre_owner_wire::{EventSink, Publication, StateNumber};

/// A state's number, and the numbered state before it.
pub(super) struct Numbered {
    pub(super) version: u64,
    previous: Option<(u64, Arc<Value>)>,
}

impl Numbered {
    pub(super) fn published<'a>(&'a self, epoch: &'a str) -> StateNumber<'a> {
        StateNumber {
            version: self.version,
            epoch,
            previous: self
                .previous
                .as_ref()
                .map(|(base, state)| (*base, &**state)),
        }
    }
}

impl Profile {
    pub(super) fn refresh_chat_views(core: &mut Core) {
        core.views.retain(|_, context| context.is_connected());
        core.host.focused_chats = core
            .views
            .values()
            .filter_map(|context| {
                let view = context.view();
                view.focused.then_some(view.chat_id).flatten()
            })
            .collect();
    }

    pub(super) fn check_chat_projects(core: &mut Core) {
        Self::refresh_chat_views(core);
        for path in core.order.clone() {
            if core.host.is_project_ready(&path) {
                let _ = core.host.require_project_ready(&path);
            }
        }
    }

    pub(super) fn chat_runs(core: &mut Core) -> Value {
        Self::check_chat_projects(core);
        let runs: Map<String, Value> = core
            .host
            .runs()
            .iter()
            .filter(|(chat, _)| core.host.is_project_ready(Path::new(project_of_key(chat))))
            .map(|(chat, run)| (chat.clone(), run.clone()))
            .collect();
        json!({"runs":runs,"seq":core.run_seq})
    }

    pub(crate) fn set_title_model(&self, model: Arc<dyn super::TitleModel>) {
        let _ = self.titles.model.set(model);
    }

    pub(crate) fn register_providers(
        &self,
        providers: Vec<Box<dyn Provider>>,
        identities: Arc<dyn crate::accounts::Identities>,
    ) {
        let mut core = locked(&self.core);
        core.chats_enabled = !providers.is_empty();
        core.accounts = crate::accounts::Accounts::new(identities);
        if core.chats_enabled {
            core.host.native_turns = true;
            let defaults = self.turn_defaults.clone();
            core.host
                .set_before_send(Box::new(move |request| locked(&defaults).complete(request)));
            let gates = core.sessions.gates();
            core.host.set_before_task(self.checkpoint_hook(gates));
            core.host.set_turn_ended(self.checkpoint_turn_ended());
        }
        for provider in providers {
            let provider = core.sessions.wrap(provider);
            core.host.register(provider);
        }
    }

    pub(super) fn admit_chat_project(&self, core: &mut Core, path: &str) -> Result<(), RpcError> {
        let key = Path::new(path);
        if !core.loaded.contains_key(key) {
            return Err(failed("Open the project before sending to its chats."));
        }
        if core.host.is_project_ready(key) {
            return core.host.require_project_ready(key).map_err(store);
        }
        if core.chat_admitted.contains(key) {
            return core.host.open_project(key).map_err(store);
        }
        let state = self.state(core, key, path)?;
        if let Some(owner) = core.loaded.get_mut(key).unwrap().unsaved.take() {
            if let Err(refusal) = core
                .host
                .states
                .adopt_unsaved(owner, ProjectState::from_value(&state))
            {
                let (owner, error) = *refusal;
                core.loaded.get_mut(key).unwrap().unsaved = Some(owner);
                return Err(store(error));
            }
        } else {
            core.host.states.assert_owned(key).map_err(store)?;
            core.host
                .states
                .reconcile_read(key, ProjectState::from_value(&state))
                .map_err(store)?;
        }
        core.host.open_project(key).map_err(store)?;
        core.chat_admitted.insert(key.to_owned());
        if let Some(loaded) = core.loaded.get_mut(key) {
            loaded.unsummarized.clear();
        }
        Ok(())
    }

    pub(super) fn chat_command(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
        publication: &Publication<'_>,
    ) -> RpcResult {
        if matches!(method, "chat:send" | "chat:queue-send") {
            core.host.compact_window = core.settings.compact_window();
        }
        if method == "chat:send" {
            locked(&self.turn_defaults).remember(args.first().unwrap_or(&Value::Null));
            let path = args
                .first()
                .and_then(|v| v["projectPath"].as_str())
                .unwrap_or("");
            self.admit_chat_project(core, path)?;
        } else if matches!(
            method,
            "agent:interrupt" | "chat:queue-send" | "chat:queue-remove"
        ) {
            let chat = args
                .first()
                .and_then(Value::as_str)
                .ok_or_else(|| failed("Choose a Chat."))?;
            let path = Path::new(project_of_key(chat));
            if !core.loaded.contains_key(path) || !core.host.is_project_ready(path) {
                return Err(failed("Open the project before sending to its chats."));
            }
            core.host.require_project_ready(path).map_err(store)?;
        } else {
            let path = args.first().and_then(Value::as_str).unwrap_or("");
            let loaded = core
                .loaded
                .get(Path::new(path))
                .ok_or_else(|| failed("Open the Project before reading its messages."))?;
            if loaded.unsaved.is_some() {
                return match method {
                    "chat:send-status"
                        if args
                            .get(1)
                            .and_then(Value::as_str)
                            .is_some_and(|id| !id.is_empty()) =>
                    {
                        Ok(Value::Null)
                    }
                    "chat:send-status" => Err(store(StoreError::BadSendStatus)),
                    "chat:all-messages" => {
                        if args.get(1).is_some_and(|o| o["withState"] == true) {
                            Ok(
                                json!({"state":self.state(core, Path::new(path), path)?, "messages":[]}),
                            )
                        } else {
                            Ok(json!([]))
                        }
                    }
                    "chat:search" => Ok(json!([])),
                    "chat:subagent" => Err(failed("That subagent is no longer in this Chat.")),
                    _ => unreachable!(),
                };
            }
            core.host
                .states
                .assert_owned(Path::new(path))
                .map_err(store)?;
            return core.host.states.call(method, args).map_err(store);
        }
        let result = core.host.call(method, args).map_err(store);
        // Even a failed start can have a durably saved user message and turn-failed event.
        self.publish_chat_notices(core, publication)?;
        result
    }

    pub(super) fn publish_chat_notices(
        &self,
        core: &mut Core,
        publication: &Publication<'_>,
    ) -> Result<(), RpcError> {
        let emit = |channel: &str, payload, numbered: Option<&Numbered>| match numbered {
            Some(numbered) => {
                publication.emit_state(channel, payload, numbered.published(&self.epoch))
            }
            None => publication.emit(channel, payload),
        };
        self.publish_chat_notices_with(core, emit)?;
        if core.limits.observing() {
            self.observe_limits(core);
            self.publish_chat_notices_with(core, emit)?;
        }
        if core.naming.is_empty() {
            return Ok(());
        }
        self.name_chats(core);
        self.publish_chat_notices_with(core, emit)
    }

    fn publish_chat_notices_with(
        &self,
        core: &mut Core,
        mut emit: impl FnMut(&str, Value, Option<&Numbered>) -> Result<u64, RpcError>,
    ) -> Result<(), RpcError> {
        core.notices.extend(core.host.take_notices());
        core.state_events.extend(core.host.states.take_events());
        // A failed hydration/publication retains the front and all following notices. Commands and ticks
        // drain this queue before admitting more work, so repeated delivery failure cannot grow the queue.
        while let Some(notice) = core.notices.front().cloned() {
            match notice {
                Notice::Event {
                    chat,
                    event,
                    seq,
                    with_state,
                } => {
                    let path = Path::new(project_of_key(&chat));
                    if core.host.require_project_ready(path).is_err() {
                        core.notices.pop_front();
                        continue;
                    }
                    if jsjson::truthy(event.get("limitResumeAborted")) {
                        self.discard_aborted_checkpoint(&chat, &event);
                    } else {
                        self.diffs.observe(&chat, &event, now_ms());
                    }
                    let mut payload = json!({"chatId": chat, "event":event});
                    if let Some(seq) = seq {
                        payload["seq"] = json!(seq);
                    }
                    let mut numbered = None;
                    if with_state {
                        let state = core.host.states.whole_state(path).map_err(store)?;
                        numbered = Some(Self::numbered(core, path, &state));
                        payload["state"] = state;
                    }
                    emit("agent:event", payload, numbered.as_ref())?;
                    if let Some(seq) = seq {
                        core.run_seq = core.run_seq.max(seq);
                    }
                    self.note_limit(core, &chat, &event);
                }
                Notice::Broadcast { project } | Notice::ProjectReady { project } => {
                    if core.host.require_project_ready(&project).is_err() {
                        core.notices.pop_front();
                        continue;
                    }
                    let state = core.host.states.whole_state(&project).map_err(store)?;
                    let numbered = Self::numbered(core, &project, &state);
                    emit(
                        "project:state",
                        json!({"path":project,"state":state,"version":numbered.version,"epoch":self.epoch}),
                        Some(&numbered),
                    )?;
                }
                Notice::Failed { error, .. } | Notice::Gap { what: error, .. } => {
                    // No silent loss of a failed fold. A later read still checks ownership and persistence.
                    eprintln!("profile ChatHost: {error}");
                }
                Notice::LockStranded { why, .. } => eprintln!("profile ChatHost ownership: {why}"),
                Notice::NameChat { project, session } => core.naming.push((project, session)),
                Notice::AnswerSettled { answer, result, .. } => {
                    core.settled.answer(answer.0, &result);
                }
                Notice::ModeSettled { change, result, .. } => core.settled.mode(change.0, &result),
                _ => {}
            }
            core.notices.pop_front();
        }
        while let Some(event) = core.state_events.front().cloned() {
            use milagre_owner_store::states::Event;
            match event {
                Event::Persistence { project, .. } | Event::Unloaded { project } => {
                    if core.host.require_project_ready(&project).is_err() {
                        core.state_events.pop_front();
                        continue;
                    }
                    let state = core.host.states.whole_state(&project).map_err(store)?;
                    let numbered = Self::numbered(core, &project, &state);
                    emit(
                        "project:state",
                        json!({"path":project,"state":state,"version":numbered.version,"epoch":self.epoch}),
                        Some(&numbered),
                    )?;
                }
                Event::Saved { .. } | Event::SaveFailed { .. } => {}
            }
            core.state_events.pop_front();
        }
        Ok(())
    }

    /// `state`'s number: the next one when it differs from the state last numbered.
    pub(super) fn numbered(core: &mut Core, path: &Path, state: &Value) -> Numbered {
        let Some((held, version)) = core.versions.get_mut(path) else {
            core.versions
                .insert(path.to_owned(), (Arc::new(state.clone()), 1));
            return Numbered {
                version: 1,
                previous: None,
            };
        };
        let previous = Some((*version, held.clone()));
        if **held != *state {
            *held = Arc::new(state.clone());
            *version += 1;
        }
        Numbered {
            version: *version,
            previous,
        }
    }

    pub(crate) fn watch_chats(self: &Arc<Self>, events: EventSink) {
        if !locked(&self.core).chats_enabled {
            return;
        }
        let owner = Arc::downgrade(self);
        let _ = self.titles.owner.set(owner.clone());
        let _ = self.titles.events.set(events.clone());
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(20));
            let Some(owner) = owner.upgrade() else {
                break;
            };
            if locked(&owner.core).closed {
                break;
            }
            let result = events.transaction(|publication| {
                owner.check_owned()?;
                let mut core = locked(&owner.core);
                if core.closed {
                    return Ok(());
                }
                Self::check_chat_projects(&mut core);
                owner.publish_chat_notices(&mut core, publication)?;
                for error in core.host.tick(now_ms()) {
                    eprintln!("profile ChatHost tick: {error}");
                }
                owner.sweep_limits(&mut core);
                Self::forget_captures();
                owner.refresh_due_diffs(&mut core, now_ms());
                owner.publish_chat_notices(&mut core, publication)
            });
            if result
                .as_ref()
                .is_err_and(|error| error.code == "DAEMON_CLOSED")
            {
                break;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Profile with one open, ready Project (a Git repository with no Chats).
    fn opened() -> (tempfile::TempDir, Profile, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(temp.path()).unwrap().join("copy");
        let isolation = Isolation::create(&root, &crate::policy::owner_policy()).unwrap();
        let data = root.join("profile");
        let project = root.join("alpha");
        std::fs::create_dir(&data).unwrap();
        std::fs::create_dir_all(project.join(".milagre")).unwrap();
        std::fs::write(
            project.join(".milagre/coordination.json"),
            br#"{"next_id":1,"sessions":{},"worktrees":{},"messages":[]}"#,
        )
        .unwrap();
        let status = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&project)
            .status()
            .unwrap();
        assert!(status.success());
        let guard = RustOwnerLock
            .acquire(&data, &data.join("runtime.lock"))
            .unwrap();
        let profile = Profile::new(
            isolation,
            data,
            root.join("chats"),
            Arc::new(Mutex::new(Some(guard))),
            "test".into(),
            None,
        )
        .unwrap();
        {
            let mut core = locked(&profile.core);
            core.host.open_project(&project).unwrap();
            core.host.take_notices();
        }
        (temp, profile, project)
    }

    #[test]
    fn an_aborted_limit_continuation_discards_its_checkpoint() {
        let (_temp, profile, project) = opened();
        let chat = format!("{}#1", project.display());
        let (key, root) = (chat.clone(), project.to_string_lossy().into_owned());
        profile.checkpoints.run(move |store| {
            for message in [5, 6] {
                store
                    .begin(
                        &key,
                        std::slice::from_ref(&root),
                        None,
                        Some(&json!(message)),
                        None,
                    )
                    .unwrap();
                store.finish(&key).unwrap();
            }
        });
        let mut core = locked(&profile.core);
        for (seq, event) in [
            json!({"type":"turn-cancelled","limitResumeAborted":true,"messageId":5}),
            json!({"type":"turn-cancelled","messageId":6}),
        ]
        .into_iter()
        .enumerate()
        {
            core.notices.push_back(Notice::Event {
                chat: chat.clone(),
                event,
                seq: Some(seq as u64 + 1),
                with_state: false,
            });
        }
        profile
            .publish_chat_notices_with(&mut core, |_, _, _| Ok(1))
            .unwrap();
        drop(core);
        let key = chat.clone();
        let left = profile
            .checkpoints
            .run(move |store| store.list(&key).unwrap())
            .unwrap();
        assert_eq!(
            left.as_array()
                .unwrap()
                .iter()
                .map(|item| item["messageId"].clone())
                .collect::<Vec<_>>(),
            vec![json!(6)]
        );
        profile.close().unwrap();
    }

    #[test]
    fn publication_failure_retains_front_and_later_notices_for_retry() {
        let (_temp, profile, project) = opened();
        let mut core = locked(&profile.core);
        let chat = format!("{}#1", project.display());
        for seq in [1, 2] {
            core.notices.push_back(Notice::Event {
                chat: chat.clone(),
                event: json!({"type":"text-delta","text":seq}),
                seq: Some(seq),
                with_state: false,
            });
        }
        let error = profile
            .publish_chat_notices_with(&mut core, |_, _, _| {
                Err(RpcError::new("FRAME_TOO_LARGE", "injected"))
            })
            .unwrap_err();
        assert_eq!(error.code, "FRAME_TOO_LARGE");
        assert_eq!(core.notices.len(), 2);
        assert_eq!(core.run_seq, 0);
        let mut seen = Vec::new();
        profile
            .publish_chat_notices_with(&mut core, |channel, payload, _| {
                seen.push((channel.to_owned(), payload));
                Ok(1)
            })
            .unwrap();
        assert!(core.notices.is_empty());
        assert!(core.state_events.is_empty());
        assert_eq!(core.run_seq, 2);
        assert_eq!(
            seen.iter()
                .map(|(_, v)| v["seq"].as_u64().unwrap())
                .collect::<Vec<_>>(),
            vec![1, 2]
        );
        drop(core);
        profile.close().unwrap();
    }
}
