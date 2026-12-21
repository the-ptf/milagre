//! limit-resume.cjs on the profile owner: a usage-limited turn's continuation is scheduled when its failure is
//! published (or asked for with `chat:limit-resume`), and every 30 s the ones whose reset passed are sent.
use super::*;
use milagre_owner_store::{
    agent_runs::{project_of_key, session_of_key},
    chat_host::{date_ms, LimitMode, LimitToken, DAY_MS, RESET_ALLOWANCE_MS},
    project::ProjectStore,
};
use milagre_owner_wire::Publication;
use std::collections::{BTreeMap, BTreeSet};

const CHECK_MS: i64 = 30_000;
const SETTINGS: &str = "limit-switch.json";

#[derive(Default)]
pub(crate) struct Limits {
    /// When the next sweep is due.
    due: i64,
    /// Registered Projects whose saved state wasn't read yet; `None` until the first sweep listed them.
    unread: Option<BTreeSet<PathBuf>>,
    /// Projects not open here, with their Chats' pending continuations as last read.
    saved: BTreeMap<PathBuf, Vec<(i64, Value)>>,
    /// Usage-limited turn ends published since the last observe, with the token each was published with.
    observed: Vec<(String, Value, LimitToken)>,
}

impl Limits {
    pub(super) fn observing(&self) -> bool {
        !self.observed.is_empty()
    }
}

fn pending_of(sessions: Option<&Value>) -> Vec<(i64, Value)> {
    sessions
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(|sessions| sessions.values())
        .filter(|session| jsjson::truthy(session.get("limitResume")))
        .filter_map(|session| Some((session.get("id")?.as_i64()?, session["limitResume"].clone())))
        .collect()
}

impl Profile {
    /// runtime.cjs publishAgentEvent: a turn the usage limit ended is observed once it is published.
    pub(super) fn note_limit(&self, core: &mut Core, chat: &str, event: &Value) {
        if event.get("type").and_then(Value::as_str) != Some("turn-failed")
            || !jsjson::truthy(event.get("limit"))
        {
            return;
        }
        let mut token = core.host.limit_resume_token(chat);
        token.source_message_id = session_of_key(chat).and_then(|id| {
            core.host
                .states
                .current(Path::new(project_of_key(chat)))?
                .sessions()?
                .get(&id.to_string())?
                .get("limitTurn")?
                .get("sourceMessageId")
                .cloned()
        });
        core.limits
            .observed
            .push((chat.to_string(), event.clone(), token));
    }

    /// limit-switch.cjs then limit-resume.cjs `observe` for each noted turn end.
    pub(super) fn observe_limits(&self, core: &mut Core) {
        for (chat, event, token) in std::mem::take(&mut core.limits.observed) {
            if let Err(error) = self.observe_limit(core, &chat, &event, &token) {
                eprintln!(
                    "Milagre couldn't continue after a usage limit: {}",
                    error.message
                );
            }
        }
    }

    fn observe_limit(
        &self,
        core: &mut Core,
        chat: &str,
        event: &Value,
        token: &LimitToken,
    ) -> Result<(), RpcError> {
        let limit = &event["limit"];
        let settings = core.settings.files.value(SETTINGS);
        if jsjson::truthy(limit.get("accountId")) && settings["autoSwitch"] == Value::Bool(true) {
            eprintln!("profile owner: switching accounts after a usage limit isn't ported; the turn isn't continued at its reset.");
            return Ok(());
        }
        if settings["resumeAtReset"] == Value::Bool(false) {
            return Ok(());
        }
        let now = now_ms();
        if date_ms(limit.get("resetsAt")).is_none_or(|at| at <= now || at - now > DAY_MS) {
            return Ok(());
        }
        let (project, Some(session)) = (project_of_key(chat), session_of_key(chat)) else {
            return Ok(());
        };
        let selected = self.selected_account(core, project, limit.get("provider"))?;
        if !core.host.limit_token_valid(token) {
            return Ok(());
        }
        let mut token = token.clone();
        token.assignment_id = Self::assignment(core, project, limit.get("provider"))?;
        self.admit_chat_project(core, project)?;
        core.host
            .schedule_limit_resume(
                Path::new(project),
                session,
                LimitMode::Automatic,
                &selected,
                &token,
            )
            .map_err(store)?;
        Ok(())
    }

