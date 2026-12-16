//! Typed calls for main's desktop surfaces on the installed daemon: Subchats, advisors, subagent stop, fork and
//! delete, message search, accounts and the secrets list. Each is one command Electron's window sends, with the
//! preload's arguments; the daemon checks them and its Project scope as it does for Electron.
use crate::{Client, Error, InstalledProject, Result};
use serde_json::{json, Value};

const PROVIDERS: &[&str] = &[
    "claude",
    "codex",
    "antigravity",
    "kiro",
    "grok",
    "opencode",
    "pi",
];

/// Where [`InstalledProject::search_messages`] looks.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SearchScope {
    /// Every Project on the computer, as Electron's message search does.
    #[default]
    Everywhere,
    /// Only this Client's Project.
    ThisProject,
}

/// Options for `chats:search`. Unset numbers keep the daemon's defaults.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SearchOptions {
    pub scope: SearchScope,
    pub archived: bool,
    pub limit: Option<u32>,
    pub per_chat: Option<u32>,
}

fn input(field: &'static str, message: &'static str) -> Error {
    Error::InvalidInput { field, message }
}
fn text(value: &str, field: &'static str, max: usize) -> Result<()> {
    if value.is_empty() || value.len() > max || value.contains('\0') {
        return Err(input(field, "Expected non-empty bounded UTF-8 without NUL"));
    }
    Ok(())
}
fn provider(value: Option<&str>) -> Result<Option<&'static str>> {
    value
        .map(|value| {
            PROVIDERS
                .iter()
                .copied()
                .find(|known| *known == value)
                .ok_or_else(|| {
                    input(
                        "provider",
                        "Expected claude, codex, antigravity, kiro, grok, opencode or pi",
                    )
                })
        })
        .transpose()
}
fn chat_id(chat: u64) -> Result<u64> {
    if chat == 0 || chat > 9_007_199_254_740_991 {
        return Err(input(
            "chat",
            "Expected a positive JSON-safe numeric Chat ID",
        ));
    }
    Ok(chat)
}

impl InstalledProject {
    fn bound(&self, client: &Client) -> Result<()> {
        if client.bound_to(&self.authority) {
            Ok(())
        } else {
            Err(Error::InvalidScope)
        }
    }
    fn loaded(&self, client: &Client) -> Result<()> {
        self.bound(client)?;
        if client.view_opened() {
            Ok(())
        } else {
            Err(Error::ViewNotOpened)
        }
    }
    fn chat_key(&self, chat: u64) -> Result<String> {
        Ok(format!("{}#{}", self.authority.project, chat_id(chat)?))
    }

    /// `chats:search`: messages matching `query`, grouped by Chat, newest first.
    pub async fn search_messages(
        &self,
        client: &Client,
        query: &str,
        options: SearchOptions,
    ) -> Result<Value> {
        self.bound(client)?;
        text(query, "query", 4096)?;
        let mut request = json!({});
        if options.scope == SearchScope::ThisProject {
            request["scope"] = json!(self.authority.project);
        }
        if options.archived {
            request["archived"] = json!(true);
        }
        if let Some(limit) = options.limit {
            request["limit"] = json!(limit);
        }
        if let Some(per_chat) = options.per_chat {
            request["perChat"] = json!(per_chat);
        }
        client.read("chats:search", json!([query, request])).await
    }

    /// `chat:fork`: a copy of the Chat through `through_message` (its last saved message when `None`), in the same
    /// Worktree. Needs the Project loaded on this Client.
    pub async fn fork_chat(
        &self,
        client: &Client,
        chat: u64,
        through_message: Option<u64>,
    ) -> Result<Value> {
        self.loaded(client)?;
        let project = &self.authority.project;
        let args = match through_message {
            Some(message) => json!([project, chat_id(chat)?, {"messageId": message}]),
            None => json!([project, chat_id(chat)?]),
        };
        client.read("chat:fork", args).await
    }

    /// `chat:delete`: deletes the Chat and its transcript, as Electron's Delete does. Needs the Project loaded.
    pub async fn delete_chat(&self, client: &Client, chat: u64) -> Result<Value> {
        self.loaded(client)?;
        client
            .read(
                "chat:delete",
                json!([self.authority.project, chat_id(chat)?]),
            )
            .await
    }

