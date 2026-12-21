//! Saved provider accounts (`accounts/accounts.json`) as Node's `accounts.cjs` reads, chooses and saves them.
//! Account identities come from an explicit probe; the owner never runs a provider CLI or reads its credentials.
use crate::settings::{failed, Files};
use milagre_owner_store::{jsjson, ownership::random_uuid, tool_activity::js_trim};
use milagre_owner_wire::RpcError;
use milagre_registry::scopes;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, sync::Arc};

pub const PROVIDERS: &[&str] = &[
    "codex",
    "claude",
    "antigravity",
    "kiro",
    "grok",
    "opencode",
    "pi",
];

const FILE: &str = "accounts/accounts.json";
const CLEANUP_WARNING: &str = "The Account changed, but Milagre could not cancel all saved retries. Check the affected Chats before continuing.";

/// Which provider CLIs are installed and what each account's sign-in check answers (`inspectAccount`'s
/// `{ state, email, plan }` or `{ state: "error", message }`).
pub trait Identities: Send + Sync {
    fn installed(&self, provider: &str) -> bool;
    fn inspect(&self, provider: &str, id: &str) -> Value;
}

/// No provider is installed: nothing can be chosen.
pub struct NoIdentities;

impl Identities for NoIdentities {
    fn installed(&self, _provider: &str) -> bool {
        false
    }
    fn inspect(&self, _provider: &str, _id: &str) -> Value {
        json!({"state": "error", "message": "Install the provider CLI on your computer."})
    }
}

pub struct Accounts {
    probe: Arc<dyn Identities>,
    saved: Option<Result<Value, String>>,
    identities: HashMap<String, Value>,
    installed: HashMap<String, bool>,
}

fn current_provider(provider: &Value) -> Value {
    if provider == "ollama" {
        json!("pi")
    } else {
        provider.clone()
    }
}

/// private-files.cjs preparePrivateDirectory: an existing folder must be a real directory of this user, mode 0700.
/// A missing one is made 0700 by the write.
fn private_folder(folder: &std::path::Path) -> Result<(), RpcError> {
    use std::os::unix::fs::MetadataExt;
    let meta = match std::fs::symlink_metadata(folder) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(failed(format!("{error}: {}", folder.display()))),
        Ok(meta) => meta,
    };
    if !meta.is_dir() {
        return Err(failed(format!(
            "Not a private directory: {}",
            folder.display()
        )));
    }
    if meta.uid() != unsafe { libc::getuid() } || meta.mode() & 0o777 != 0o700 {
        return Err(failed(format!(
            "Private path must be owned by you with permissions 0700: {}",
            folder.display()
        )));
    }
    Ok(())
}

