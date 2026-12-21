//! Usage-limit continuations: ChatHost's limit methods and limit-resume.cjs's checks. A turn the usage limit stopped
//! is recorded as the Chat's `limitTurn`; a continuation is scheduled as its `limitResume` and sent once the limit
//! has reset. Any newer message, account choice or cancel invalidates a continuation not yet sent.
use super::*;

pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;
pub const RESET_ALLOWANCE_MS: i64 = 60 * 1000;
pub const RESET_PROMPT: &str = "Your last turn stopped because the account hit its plan's usage limit. The limit has reset. Continue where you left off; check what is already done before repeating any of it.";
const RESET_TEXT: &str = "Continued after the usage limit reset";
const STALE: &str = "This continuation was cancelled or superseded.";

/// A Chat's continuation as it stood when the token was taken: valid until it is invalidated or Milagre quits.
#[derive(Clone, Debug, PartialEq)]
pub struct LimitToken {
    chat: String,
    generation: u64,
    /// The usage-limited reply a manual continuation was asked for, or the one the limited turn was recorded with.
    pub source_message_id: Option<Value>,
    /// The scope's account assignment a continuation is scheduled under (accounts.cjs `assignmentId`): a later
    /// assignment cancels it.
    pub assignment_id: Option<Value>,
}

/// How a continuation was asked for: by the reset itself, or by the user on the limited reply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LimitMode {
    Automatic,
    Manual,
}

impl LimitMode {
    fn name(self) -> &'static str {
        match self {
            LimitMode::Automatic => "automatic",
            LimitMode::Manual => "manual",
        }
    }
}

/// `Date.parse` for the ISO times a provider's limit and `limitTurn.at` carry.
pub fn date_ms(value: Option<&Value>) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value?.as_str()?)
        .ok()
        .map(|time| time.timestamp_millis())
}

fn number(value: Option<&Value>) -> f64 {
    value.and_then(Value::as_f64).unwrap_or(f64::NAN)
}

/// limit-resume.cjs `eligibleLimitTurn`: the Chat still ends with the usage-limited reply of the same provider,
/// nothing queued, not archived.
pub fn eligible_limit_turn(
    state: &ProjectState,
    session: Option<&Map<String, Value>>,
    stopped: Option<&Value>,
) -> bool {
    let (Some(session), Some(stopped)) = (session, stopped.filter(|s| jsjson::truthy(Some(s))))
    else {
        return false;
    };
    let provider = stopped.get("provider");
    let same_provider = match (session.get("provider"), provider) {
        (Some(a), Some(b)) => jsjson::strict_equals(a, b),
        (None, None) => true,
        _ => false,
    };
    let queued = session
        .get("queued")
        .and_then(Value::as_array)
        .is_some_and(|queue| !queue.is_empty());
    if jsjson::truthy(session.get("archived")) || !same_provider || queued {
        return false;
    }
    let id = session.get("id").cloned().unwrap_or(Value::Null);
    let messages: Vec<&MsgRef> = session_messages(state, &id).collect();
    let Some(source) =
        messages
            .iter()
            .find(|m| match (m.get("id"), stopped.get("sourceMessageId")) {
                (Some(a), Some(b)) => jsjson::strict_equals(a, b),
                _ => false,
            })
    else {
        return false;
    };
    let context = source.get("context");
    let source_id = number(source.get("id"));
    context.and_then(|c| c.get("kind")).and_then(Value::as_str) == Some("limit")
        && match (context.and_then(|c| c.get("provider")), provider) {
            (Some(a), Some(b)) => jsjson::strict_equals(a, b),
            (None, None) => true,
            _ => false,
        }
        && !messages.iter().any(|m| {
            number(m.get("id")) > source_id && m.get("role").and_then(Value::as_str) == Some("user")
        })
}

