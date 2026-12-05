//! Antigravity, Kiro and Grok over the Agent Client Protocol: `acp-session.cjs` (AcpSession) with each agent's
//! config, on [`milagre_acp`]'s transport and event mapper. One [`AcpDriver`] runs every Chat of one agent; each
//! Chat's session is one generation of the [`Adapter`].
mod ask;
pub mod discovery;
pub mod models;
pub mod permission;
pub(crate) mod process;
pub mod profiles;
mod session;
mod start;
pub mod vendor;

use crate::adapter::{Adapter, Check, Commands, Driver, SessionFuture, Sink};
use std::{path::PathBuf, sync::Arc, time::Duration};
pub use vendor::{Platform, Vendor};

/// permissions.cjs `writesRemote(command)`: whether a command writes somewhere outside this computer.
pub type WritesRemote = Arc<dyn Fn(&str) -> bool + Send + Sync>;
/// command-risk.cjs `commandRisk(command, { cwd, roots })`: `None` for a command that stays inside the worktree,
/// otherwise why it is risky.
pub type CommandRisk = Arc<dyn Fn(&str, &str, &[String]) -> Option<String> + Send + Sync>;

/// How one agent's sessions launch, as the owner captured it once.
#[derive(Clone)]
pub struct AcpConfig {
    /// The agent's executable; `None` answers every turn with the missing-CLI notice.
    pub command: Option<String>,
    /// Launch arguments; `None` uses the agent's own (Kiro's `acp --agent-engine v3`, Grok's stdio agent).
    pub args: Option<Vec<String>>,
    /// Antigravity's harness binary; `None` puts it beside `command`.
    pub harness: Option<String>,
    /// The environment the session's `env` holds (HOME, PATH, USER and the agent's profile variables). Never read
    /// from this process.
    pub env: Vec<(String, String)>,
    /// `sessionInstructions(session)`, which the first prompt of each process carries.
    pub instructions: String,
    /// Milagre's bundled skills folder, so a read of a skill's SKILL.md shows as that skill.
    pub skills_directory: Option<String>,
    /// Antigravity's temp root (Node: `os.tmpdir()/milagre-antigravity`); each process gets a directory in it.
    pub temp_root: Option<PathBuf>,
    /// The version `initialize` reports.
    pub client_version: String,
    /// How long Stop waits for the agent to end the turn before the process tree is stopped.
    pub interrupt_grace: Duration,
    /// permissions.cjs `writesRemote`. Without one every command counts as writing remote: allow-for-chat is not
    /// offered for commands and an allow covers one call.
    pub writes_remote: Option<WritesRemote>,
    /// command-risk.cjs `commandRisk` (Kiro and Grok in Auto). Without one Auto asks before each command.
    pub command_risk: Option<CommandRisk>,
    /// The platform whose launch details apply.
    pub platform: Platform,
    /// SessionManager's idle close after a turn ends.
    pub idle: Duration,
    /// Where an Antigravity session records the models it offered, for the model list.
    pub antigravity_report: Option<discovery::AntigravityReport>,
}

impl AcpConfig {
    /// A config with Node's defaults: no harness, no classifiers, a 3 s interrupt grace.
    pub fn new(command: Option<String>, env: Vec<(String, String)>, instructions: String) -> Self {
        AcpConfig {
            command,
            args: None,
            harness: None,
            env,
            instructions,
            skills_directory: None,
            temp_root: None,
            client_version: "0.0.0".into(),
            interrupt_grace: Duration::from_millis(3000),
            writes_remote: None,
            command_risk: None,
            platform: Platform::current(),
            idle: crate::adapter::IDLE_AFTER,
            antigravity_report: None,
        }
    }
}

/// The [`Driver`] of one ACP agent.
pub struct AcpDriver {
    vendor: Vendor,
    config: AcpConfig,
}

impl AcpDriver {
    pub fn new(vendor: Vendor, config: AcpConfig) -> Self {
        AcpDriver { vendor, config }
    }

    pub fn vendor(&self) -> Vendor {
        self.vendor
    }
}

impl Driver for AcpDriver {
    fn name(&self) -> &'static str {
        self.vendor.provider()
    }

    fn run(self: Arc<Self>, commands: Commands, sink: Sink) -> SessionFuture {
        Box::pin(async move {
            crate::adapter::sessions(commands, &sink, |queued, commands| {
                session::run(self.clone(), sink.clone(), queued, commands)
            })
            .await
        })
    }
}

/// The provider for `vendor`'s Chats.
pub fn adapter(
    vendor: Vendor,
    config: AcpConfig,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<AcpDriver> {
    Adapter::new(AcpDriver::new(vendor, config), check, lifetime)
}

/// Antigravity's provider.
pub fn antigravity(
    config: AcpConfig,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<AcpDriver> {
    adapter(Vendor::Antigravity, config, check, lifetime)
}

/// Kiro's provider.
pub fn kiro(
    config: AcpConfig,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<AcpDriver> {
    adapter(Vendor::Kiro, config, check, lifetime)
}

/// Grok's provider.
pub fn grok(
    config: AcpConfig,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<AcpDriver> {
    adapter(Vendor::Grok, config, check, lifetime)
}
