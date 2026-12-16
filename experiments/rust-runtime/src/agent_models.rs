//! `agent:models` for the profile owner: models.cjs `createModelCache` over the owner's launch capture. Claude,
//! Codex, Kiro, Grok and OpenCode are asked once and kept once they list something; Pi is read on every call;
//! Antigravity falls back to its catalog, so it is always listed. A provider the capture doesn't name lists `null`.
//! Claude is listed only while `claude auth status` doesn't say it is signed out (status.cjs `cliWhenLoggedIn`).
use crate::{
    agent_providers::{acp_config, AgentLaunch, OpenCodeServers, PiModels, Vendor},
    profile_providers::Launch,
};
use milagre_agent_providers::{
    acp::{discovery, models::sentence},
    opencode,
    pi::{Cancel, ModelQuery},
};
use milagre_claude::{client::ClaudeClient, launch::InitializeOptions, launch::LaunchOptions};
use milagre_providers::codex;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    io::Read,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const AUTH_TIMEOUT: Duration = Duration::from_secs(10);
const CODEX_FAST_TIER: &str = "priority";

/// The CLIs one owner run may list models from.
#[derive(Clone, Default)]
pub struct ModelLaunches {
    pub claude: Option<Launch>,
    pub codex: Option<Launch>,
    pub opencode: Option<AgentLaunch>,
    pub pi: Option<Launch>,
    pub antigravity: Option<Launch>,
    pub kiro: Option<AgentLaunch>,
    pub grok: Option<Launch>,
    pub client_version: String,
}

/// The owner's model lists, shared with the adapters that report or cache models too.
pub struct ModelCatalog {
    launches: ModelLaunches,
    servers: OpenCodeServers,
    pi_models: PiModels,
    report: discovery::AntigravityReport,
    kept: HashMap<&'static str, Mutex<Option<Vec<Value>>>>,
}

fn launch_env(launch: &Launch, account: Option<&str>) -> Vec<(String, String)> {
    let mut env = vec![(
        "HOME".to_owned(),
        launch.home.to_string_lossy().into_owned(),
    )];
    if let Some(variable) = account {
        env.push((
            variable.to_owned(),
            launch.config_directory.to_string_lossy().into_owned(),
        ));
    }
    env.extend([
        ("PATH".to_owned(), launch.path.clone()),
        ("USER".to_owned(), launch.user_name.clone()),
        ("LOGNAME".to_owned(), launch.user_name.clone()),
    ]);
    env
}

fn agent(launch: &Launch) -> AgentLaunch {
    AgentLaunch {
        program: launch.program.clone(),
        home: launch.home.clone(),
        path: launch.path.clone(),
        user_name: launch.user_name.clone(),
    }
}

fn listed(models: Vec<Value>) -> Option<Vec<Value>> {
    (!models.is_empty()).then_some(models)
}

impl ModelCatalog {
    pub fn new(launches: ModelLaunches) -> Self {
        let kept = ["claude", "codex", "kiro", "grok", "opencode"]
            .into_iter()
            .map(|provider| (provider, Mutex::new(None)))
            .collect();
        ModelCatalog {
            launches,
            servers: OpenCodeServers::default(),
            pi_models: crate::agent_providers::pi_models(),
            report: discovery::AntigravityReport::default(),
            kept,
        }
    }

    /// The OpenCode servers the model list leases, for the owner's OpenCode adapters.
    pub fn opencode_servers(&self) -> OpenCodeServers {
        self.servers.clone()
    }

    /// The hosted-model cache Pi's adapters share with the model list.
    pub fn pi_models(&self) -> PiModels {
        self.pi_models.clone()
    }

    /// Where Antigravity sessions record the models they offered.
    pub fn antigravity_report(&self) -> discovery::AntigravityReport {
        self.report.clone()
    }