    fn selected_account(
        &self,
        core: &mut Core,
        project: &str,
        provider: Option<&Value>,
    ) -> Result<Value, RpcError> {
        let provider = provider.and_then(Value::as_str).unwrap_or_default();
        let core = &mut *core;
        core.accounts
            .selected(&core.settings.files, provider, project)
    }

    fn assignment(
        core: &mut Core,
        project: &str,
        provider: Option<&Value>,
    ) -> Result<Option<Value>, RpcError> {
        let provider = provider.and_then(Value::as_str).unwrap_or_default();
        core.accounts
            .assignment_id(&core.settings.files, provider, project)
    }

    /// limit-resume.cjs `schedule`: the continuation the user asked for on a usage-limited reply.
    pub(super) fn schedule_limit_resume(
        &self,
        core: &mut Core,
        path: &Path,
        id: i64,
        source: i64,
        publication: &Publication<'_>,
    ) -> Result<bool, RpcError> {
        let project = path.to_string_lossy().into_owned();
        let mut token = core.host.limit_resume_token(&format!("{project}#{id}"));
        let state = self.state(core, path, &project)?;
        let stopped = &state["sessions"][id.to_string()]["limitTurn"];
        if !jsjson::truthy(Some(stopped)) {
            return Err(failed(
                "This Chat no longer has a usage-limited turn to continue.",
            ));
        }
        let selected = self.selected_account(core, &project, stopped.get("provider"))?;
        if !core.host.limit_token_valid(&token) {
            return Ok(false);
        }
        token.source_message_id = Some(json!(source));
        token.assignment_id = Self::assignment(core, &project, stopped.get("provider"))?;
        self.admit_chat_project(core, &project)?;
        let scheduled = core
            .host
            .schedule_limit_resume(path, id, LimitMode::Manual, &selected, &token)
            .map_err(store)?;
        if scheduled {
            self.broadcast(core, path, publication)?;
        }
        Ok(scheduled)
    }

    /// limit-resume.cjs `sweep`, at most every 30 s: continuations whose reset passed are sent, expired ones cancelled.
    pub(super) fn sweep_limits(&self, core: &mut Core) {
        let now = now_ms();
        if now < core.limits.due {
            return;
        }
        core.limits.due = now + CHECK_MS;
        self.finish_cancellations(core);
        if core.limits.unread.is_none() {
            core.limits.unread = Some(self.limit_scopes());
        }
        let unread: Vec<PathBuf> = core.limits.unread.iter().flatten().cloned().collect();
        for path in unread {
            if core.loaded.contains_key(&path) {
                core.limits.saved.remove(&path);
            } else {
                match ProjectStore::new(&path).read_raw() {
                    Ok(raw) => {
                        let pending = pending_of(raw.get("sessions"));
                        if pending.is_empty() {
                            core.limits.saved.remove(&path);
                        } else {
                            core.limits.saved.insert(path.clone(), pending);
                        }
                    }
                    Err(milagre_owner_store::StoreError::Io {
                        code: Some("ENOENT"),
                        ..
                    }) => {
                        core.limits.saved.remove(&path);
                    }
                    Err(error) => {
                        eprintln!(
                            "Milagre couldn't read usage-limit continuations in {}: {error}",
                            path.display()
                        );
                        continue;
                    }
                }
            }
            if let Some(unread) = core.limits.unread.as_mut() {
                unread.remove(&path);
            }
        }
        let mut due: Vec<(PathBuf, i64, Value)> = Vec::new();
        for path in core.loaded.keys() {
            let sessions = core
                .host
                .states
                .current(path)
                .and_then(|state| state.sessions().cloned().map(Value::Object));
            due.extend(
                pending_of(sessions.as_ref())
                    .into_iter()
                    .map(|(id, pending)| (path.clone(), id, pending)),
            );
        }
        for (path, sessions) in &core.limits.saved {
            if core.loaded.contains_key(path) {
                continue;
            }
            due.extend(
                sessions
                    .iter()
                    .map(|(id, pending)| (path.clone(), *id, pending.clone())),
            );
        }
        let unfinished = core
            .accounts
            .cancellations(&core.settings.files)
            .unwrap_or_default();
        for (path, id, pending) in due {
            if core.closed {
                return;
            }
            if unfinished.iter().any(|(scope, _)| Path::new(scope) == path) {
                continue;
            }
            if let Err(error) = self.continue_limited(core, &path, id, &pending) {
                eprintln!(
                    "Milagre couldn't continue a usage-limited Chat in {}: {}",
                    path.display(),
                    error.message
                );
            }
        }
    }

