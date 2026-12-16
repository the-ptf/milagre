//! The models an ACP agent's signed-in account offers, read from an empty session without a prompt or tools:
//! `kiro-model-list.cjs`, `grok-model-list.cjs`, `antigravity-model-list.cjs` and models.cjs
//! `listAntigravityModels`.
use super::{
    models::{antigravity_models, grok_models, grok_options_from, kiro_models},
    process::{escaped_descendants, make_temp_dir, signal_descendants},
    AcpConfig, Vendor,
};
use milagre_acp::{
    events::{read_config_options, AcpEventState},
    AcpRpc, ServerEvent, SpawnOptions,
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::time::Instant;

const TIMEOUT: Duration = Duration::from_secs(25);
const REFUSED: &str = "Model discovery cannot run tools.";
const CLIENT_METHODS: [&str; 8] = [
    "session/request_permission",
    "fs/read_text_file",
    "fs/write_text_file",
    "terminal/create",
    "terminal/output",
    "terminal/wait_for_exit",
    "terminal/kill",
    "terminal/release",
];

/// models.cjs `reportedAntigravity` for the one account a launch runs: the models its last session (or discovery)
/// offered and its current one. Shared by the model list and every Antigravity session.
#[derive(Clone, Default)]
pub struct AntigravityReport(Arc<Mutex<Option<Reported>>>);

type Reported = (Value, Option<String>);

impl AntigravityReport {
    /// `recordAntigravityModels`: kept only when the session offered at least one model.
    pub fn record(&self, offered: Option<&Value>, current: Option<&Value>) {
        if let Some(offered) =
            offered.filter(|offered| offered.as_array().is_some_and(|list| !list.is_empty()))
        {
            *self.0.lock().unwrap() = Some((
                offered.clone(),
                current.and_then(Value::as_str).map(str::to_owned),
            ));
        }
    }

    /// `forgetAntigravityModels`.
    pub fn forget(&self) {
        *self.0.lock().unwrap() = None;
    }

    fn get(&self) -> Option<Reported> {
        self.0.lock().unwrap().clone()
    }
}

/// A folder removed once discovery ends.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn scratch(vendor: Vendor, config: &AcpConfig) -> std::io::Result<Scratch> {
    match vendor {
        Vendor::Antigravity => {
            let root = config
                .temp_root
                .clone()
                .unwrap_or_else(|| std::env::temp_dir().join("milagre-antigravity"));
            make_temp_dir(&root, "models").map(Scratch)
        }
        Vendor::Kiro | Vendor::Grok => {
            let kind = if vendor == Vendor::Kiro {
                "kiro"
            } else {
                "grok"
            };
            make_temp_dir(&std::env::temp_dir(), &format!("milagre-{kind}-models")).map(Scratch)
        }
    }
}

async fn request(
    rpc: &AcpRpc,
    method: &str,
    params: Value,
    deadline: Instant,
) -> Result<Value, String> {
    let left = deadline
        .saturating_duration_since(Instant::now())
        .max(Duration::from_millis(1));
    rpc.request_with_timeout(method, params, Some(left))
        .await
        .map_err(|error| error.to_string())
}