    /// `{ claude, codex, antigravity, kiro, grok, opencode, pi }`. Blocks until every list is read.
    pub fn read(&self) -> Value {
        milagre_agent_providers::adapter::runtime().block_on(async {
            let (claude, codex, antigravity, kiro, grok, opencode, pi) = tokio::join!(
                self.kept("claude"),
                self.kept("codex"),
                self.antigravity(),
                self.kept("kiro"),
                self.kept("grok"),
                self.kept("opencode"),
                self.pi(),
            );
            json!({
                "claude": claude, "codex": codex, "antigravity": antigravity, "kiro": kiro,
                "grok": grok, "opencode": opencode, "pi": pi,
            })
        })
    }

    async fn kept(&self, provider: &'static str) -> Option<Vec<Value>> {
        let mut kept = self.kept[provider].lock().await;
        if kept.is_none() {
            *kept = match provider {
                "claude" => self.claude().await,
                "codex" => self.codex().await,
                "kiro" => self.acp(Vendor::Kiro).await,
                "grok" => self.acp(Vendor::Grok).await,
                _ => self.opencode().await,
            }
            .and_then(listed);
        }
        kept.clone()
    }

    async fn claude(&self) -> Option<Vec<Value>> {
        let launch = self.launches.claude.as_ref()?;
        let env = launch_env(launch, Some("CLAUDE_CONFIG_DIR"));
        let (program, auth_env) = (launch.program.clone(), env.clone());
        let signed_out =
            tokio::task::spawn_blocking(move || claude_signed_out(&program, &auth_env))
                .await
                .unwrap_or(false);
        if signed_out {
            return None;
        }
        let mut options = LaunchOptions::new(&launch.program);
        options.cwd = Some(launch.home.clone());
        options.env = Some(
            env.into_iter()
                .map(|(name, value)| (name.into(), value.into()))
                .collect(),
        );
        let (client, mut events) =
            ClaudeClient::spawn(&options, Default::default(), Default::default()).ok()?;
        let drain = tokio::spawn(async move { while events.recv().await.is_some() {} });
        let reply = client.initialize(&InitializeOptions::default()).await;
        client.close().await;
        drain.abort();
        Some(claude_models(reply.ok()?.payload["models"].as_array()?))
    }

    async fn codex(&self) -> Option<Vec<Value>> {
        let launch = self.launches.codex.as_ref()?;
        let spawn = codex::rpc::SpawnOptions::new(launch.program.as_os_str())
            .cwd(&launch.home)
            .env(
                launch_env(launch, Some("CODEX_HOME"))
                    .into_iter()
                    .chain([("LANG".to_owned(), "en_US.UTF-8".to_owned())]),
            );
        let options =
            codex::client::ConnectOptions::new(spawn, self.launches.client_version.clone());
        let (client, mut events) = codex::client::CodexClient::connect(options).await.ok()?;
        let drain = tokio::spawn(async move { while events.recv().await.is_some() {} });
        let entries = client.list_models().await;
        client.close().await;
        drain.abort();
        Some(codex_models(&entries.ok()?))
    }

    async fn acp(&self, vendor: Vendor) -> Option<Vec<Value>> {
        let config = match vendor {
            Vendor::Kiro => acp_config(
                vendor,
                self.launches.kiro.as_ref()?,
                None,
                String::new(),
                &self.launches.client_version,
            ),
            _ => {
                let launch = self.launches.grok.as_ref()?;
                acp_config(
                    vendor,
                    &agent(launch),
                    Some(&launch.config_directory),
                    String::new(),
                    &self.launches.client_version,
                )
            }
        }
        .ok()?;
        match vendor {
            Vendor::Kiro => discovery::list_kiro_models(&config).await,
            _ => discovery::list_grok_models(&config).await,
        }
    }

    async fn antigravity(&self) -> Vec<Value> {
        let config = self.launches.antigravity.as_ref().and_then(|launch| {
            acp_config(
                Vendor::Antigravity,
                &agent(launch),
                Some(&launch.config_directory),
                String::new(),
                &self.launches.client_version,
            )
            .ok()
        });
        match config {
            Some(config) => discovery::list_antigravity_models(&config, &self.report).await,
            None => milagre_agent_providers::acp::models::antigravity_models(&Value::Null, None),
        }
    }