    /// account-continuations.cjs `retry`: the continuations an account change on Node couldn't cancel before it quit.
    fn finish_cancellations(&self, core: &mut Core) {
        let pending = match core.accounts.cancellations(&core.settings.files) {
            Ok(pending) => pending,
            Err(_) => return,
        };
        for (scope, targets) in pending {
            let finished = self
                .cancel_targets(core, &scope, &targets)
                .and_then(|()| core.accounts.acknowledge(&core.settings.files, &scope));
            if let Err(error) = finished {
                eprintln!(
                    "Milagre will retry saving canceled account continuations: {scope} {}",
                    error.message
                );
            }
        }
    }

    fn cancel_targets(
        &self,
        core: &mut Core,
        scope: &str,
        targets: &[Value],
    ) -> Result<(), RpcError> {
        let path = PathBuf::from(scope);
        if !core.loaded.contains_key(&path) {
            if !self.limit_scopes().contains(&path) {
                return Err(failed("This Project isn't open here."));
            }
            self.open(core, &path)?;
        }
        self.admit_chat_project(core, scope)?;
        for target in targets {
            let state = self.state(core, &path, scope)?;
            let Some(id) = target["sessionId"].as_i64() else {
                continue;
            };
            let session = &state["sessions"][id.to_string()];
            let (resume, turn) = (&session["limitResume"], &session["limitTurn"]);
            let provider = resume.get("provider").or_else(|| turn.get("provider"));
            if provider == target.get("provider")
                && resume.get("sendId") == target.get("sendId")
                && turn.get("sourceMessageId") == target.get("sourceMessageId")
            {
                core.host
                    .cancel_limit_resume(&path, id, None)
                    .map_err(store)?;
            }
        }
        Ok(())
    }

    /// The scopes limit-resume.cjs reads once: the registered Projects and those open here.
    fn limit_scopes(&self) -> BTreeSet<PathBuf> {
        let mut scopes = BTreeSet::new();
        if let Ok(snapshot) = self.registry.snapshot() {
            for entry in snapshot.value()["projects"]
                .as_array()
                .into_iter()
                .flatten()
            {
                if let Some(path) = entry["path"].as_str() {
                    if self
                        .contained(Path::new(path))
                        .is_some_and(|real| real.is_dir())
                    {
                        scopes.insert(PathBuf::from(path));
                    }
                }
            }
        }
        scopes
    }

    fn continue_limited(
        &self,
        core: &mut Core,
        path: &Path,
        id: i64,
        pending: &Value,
    ) -> Result<(), RpcError> {
        let now = now_ms();
        if date_ms(pending.get("at")).is_some_and(|at| now < at + RESET_ALLOWANCE_MS) {
            return Ok(());
        }
        let project = path.to_string_lossy().into_owned();
        let token = core.host.limit_resume_token(&format!("{project}#{id}"));
        if !core.loaded.contains_key(path) {
            self.open(core, path)?;
        }
        self.admit_chat_project(core, &project)?;
        core.host.states.advance(now);
        if !core.host.limit_token_valid(&token) {
            return Ok(());
        }
        let reassigned = Self::assignment(core, &project, pending.get("provider"))?.as_ref()
            != pending.get("assignmentId");
        if reassigned
            || pending
                .get("expiresAt")
                .and_then(Value::as_f64)
                .is_some_and(|expires| now as f64 > expires)
        {
            core.host
                .cancel_limit_resume(path, id, None)
                .map_err(store)?;
            return Ok(());
        }
        let selected = self.selected_account(core, &project, pending.get("provider"))?;
        if !core.host.limit_token_valid(&token) {
            return Ok(());
        }
        let send = pending
            .get("sendId")
            .and_then(Value::as_str)
            .unwrap_or_default();
        core.host
            .run_limit_resume(path, id, &selected, &token, send)
            .map_err(store)?;
        Ok(())
    }
}