    /// `subchat:create`: a Subchat of `parent` that starts with `body`, on `provider` or the parent's. Returns
    /// `{chatKey}`. Needs the Project loaded.
    pub async fn start_subchat(
        &self,
        client: &Client,
        parent: u64,
        body: &str,
        provider_id: Option<&str>,
    ) -> Result<Value> {
        self.loaded(client)?;
        text(body, "body", 64 * 1024)?;
        let mut request = json!({"body": body});
        if let Some(provider) = provider(provider_id)? {
            request["provider"] = json!(provider);
        }
        client
            .read("subchat:create", json!([self.chat_key(parent)?, request]))
            .await
    }

    /// `advisor:create`: asks an advisor about `chat`, on `provider` or the default other provider.
    pub async fn ask_advisor(
        &self,
        client: &Client,
        chat: u64,
        prompt: &str,
        provider_id: Option<&str>,
    ) -> Result<Value> {
        self.loaded(client)?;
        text(prompt, "prompt", 40_000)?;
        let mut request = json!({"prompt": prompt});
        if let Some(provider) = provider(provider_id)? {
            request["provider"] = json!(provider);
        }
        client
            .read("advisor:create", json!([self.chat_key(chat)?, request]))
            .await
    }

    /// `advisor:stop`.
    pub async fn stop_advisor(&self, client: &Client, chat: u64, advisor: &str) -> Result<Value> {
        self.advisor(client, "advisor:stop", chat, advisor).await
    }

    /// `advisor:retry`.
    pub async fn retry_advisor(&self, client: &Client, chat: u64, advisor: &str) -> Result<Value> {
        self.advisor(client, "advisor:retry", chat, advisor).await
    }

    async fn advisor(
        &self,
        client: &Client,
        method: &'static str,
        chat: u64,
        advisor: &str,
    ) -> Result<Value> {
        self.loaded(client)?;
        text(advisor, "advisor", 200)?;
        client
            .read(method, json!([self.chat_key(chat)?, advisor]))
            .await
    }

    /// `subagent:stop`: `{stopped, requiresSessionStop}`. A provider that can't stop one child answers
    /// `requiresSessionStop: true`; call again with `stop_session` to stop the whole Chat.
    pub async fn stop_subagent(
        &self,
        client: &Client,
        chat: u64,
        subagent: &str,
        stop_session: bool,
    ) -> Result<Value> {
        self.loaded(client)?;
        text(subagent, "subagent", 200)?;
        client
            .read(
                "subagent:stop",
                json!([self.chat_key(chat)?, subagent, stop_session]),
            )
            .await
    }

    /// `accounts:list`: every provider's saved accounts and the computer default. `refresh` re-reads each one.
    pub async fn accounts(&self, client: &Client, refresh: bool) -> Result<Value> {
        self.bound(client)?;
        client.read("accounts:list", json!([refresh])).await
    }

    /// `accounts:scope`: the accounts this Project uses for its next turns, per provider.
    pub async fn account_scope(&self, client: &Client, refresh: bool) -> Result<Value> {
        self.bound(client)?;
        client
            .read("accounts:scope", json!([self.authority.project, refresh]))
            .await
    }

    /// `accounts:assign`: pins `account` for this Project's `provider`, or follows the computer default with `None`.
    pub async fn assign_account(
        &self,
        client: &Client,
        provider_id: &str,
        account: Option<&str>,
    ) -> Result<Value> {
        self.bound(client)?;
        let provider = provider(Some(provider_id))?.unwrap_or_default();
        if let Some(account) = account {
            text(account, "account", 256)?;
        }
        client
            .read(
                "accounts:assign",
                json!([self.authority.project, provider, account]),
            )
            .await
    }

    /// `secrets:status`: `{unlocked}`. Read-only.
    pub async fn secrets_status(&self, client: &Client) -> Result<Value> {
        self.bound(client)?;
        client.read("secrets:status", json!([])).await
    }

    /// `secrets:list`: names, kinds, notes and sharing of each secret, never values. Read-only.
    pub async fn secrets(&self, client: &Client) -> Result<Value> {
        self.bound(client)?;
        client.read("secrets:list", json!([])).await
    }
}