    async fn opencode(&self) -> Option<Vec<Value>> {
        let launch = self.launches.opencode.as_ref()?;
        let temp = std::env::temp_dir().canonicalize().ok()?;
        let mut config = opencode::Config::new(
            Some(launch.program.clone()),
            launch_env_agent(launch),
            String::new(),
            temp,
        );
        config.servers = self.servers.servers.clone();
        config.list_models().await
    }

    async fn pi(&self) -> Option<Vec<Value>> {
        let launch = self.launches.pi.as_ref()?;
        let query = ModelQuery {
            program: launch.program.clone(),
            profile: launch.config_directory.clone(),
            env: launch_env(launch, None).into_iter().collect(),
        };
        let source = self.pi_models.clone();
        let models = tokio::task::spawn_blocking(move || source(&query, &Cancel::never()))
            .await
            .ok()?
            .ok()?;
        listed(models.models)
    }
}

fn launch_env_agent(launch: &AgentLaunch) -> Vec<(String, String)> {
    vec![
        (
            "HOME".to_owned(),
            launch.home.to_string_lossy().into_owned(),
        ),
        ("PATH".to_owned(), launch.path.clone()),
        ("USER".to_owned(), launch.user_name.clone()),
        ("LOGNAME".to_owned(), launch.user_name.clone()),
    ]
}

/// status.cjs `claudeLoggedOut`: `claude auth status` says a first-party account is signed out. Anything else,
/// including a failure, counts as signed in.
fn claude_signed_out(program: &std::path::Path, env: &[(String, String)]) -> bool {
    let Ok(mut child) = Command::new(program)
        .args(["auth", "status"])
        .env_clear()
        .envs(env.iter().map(|(name, value)| (name, value)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let deadline = Instant::now() + AUTH_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
    let mut text = String::new();
    if child
        .stdout
        .take()
        .is_some_and(|mut out| out.read_to_string(&mut text).is_ok())
    {
        if let Some(start) = text.find('{') {
            if let Ok(status) = serde_json::from_str::<Value>(&text[start..]) {
                return status["loggedIn"] == Value::Bool(false)
                    && status["apiProvider"] == "firstParty";
            }
        }
    }
    false
}

fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => milagre_owner_store::jsjson::to_string(other),
    }
}

/// models.cjs `plainId(id)`: without a trailing `[…]` and a trailing `-YYYYMMDD`.
fn plain_id(id: Option<&Value>) -> String {
    let mut id = match id {
        None | Some(Value::Null) => String::new(),
        other => js_string(other),
    };
    if id.ends_with(']') {
        if let Some(open) = id
            .char_indices()
            .find(|(at, c)| *c == '[' && *at < id.len() - 1 && !id[*at..].contains('\n'))
            .map(|(at, _)| at)
        {
            id.truncate(open);
        }
    }
    let bytes = id.as_bytes();
    if bytes.len() >= 9
        && bytes[bytes.len() - 9] == b'-'
        && bytes[bytes.len() - 8..].iter().all(u8::is_ascii_digit)
    {
        id.truncate(id.len() - 9);
    }
    id
}