fn with_current_providers(record: &Value) -> Value {
    match record {
        Value::Object(map) => Value::Object(
            jsjson::js_entries(map)
                .into_iter()
                .map(|(key, value)| {
                    (
                        current_provider(&json!(key)).as_str().unwrap().to_owned(),
                        value.clone(),
                    )
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

fn account_id(id: &Value) -> bool {
    id.as_str().is_some_and(|id| {
        id.len() == 36
            && id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase() || b == b'-')
    })
}

/// accounts.cjs `validScope`: `scopeKey(scopeFromKey(key))`.
pub fn valid_scope(key: &str) -> Result<(), RpcError> {
    scopes::scope_key(&scopes::scope_from_key(&json!(key)))
        .map(|_| ())
        .map_err(failed)
}

fn records(value: Option<&Value>) -> Option<Map<String, Value>> {
    match value {
        None | Some(Value::Null) => Some(Map::new()),
        Some(value) => value.as_object().cloned(),
    }
}

fn valid_label(label: &Value) -> bool {
    label
        .as_str()
        .is_some_and(|label| (1..=80).contains(&js_trim(label).encode_utf16().count()))
}

/// account-continuations.cjs `readCancellations`' check of one scope's targets.
fn valid_targets(targets: &Value) -> bool {
    let positive = |id: &Value| id.as_i64().is_some_and(|id| id > 0);
    targets.as_array().is_some_and(|targets| {
        !targets.is_empty()
            && targets.iter().all(|target| {
                let (send, source) = (target.get("sendId"), target.get("sourceMessageId"));
                positive(&target["sessionId"])
                    && target["provider"]
                        .as_str()
                        .is_some_and(|provider| PROVIDERS.contains(&provider))
                    && send.is_none_or(Value::is_string)
                    && source.is_none_or(|source| source.as_i64().is_some())
                    && (jsjson::truthy(send) || jsjson::truthy(source))
            })
    })
}

fn parse(bytes: &[u8]) -> Option<Value> {
    let document = jsjson::parse_bytes(bytes).ok()?;
    let raw = document
        .get("pendingChatCancellations")
        .filter(|pending| !pending.is_null())
        .unwrap_or(&document);
    let mut parsed = raw.as_object()?.clone();
    parsed.insert(
        "selected".into(),
        with_current_providers(raw.get("selected").unwrap_or(&Value::Null)),
    );
    if let Some(Value::Array(accounts)) = raw.get("accounts") {
        parsed.insert(
            "accounts".into(),
            Value::Array(
                accounts
                    .iter()
                    .map(|account| {
                        let mut entry = crate::settings::spread(account);
                        entry.insert(
                            "provider".into(),
                            current_provider(account.get("provider").unwrap_or(&Value::Null)),
                        );
                        Value::Object(entry)
                    })
                    .collect(),
            ),
        );
    }
    let entries: Option<Vec<(String, &Value)>> = match raw.get("scopes") {
        Some(Value::Object(scopes)) => Some(
            jsjson::js_entries(scopes)
                .into_iter()
                .map(|(key, choices)| (key.to_owned(), choices))
                .collect(),
        ),
        Some(Value::Array(scopes)) => Some(
            scopes
                .iter()
                .enumerate()
                .map(|(index, choices)| (index.to_string(), choices))
                .collect(),
        ),
        _ => None,
    };
    if let Some(entries) = entries {
        parsed.insert(
            "scopes".into(),
            Value::Object(
                entries
                    .into_iter()
                    .map(|(key, choices)| (key, with_current_providers(choices)))
                    .collect(),
            ),
        );
    }
    let accounts = parsed.get("accounts")?.as_array()?;
    if !jsjson::truthy(parsed.get("selected")) {
        return None;
    }
    for account in accounts {
        if !account["provider"]
            .as_str()
            .is_some_and(|p| PROVIDERS.contains(&p))
            || !account_id(&account["id"])
            || !account["label"].is_string()
        {
            return None;
        }
    }
    let selected = &parsed["selected"];
    for provider in PROVIDERS {
        let id = selected
            .get(*provider)
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(json!("default"));
        if id != "default"
            && !accounts
                .iter()
                .any(|a| a["provider"] == *provider && a["id"] == id)
        {
            return None;
        }
    }
    let scopes = match parsed.get("scopes") {
        None | Some(Value::Null) => json!({}),
        Some(value) => value.clone(),
    };
    let Value::Object(scope_map) = &scopes else {
        return None;
    };
    for (key, choices) in scope_map {
        valid_scope(key).ok()?;
        let Value::Object(choices) = choices else {
            return None;
        };
        for (provider, id) in choices {
            if !PROVIDERS.contains(&provider.as_str()) || (id != "default" && !account_id(id)) {
                return None;
            }
        }
    }
    let assignments = records(parsed.get("assignmentIds"))?;
    for (key, ids) in &assignments {
        valid_scope(key).ok()?;
        for (provider, id) in ids.as_object()? {
            if !PROVIDERS.contains(&provider.as_str()) || !account_id(id) {
                return None;
            }
        }
    }
    let labels = records(parsed.get("labels"))?;
    if labels
        .iter()
        .any(|(provider, label)| !PROVIDERS.contains(&provider.as_str()) || !valid_label(label))
    {
        return None;
    }
    let cancellations = records(parsed.get("cancellations"))?;
    if cancellations
        .iter()
        .any(|(key, targets)| valid_scope(key).is_err() || !valid_targets(targets))
    {
        return None;
    }
    let selected: Map<String, Value> = PROVIDERS
        .iter()
        .map(|provider| {
            (
                provider.to_string(),
                selected
                    .get(*provider)
                    .filter(|v| !v.is_null())
                    .cloned()
                    .unwrap_or(json!("default")),
            )
        })
        .collect();
    Some(json!({
        "scopes": scopes,
        "assignmentIds": assignments,
        "labels": labels,
        "cancellations": cancellations,
        "accounts": accounts.iter().map(|a| json!({"id": a["id"], "provider": a["provider"], "label": a["label"]})).collect::<Vec<_>>(),
        "selected": selected,
    }))
}

impl Accounts {
    pub fn new(probe: Arc<dyn Identities>) -> Self {
        Self {
            probe,
            saved: None,
            identities: HashMap::new(),
            installed: HashMap::new(),
        }
    }

    fn saved(&mut self, files: &Files) -> Result<Value, RpcError> {
        if self.saved.is_none() {
            let loaded = match files.read(FILE) {
                Err(error) if error.code == "ENOENT" => Ok(json!({
                    "scopes": {},
                    "labels": {},
                    "accounts": [],
                    "selected": PROVIDERS.iter().map(|p| (p.to_string(), json!("default"))).collect::<Map<_, _>>(),
                })),
                Ok(bytes) => parse(&bytes).ok_or(()),
                Err(_) => Err(()),
            }
            .map_err(|()| {
                "Could not read saved accounts. Restore accounts/accounts.json before switching accounts.".to_string()
            });
            self.saved = Some(loaded);
        }
        self.saved.clone().expect("loaded").map_err(failed)
    }

    fn account(saved: &Value, provider: &str, id: &Value) -> Result<Value, RpcError> {
        if !PROVIDERS.contains(&provider) {
            return Err(failed("Unknown account provider."));
        }
        if id == "default" {
            if let Some(label) = saved["labels"].get(provider) {
                return Ok(
                    json!({"id": "default", "provider": provider, "label": label, "renamed": true}),
                );
            }
            let label = match provider {
                "antigravity" => "Default account",
                "pi" => "This computer",
                _ => "Connected CLI account",
            };
            return Ok(json!({"id": "default", "provider": provider, "label": label}));
        }
        saved["accounts"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|a| a["provider"] == provider && &a["id"] == id)
            .cloned()
            .ok_or_else(|| failed("Account not found. Refresh and try again."))
    }

    fn identity_key(provider: &str, id: &Value) -> String {
        format!("{provider}:{}", jsjson::property_key(Some(id)))
    }

    fn snapshot(&self, saved: &Value) -> Value {
        let providers: Vec<Value> = PROVIDERS
            .iter()
            .map(|provider| {
                let mut group = Map::new();
                group.insert("provider".into(), json!(provider));
                group.insert("selectedId".into(), saved["selected"][*provider].clone());
                if let Some(installed) = self.installed.get(*provider) {
                    group.insert("installed".into(), json!(installed));
                }
                let accounts: Vec<Value> = std::iter::once(
                    Self::account(saved, provider, &json!("default")).expect("default account"),
                )
                .chain(
                    saved["accounts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|a| a["provider"] == *provider)
                        .cloned(),
                )
                .map(|account| {
                    let mut entry = account.as_object().cloned().unwrap_or_default();
                    let identity = self
                        .identities
                        .get(&Self::identity_key(provider, &account["id"]))
                        .cloned()
                        .unwrap_or_else(|| json!({"state": "unknown"}));
                    for (key, value) in crate::settings::spread(&identity) {
                        entry.insert(key, value);
                    }
                    Value::Object(entry)
                })
                .collect();
                group.insert("accounts".into(), Value::Array(accounts));
                Value::Object(group)
            })
            .collect();
        json!({ "providers": providers })
    }

    /// `list(refresh)`.
    pub fn list(&mut self, files: &Files, refresh: bool) -> Result<Value, RpcError> {
        let saved = self.saved(files)?;
        let mut refresh = refresh;
        for provider in PROVIDERS {
            let available = self.probe.installed(provider);
            if self.installed.get(*provider) == Some(&false) && available {
                refresh = true;
            }
            self.installed.insert(provider.to_string(), available);
        }
        if refresh || self.identities.is_empty() {
            for provider in PROVIDERS.iter().filter(|p| self.installed[**p]) {
                let ids: Vec<Value> = std::iter::once(json!("default"))
                    .chain(
                        saved["accounts"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter(|a| a["provider"] == *provider)
                            .map(|a| a["id"].clone()),
                    )
                    .collect();
                for id in ids {
                    let identity = self.probe.inspect(provider, id.as_str().unwrap_or(""));
                    self.identities
                        .insert(Self::identity_key(provider, &id), identity);
                }
            }
        }
        Ok(self.snapshot(&saved))
    }

    /// `selected(provider, scope)`.
    pub fn selected(
        &mut self,
        files: &Files,
        provider: &str,
        scope: &str,
    ) -> Result<Value, RpcError> {
        let saved = self.saved(files)?;
        if !PROVIDERS.contains(&provider) {
            return Err(failed("Unknown account provider."));
        }
        valid_scope(scope)?;
        Ok(saved["scopes"]
            .get(scope)
            .and_then(|choices| choices.get(provider))
            .filter(|id| !id.is_null())
            .unwrap_or(&saved["selected"][provider])
            .clone())
    }

    fn scope_snapshot(&self, saved: &Value, scope: &str) -> Value {
        let providers: Vec<Value> = self.snapshot(saved)["providers"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|group| group.get("installed") != Some(&json!(false)))
            .map(|group| {
                let provider = group["provider"].as_str().unwrap();
                let account = saved["scopes"]
                    .get(scope)
                    .and_then(|choices| choices.get(provider))
                    .filter(|id| !id.is_null())
                    .cloned();
                let effective = account.clone().unwrap_or_else(|| saved["selected"][provider].clone());
                let mut entries = group["accounts"].as_array().cloned().unwrap_or_default();
                if !entries.iter().any(|a| a["id"] == effective) {
                    entries.push(json!({
                        "id": effective,
                        "provider": provider,
                        "label": "Removed account",
                        "state": "error",
                        "missing": true,
                        "message": "This assigned account was removed. Choose another account or use the computer default.",
                    }));
                }
                json!({
                    "provider": provider,
                    "accountId": account.unwrap_or(Value::Null),
                    "effectiveId": effective,
                    "defaultId": group["selectedId"],
                    "accounts": entries,
                })
            })
            .collect();
        let warnings: Map<String, Value> = saved["cancellations"]
            .get(scope)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|target| {
                Some((
                    target["provider"].as_str()?.to_owned(),
                    json!(CLEANUP_WARNING),
                ))
            })
            .collect();
        json!({ "scopeKey": scope, "providers": providers, "cleanupWarnings": warnings })
    }

    /// `scope(key, refresh)`, for a key already validated against the account scopes.
    pub fn scope(&mut self, files: &Files, key: &str, refresh: bool) -> Result<Value, RpcError> {
        valid_scope(key)?;
        self.list(files, refresh)?;
        let saved = self.saved(files)?;
        Ok(self.scope_snapshot(&saved, key))
    }

    fn ready(&self, provider: &str, id: &Value) -> Result<(), RpcError> {
        if self
            .identities
            .get(&Self::identity_key(provider, id))
            .and_then(|identity| identity.get("state"))
            != Some(&json!("ready"))
        {
            return Err(failed(
                "Sign in to this account, then refresh before using it.",
            ));
        }
        Ok(())
    }

    /// `assignmentId(scope, provider)`: names the scope's latest account choice.
    pub fn assignment_id(
        &mut self,
        files: &Files,
        provider: &str,
        scope: &str,
    ) -> Result<Option<Value>, RpcError> {
        Ok(self.saved(files)?["assignmentIds"]
            .get(scope)
            .and_then(|ids| ids.get(provider))
            .cloned())
    }

    /// `cancellations()`: per scope, the continuations an account change still has to cancel.
    pub fn cancellations(&mut self, files: &Files) -> Result<Vec<(String, Vec<Value>)>, RpcError> {
        Ok(self.saved(files)?["cancellations"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(scope, targets)| {
                (
                    scope.clone(),
                    targets.as_array().cloned().unwrap_or_default(),
                )
            })
            .collect())
    }

    /// `acknowledgeCancellations(scope)`.
    pub fn acknowledge(&mut self, files: &Files, scope: &str) -> Result<(), RpcError> {
        let mut next = self.saved(files)?;
        if let Some(cancellations) = next["cancellations"].as_object_mut() {
            cancellations.shift_remove(scope);
        }
        self.persist(files, next)
    }

    fn persist(&mut self, files: &Files, next: Value) -> Result<(), RpcError> {
        private_folder(&files.path("accounts"))?;
        let pending = next["cancellations"]
            .as_object()
            .is_some_and(|pending| !pending.is_empty());
        let document = if pending {
            jsjson::to_string(&json!({ "pendingChatCancellations": next }))
        } else {
            jsjson::to_string(&next)
        };
        files.write(FILE, document.as_bytes(), true)?;
        self.saved = Some(Ok(next));
        Ok(())
    }

    /// `assign(scope, provider, id)`: the scope's account for one provider (`null` follows the computer default).
    pub fn assign(
        &mut self,
        files: &Files,
        scope: &str,
        provider: &Value,
        id: &Value,
    ) -> Result<Value, RpcError> {
        let saved = self.saved(files)?;
        valid_scope(scope)?;
        let provider = provider
            .as_str()
            .filter(|p| PROVIDERS.contains(p))
            .ok_or_else(|| failed("Unknown account provider."))?;
        if !id.is_null() {
            Self::account(&saved, provider, id)?;
            self.ready(provider, id)?;
        }
        let mut choices = saved["scopes"]
            .get(scope)
            .map(crate::settings::spread)
            .unwrap_or_default();
        if id.is_null() {
            choices.shift_remove(provider);
        } else {
            choices.insert(provider.into(), id.clone());
        }
        let mut scopes_map = saved["scopes"].as_object().cloned().unwrap_or_default();
        if choices.is_empty() {
            scopes_map.shift_remove(scope);
        } else {
            scopes_map.insert(scope.into(), Value::Object(choices));
        }
        let mut next = saved.clone();
        next["scopes"] = Value::Object(scopes_map);
        let mut assignments = saved["assignmentIds"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        let mut ids = assignments
            .get(scope)
            .map(crate::settings::spread)
            .unwrap_or_default();
        ids.insert(provider.into(), json!(random_uuid()));
        assignments.insert(scope.into(), Value::Object(ids));
        next["assignmentIds"] = Value::Object(assignments);
        self.persist(files, next.clone())?;
        Ok(self.scope_snapshot(&next, scope))
    }

    /// `select(provider, id)`: the computer default account of a provider.
    pub fn select(
        &mut self,
        files: &Files,
        provider: &Value,
        id: &Value,
    ) -> Result<Value, RpcError> {
        let saved = self.saved(files)?;
        let provider = provider
            .as_str()
            .filter(|p| PROVIDERS.contains(p))
            .ok_or_else(|| failed("Unknown account provider."))?;
        Self::account(&saved, provider, id)?;
        self.ready(provider, id)?;
        let mut next = saved.clone();
        next["selected"][provider] = id.clone();
        self.persist(files, next.clone())?;
        Ok(self.snapshot(&next))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_validation_refuses_unknown_selections_and_migrates_ollama() {
        let id = "0123abcd-0123-4567-89ab-0123456789ab";
        let parsed = parse(
            json!({"selected":{"ollama":"default","claude":id},"accounts":[{"id":id,"provider":"claude","label":"Work","extra":1}],"scopes":{"/p":{"ollama":"default"}}})
                .to_string()
                .as_bytes(),
        )
        .unwrap();
        assert_eq!(parsed["selected"]["claude"], id);
        assert_eq!(parsed["selected"]["pi"], "default");
        assert_eq!(parsed["scopes"]["/p"], json!({"pi":"default"}));
        let listed = parse(br#"{"selected":{},"accounts":[],"scopes":[]}"#).unwrap();
        assert_eq!(listed["scopes"], json!({}));
        assert_eq!(
            parsed["accounts"][0],
            json!({"id":id,"provider":"claude","label":"Work"})
        );
        for bad in [
            json!({"selected":{"claude":id},"accounts":[]}),
            json!({"selected":{},"accounts":[{"id":"short","provider":"claude","label":"x"}]}),
            json!({"selected":null,"accounts":[]}),
            json!({"selected":{},"accounts":[],"scopes":{"relative":{}}}),
            json!({"selected":{},"accounts":[],"scopes":[{}]}),
            json!({"selected":{},"accounts":[{"id":id.to_uppercase(),"provider":"claude","label":"x"}]}),
        ] {
            assert!(parse(bad.to_string().as_bytes()).is_none(), "{bad}");
        }
    }
}