/// ChatHost.fold's `limitTurn`: the turn a usage limit stopped, recorded when its failure is the Chat's last message.
pub(super) fn record_limit_turn(
    next: &ProjectState,
    recorded: ProjectState,
    session_id: i64,
    event: &Value,
    turn: Option<&Value>,
    now: i64,
) -> ProjectState {
    let limit = event.get("limit");
    let (Some(limit), Some(Value::Object(turn))) = (limit, turn) else {
        return recorded;
    };
    if event.get("type").and_then(Value::as_str) != Some("turn-failed")
        || !jsjson::truthy(limit.get("accountId"))
    {
        return recorded;
    }
    let id = json!(session_id);
    let source = session_messages(next, &id).last();
    let Some(source) = source.filter(|m| {
        m.get("context")
            .and_then(|c| c.get("kind"))
            .and_then(Value::as_str)
            == Some("limit")
    }) else {
        return recorded;
    };
    let input = session_messages(next, &id)
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .last()
        .and_then(|m| m.get("id").cloned());
    let Some(mut session) = session_value(&recorded, &id) else {
        return recorded;
    };
    let mut options = turn.clone();
    let prompt = options.shift_remove("prompt");
    if !jsjson::truthy(session.get("native_session_id")) {
        if let Some(prompt) = prompt {
            options.insert("prompt".into(), prompt);
        }
    }
    let mut stopped = Map::new();
    for (key, value) in [
        ("provider", limit.get("provider").cloned()),
        ("accountId", limit.get("accountId").cloned()),
        ("at", limit.get("resetsAt").cloned()),
        ("sourceMessageId", source.get("id").cloned()),
        ("inputMessageId", input),
        ("stoppedAt", Some(json!(now))),
        ("automatic", Some(json!(true))),
        ("turn", Some(Value::Object(options))),
    ] {
        if let Some(value) = value {
            stopped.insert(key.into(), value);
        }
    }
    session.insert("limitTurn".into(), Value::Object(stopped));
    agent_runs::with_session(&recorded, session_id, session)
}

/// What a continuation's send checks inside its save (Node's `limitResumeId` branch): taken before the save, as
/// the save can't reach the host.
pub(super) struct Continuation {
    send_id: String,
    valid: bool,
    idle: bool,
}

impl Continuation {
    /// Fails the save as stale unless the Chat still waits for exactly this continuation.
    pub(super) fn check(
        &self,
        latest: &ProjectState,
        session: Option<&Map<String, Value>>,
        now: i64,
    ) -> Result<()> {
        let pending = session.and_then(|s| s.get("limitResume"));
        let expired = pending
            .and_then(|p| p.get("expiresAt"))
            .and_then(Value::as_f64)
            .is_some_and(|expires| now as f64 > expires);
        let current = pending.is_some_and(|p| jsjson::truthy(Some(p)))
            && pending
                .and_then(|p| p.get("sendId"))
                .and_then(Value::as_str)
                == Some(self.send_id.as_str())
            && self.idle
            && eligible_limit_turn(latest, session, pending)
            && !expired
            && self.valid;
        if current {
            Ok(())
        } else {
            Err(StoreError::Invalid(STALE.into()))
        }
    }
}

fn is_stale(error: &StoreError) -> bool {
    matches!(error, StoreError::Invalid(message) if message == STALE)
}

impl ChatHost {
    fn limit_chat(project: &Path, session: i64) -> String {
        chat_key(&project.to_string_lossy(), &json!(session))
    }

    /// ChatHost.invalidateLimitResume: a continuation not yet sent for the Chat won't be.
    pub fn invalidate_limit_resume(&mut self, chat: &str) {
        *self.limit_generations.entry(chat.to_string()).or_default() += 1;
    }

    /// ChatHost.limitResumeToken.
    pub fn limit_resume_token(&mut self, chat: &str) -> LimitToken {
        let generation = *self.limit_generations.entry(chat.to_string()).or_default();
        LimitToken {
            chat: chat.to_string(),
            generation,
            source_message_id: None,
            assignment_id: None,
        }
    }

    pub fn limit_token_valid(&self, token: &LimitToken) -> bool {
        !self.quitting
            && self
                .limit_generations
                .get(&token.chat)
                .copied()
                .unwrap_or_default()
                == token.generation
    }

    /// The Chats a token was ever taken or invalidated for (Node's `limitResumeGenerations` keys).
    pub fn limit_resume_chats(&self) -> Vec<String> {
        self.limit_generations.keys().cloned().collect()
    }

    /// ChatHost.limitTurnIdle: no turn runs, starts or prepares in the Chat.
    pub fn limit_turn_idle(&self, chat: &str) -> bool {
        !self.runs.contains_key(chat)
            && !self.starting.contains_key(chat)
            && !self.preparing.contains_key(chat)
    }