fn text(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        other => js_string(other),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// models.cjs `claudeModels(infos)`: Claude Code's `supportedModels()` as Milagre's models, one per plain id.
pub fn claude_models(infos: &[Value]) -> Vec<Value> {
    let recommended = plain_id(
        infos
            .iter()
            .find(|info| info["value"] == "default")
            .and_then(|info| info.get("resolvedModel")),
    );
    let mut models: Vec<Value> = Vec::new();
    for info in infos {
        let value = js_string(info.get("value"));
        let id = plain_id(if value.starts_with("claude-") {
            info.get("value")
        } else {
            info.get("resolvedModel")
        });
        if value == "default"
            || !id.starts_with("claude-")
            || models.iter().any(|model| model["id"] == id.as_str())
        {
            continue;
        }
        let efforts: Vec<Value> = if truthy(info.get("supportsEffort")) {
            info["supportedEffortLevels"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        let mut model = Map::new();
        model.insert("id".into(), json!(id));
        let name = info
            .get("displayName")
            .filter(|name| truthy(Some(name)))
            .cloned()
            .unwrap_or_else(|| json!(id));
        model.insert("name".into(), name);
        model.insert(
            "description".into(),
            json!(sentence(&text(info.get("description")))),
        );
        model.insert("recommended".into(), json!(id == recommended));
        let ultracode = efforts.iter().any(|effort| effort == "xhigh");
        model.insert("efforts".into(), Value::Array(efforts));
        model.insert("ultracode".into(), json!(ultracode));
        model.insert(
            "fastMode".into(),
            json!(info["supportsFastMode"] == Value::Bool(true)),
        );
        models.push(Value::Object(model));
    }
    models
}

/// models.cjs `codexModels(entries)`: Codex's `model/list` as Milagre's models, hidden ones left out.
pub fn codex_models(entries: &[Value]) -> Vec<Value> {
    entries
        .iter()
        .filter(|model| truthy(model.get("id")) && model["hidden"] != Value::Bool(true))
        .map(|model| {
            let mut out = Map::new();
            out.insert("id".into(), model["id"].clone());
            let name = model
                .get("displayName")
                .filter(|name| truthy(Some(name)))
                .unwrap_or(&model["id"]);
            out.insert("name".into(), name.clone());
            out.insert(
                "description".into(),
                json!(sentence(&text(model.get("description")))),
            );
            out.insert(
                "recommended".into(),
                json!(model["isDefault"] == Value::Bool(true)),
            );
            let efforts: Vec<Value> = model["supportedReasoningEfforts"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|option| match option.get("reasoningEffort") {
                    Some(effort) if !effort.is_null() => effort.clone(),
                    _ => option.clone(),
                })
                .collect();
            out.insert("efforts".into(), Value::Array(efforts));
            if truthy(model.get("defaultReasoningEffort")) {
                out.insert(
                    "defaultEffort".into(),
                    model["defaultReasoningEffort"].clone(),
                );
            }
            out.insert("ultracode".into(), json!(false));
            let fast = model["serviceTiers"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|tier| tier["id"] == CODEX_FAST_TIER);
            out.insert("fastMode".into(), json!(fast));
            Value::Object(out)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_ids_drop_the_context_suffix_and_the_date() {
        assert_eq!(
            plain_id(Some(&json!("claude-opus-5-5[1m]"))),
            "claude-opus-5-5"
        );
        assert_eq!(
            plain_id(Some(&json!("claude-haiku-4-5-20251001"))),
            "claude-haiku-4-5"
        );
        assert_eq!(plain_id(Some(&json!("a[b]c[d]"))), "a");
        assert_eq!(plain_id(None), "");
    }

    #[test]
    fn claude_models_follow_node_order_and_capabilities() {
        let models = claude_models(&[
            json!({"value": "default", "resolvedModel": "claude-opus-5-5[1m]"}),
            json!({"value": "claude-opus-5-5", "displayName": "Opus 5.5", "description": "Most capable.", "supportsEffort": true, "supportedEffortLevels": ["low", "xhigh"], "supportsFastMode": true}),
            json!({"value": "sonnet", "resolvedModel": "claude-sonnet-5-20260101", "description": " Fast. "}),
        ]);
        assert_eq!(
            Value::Array(models),
            json!([
                {"id": "claude-opus-5-5", "name": "Opus 5.5", "description": "Most capable", "recommended": true, "efforts": ["low", "xhigh"], "ultracode": true, "fastMode": true},
                {"id": "claude-sonnet-5", "name": "claude-sonnet-5", "description": "Fast", "recommended": false, "efforts": [], "ultracode": false, "fastMode": false},
            ])
        );
    }
}