/// The empty session's `session/new` answer; Kiro's session is deleted again, since Kiro keeps its sessions.
async fn empty_session(vendor: Vendor, config: &AcpConfig, cwd: &Path) -> Result<Value, String> {
    let command = config.command.as_deref().ok_or("No agent CLI")?;
    let tmpdir = (vendor == Vendor::Antigravity).then(|| cwd.to_string_lossy().into_owned());
    let launch = vendor.spawn(
        command,
        config.args.as_deref(),
        config.harness.as_deref(),
        &config.env,
        tmpdir.as_deref(),
        config.platform,
    );
    let options = SpawnOptions::new(launch.command)
        .args(launch.args)
        .cwd(cwd)
        .env(launch.env)
        .owned_server_methods(CLIENT_METHODS);
    let (rpc, mut events) = AcpRpc::spawn(options).map_err(|error| error.to_string())?;
    let answering = rpc.clone();
    let drain = tokio::spawn(async move {
        while let Some(event) = events.recv().await {
            if let ServerEvent::Request(request) = event {
                let _ = answering.respond_error(&request.id, REFUSED).await;
            }
        }
    });
    let deadline = Instant::now() + TIMEOUT;
    let session = async {
        request(
            &rpc,
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": { "name": "milagre", "title": "Milagre", "version": config.client_version },
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
            }),
            deadline,
        )
        .await?;
        let session = request(
            &rpc,
            "session/new",
            json!({ "cwd": cwd, "mcpServers": [] }),
            deadline,
        )
        .await?;
        if vendor == Vendor::Kiro {
            if let Some(id) = session["sessionId"].as_str() {
                let _ = request(&rpc, "session/delete", json!({ "sessionId": id }), deadline).await;
            }
        }
        Ok(session)
    }
    .await;
    let escaped = match rpc.pid() {
        Some(pid) => escaped_descendants(pid).await,
        None => Vec::new(),
    };
    signal_descendants(&escaped, libc::SIGTERM);
    rpc.close().await;
    signal_descendants(&escaped, libc::SIGKILL);
    drain.abort();
    session
}

/// The `model` option an empty session reported: its options and current value.
async fn offered(
    vendor: Vendor,
    config: &AcpConfig,
) -> Result<(Value, Value, Option<Value>), String> {
    let folder = scratch(vendor, config).map_err(|error| error.to_string())?;
    let session = empty_session(vendor, config, &folder.0).await?;
    let mut state = AcpEventState::new(Value::Null);
    read_config_options(&session["configOptions"], &mut state);
    Ok((
        session,
        state.field("models").cloned().unwrap_or(Value::Null),
        state.field("model").cloned(),
    ))
}

fn listed(models: Vec<Value>) -> Option<Vec<Value>> {
    (!models.is_empty()).then_some(models)
}

/// `listKiroModels`: `None` when kiro-cli doesn't answer or offers nothing.
pub async fn list_kiro_models(config: &AcpConfig) -> Option<Vec<Value>> {
    config.command.as_ref()?;
    let (_, models, _) = offered(Vendor::Kiro, config).await.ok()?;
    models
        .as_array()
        .filter(|models| !models.is_empty())
        .and_then(|_| listed(kiro_models(&models)))
}

/// `listGrokModels`: the session's `models.availableModels`, else its `model` option; `None` when `grok` doesn't
/// answer or offers nothing.
pub async fn list_grok_models(config: &AcpConfig) -> Option<Vec<Value>> {
    config.command.as_ref()?;
    let (session, models, _) = offered(Vendor::Grok, config).await.ok()?;
    let options = grok_options_from(&session["models"]["availableModels"]);
    if !options.is_empty() {
        return listed(grok_models(&Value::Array(options)));
    }
    models
        .as_array()
        .filter(|models| !models.is_empty())
        .and_then(|_| listed(grok_models(&models)))
}

/// `listAntigravityModels`: a signed-in account without a report yet is asked once; the result is the families of
/// what it last reported, or the catalog.
pub async fn list_antigravity_models(config: &AcpConfig, report: &AntigravityReport) -> Vec<Value> {
    let signed_in = config
        .env
        .iter()
        .rev()
        .find(|(name, _)| name == "GEMINI_HOME")
        .is_some_and(|(_, home)| {
            !home.is_empty()
                && Path::new(home)
                    .join("antigravity-acp/acp_token.json")
                    .exists()
        });
    if report.get().is_none() && config.command.is_some() && signed_in {
        if let Ok((_, models, current)) = offered(Vendor::Antigravity, config).await {
            if report.get().is_none() {
                report.record(Some(&models), current.as_ref());
            }
        }
    }
    let (offered, current) = report.get().unwrap_or((Value::Null, None));
    antigravity_models(&offered, current.as_deref())
}