    pub(super) fn continuation(&self, request: &Value, token: &LimitToken) -> Continuation {
        Continuation {
            send_id: request
                .get("limitResumeId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            valid: self.limit_token_valid(token),
            idle: self.limit_turn_idle(&token.chat),
        }
    }

    /// ChatHost.cancelLimitResume: drops a pending continuation (the one sent as `expected`, when given) and stops
    /// the limited turn's automatic resume.
    pub fn cancel_limit_resume(
        &mut self,
        project: &Path,
        session: i64,
        expected: Option<&str>,
    ) -> Result<bool> {
        let chat = Self::limit_chat(project, session);
        if expected.is_none() {
            self.invalidate_limit_resume(&chat);
        }
        let mut matched = false;
        let (_, changed) = self.states.update(project, Some(&[]), true, |latest| {
            let current = session_value(latest, &json!(session));
            if let Some(send) = expected {
                let pending = current
                    .as_ref()
                    .and_then(|s| s.get("limitResume"))
                    .and_then(|p| p.get("sendId"))
                    .and_then(Value::as_str);
                if pending != Some(send) {
                    return None;
                }
                matched = true;
            }
            let current = current?;
            let turn = current.get("limitTurn").filter(|t| jsjson::truthy(Some(t)));
            if !jsjson::truthy(current.get("limitResume"))
                && turn.is_none_or(|t| t.get("automatic") == Some(&Value::Bool(false)))
            {
                return None;
            }
            let mut next = current.clone();
            next.shift_remove("limitResume");
            if let Some(Value::Object(turn)) = turn {
                let mut turn = turn.clone();
                turn.insert("automatic".into(), json!(false));
                next.insert("limitTurn".into(), Value::Object(turn));
            }
            Some(agent_runs::with_session(latest, session, next))
        })?;
        if matched {
            self.invalidate_limit_resume(&chat);
        }
        if changed {
            self.states.flush(Some(project))?;
            self.broadcast(project);
        }
        Ok(changed)
    }

    /// ChatHost.scheduleLimitResume: the limited turn's continuation at its reset, when the Chat still ends with it
    /// and the limited account is the one `account` names.
    pub fn schedule_limit_resume(
        &mut self,
        project: &Path,
        session: i64,
        mode: LimitMode,
        account: &Value,
        token: &LimitToken,
    ) -> Result<bool> {
        let chat = Self::limit_chat(project, session);
        let valid = self.limit_token_valid(token);
        let idle = self.limit_turn_idle(&chat);
        let now = self.states.now();
        let ids = &mut self.ids;
        let (_, changed) = self
            .states
            .update(project, Some(&[session]), true, |latest| {
                let current = session_value(latest, &json!(session));
                let stopped = current.as_ref().and_then(|s| s.get("limitTurn")).cloned();
                let stopped = stopped.as_ref();
                let at = date_ms(stopped.and_then(|s| s.get("at")));
                let source_moved = token.source_message_id.as_ref().is_some_and(|wanted| {
                    stopped
                        .and_then(|s| s.get("sourceMessageId"))
                        .is_none_or(|id| !jsjson::strict_equals(id, wanted))
                });
                let other_account = stopped
                    .and_then(|s| s.get("accountId"))
                    .is_none_or(|id| !jsjson::strict_equals(id, account));
                let stale_automatic = mode == LimitMode::Automatic
                    && stopped.is_some_and(|s| {
                        !jsjson::truthy(s.get("automatic"))
                            || at.unwrap_or_default() as f64 - number(s.get("stoppedAt"))
                                > DAY_MS as f64
                    });
                if !valid
                    || source_moved
                    || !idle
                    || !eligible_limit_turn(latest, current.as_ref(), stopped)
                    || at.is_none_or(|at| at <= now)
                    || other_account
                    || stale_automatic
                {
                    return None;
                }
                let mut current = current?;
                if jsjson::truthy(current.get("limitResume")) {
                    return None;
                }
                let mut pending = match stopped {
                    Some(Value::Object(stopped)) => stopped.clone(),
                    _ => Map::new(),
                };
                if let Some(assignment) = &token.assignment_id {
                    pending.insert("assignmentId".into(), assignment.clone());
                }
                pending.insert("mode".into(), json!(mode.name()));
                pending.insert("sendId".into(), json!(ids()));
                pending.insert(
                    "expiresAt".into(),
                    json!(at.unwrap_or_default() + RESET_ALLOWANCE_MS + DAY_MS),
                );
                current.insert("limitResume".into(), Value::Object(pending));
                Some(agent_runs::with_session(latest, session, current))
            })?;
        if changed {
            self.states.flush(Some(project))?;
            self.broadcast(project);
        }
        Ok(changed)
    }

    /// ChatHost.runLimitResume: sends the scheduled continuation once its reset (and a minute's allowance) passed;
    /// cancels one that can no longer run. `true` when a continuation was sent.
    pub fn run_limit_resume(
        &mut self,
        project: &Path,
        session: i64,
        account: &Value,
        token: &LimitToken,
        send_id: &str,
    ) -> Result<bool> {
        let state = self.states.load(project, &[session])?;
        let current = session_value(&state, &json!(session));
        let pending = current
            .as_ref()
            .and_then(|s| s.get("limitResume"))
            .filter(|p| jsjson::truthy(Some(p)))
            .cloned();
        let Some(pending) =
            pending.filter(|p| p.get("sendId").and_then(Value::as_str) == Some(send_id))
        else {
            return Ok(false);
        };
        if !self.limit_token_valid(token) {
            return Ok(false);
        }
        let current = current.expect("a pending continuation is in a Chat");
        if !eligible_limit_turn(&state, Some(&current), Some(&pending)) {
            self.cancel_limit_resume(project, session, Some(send_id))?;
            return Ok(false);
        }
        if !self.limit_turn_idle(&Self::limit_chat(project, session)) {
            return Ok(false);
        }
        let now = self.states.now();
        let at = date_ms(pending.get("at"));
        let other_account = pending
            .get("accountId")
            .is_none_or(|id| !jsjson::strict_equals(id, account));
        let expired = pending
            .get("expiresAt")
            .and_then(Value::as_f64)
            .is_some_and(|expires| now as f64 > expires);
        let stale_automatic = pending.get("mode").and_then(Value::as_str) == Some("automatic")
            && at.unwrap_or_default() as f64 - number(pending.get("stoppedAt")) > DAY_MS as f64;
        if other_account || expired || at.is_none() || stale_automatic {
            self.cancel_limit_resume(project, session, None)?;
            return Ok(false);
        }
        if now < at.unwrap_or_default() + RESET_ALLOWANCE_MS {
            return Ok(false);
        }
        let native = jsjson::truthy(current.get("native_session_id"));
        let input = (!native)
            .then(|| {
                let id = json!(session);
                let source = number(pending.get("sourceMessageId"));
                let wanted = pending.get("inputMessageId").filter(|id| !id.is_null());
                session_messages(&state, &id)
                    .filter(|m| {
                        m.get("role").and_then(Value::as_str) == Some("user")
                            && match wanted {
                                None => {
                                    number(m.get("id")) < source
                                        && m.get("context")
                                            .and_then(|c| c.get("kind"))
                                            .and_then(Value::as_str)
                                            != Some("limit-reset")
                                }
                                Some(wanted) => m
                                    .get("id")
                                    .is_some_and(|id| jsjson::strict_equals(id, wanted)),
                            }
                    })
                    .last()
                    .cloned()
            })
            .flatten();
        if !native && input.is_none() {
            return Err(StoreError::Invalid(
                "Cannot continue after the usage limit: the original message is unavailable."
                    .into(),
            ));
        }
        if input
            .as_ref()
            .and_then(|m| m.get("images"))
            .and_then(Value::as_array)
            .is_some_and(|images| !images.is_empty())
        {
            return Err(gate("Continuing a usage-limited turn with images"));
        }
        let turn = match pending.get("turn") {
            Some(Value::Object(turn)) => turn.clone(),
            _ => Map::new(),
        };
        let mut request = turn.clone();
        request.insert("projectPath".into(), json!(project.to_string_lossy()));
        request.insert("sessionId".into(), json!(session));
        request.insert("body".into(), json!(RESET_TEXT));
        request.insert("context".into(), json!({"kind": "limit-reset"}));
        match current
            .get("permissionMode")
            .filter(|mode| !mode.is_null())
            .or_else(|| turn.get("permissionMode"))
        {
            Some(mode) => request.insert("permissionMode".into(), mode.clone()),
            None => request.shift_remove("permissionMode"),
        };
        let prompt = match turn.get("prompt").filter(|prompt| !prompt.is_null()) {
            Some(prompt) if !native => prompt.clone(),
            _ => json!(RESET_PROMPT),
        };
        request.insert("prompt".into(), prompt);
        request.insert("images".into(), json!([]));
        request.insert(
            "files".into(),
            input
                .as_ref()
                .and_then(|m| m.get("files"))
                .filter(|files| !files.is_null())
                .cloned()
                .unwrap_or_else(|| json!([])),
        );
        request.insert("clientMessageId".into(), json!(send_id));
        request.insert("limitResumeId".into(), json!(send_id));
        if let Some(account) = pending.get("accountId") {
            request.insert("expectedAccountId".into(), account.clone());
        }
        let request = jsjson::strip_undefined(&Value::Object(request));
        match self.send_admitted(&request, SendAdmission::LimitResume(token.clone())) {
            Ok(sent) => Ok(!sent.duplicate),
            Err(error) if is_stale(&error) => {
                self.cancel_limit_resume(project, session, Some(send_id))?;
                Ok(false)
            }
            Err(_) if !self.limit_token_valid(token) => Ok(false),
            Err(error) => Err(error),
        }
    }
}
