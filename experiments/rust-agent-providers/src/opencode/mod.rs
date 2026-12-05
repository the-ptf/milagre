//! OpenCode, through the local server every OpenCode Chat on this computer shares (`opencode-session.cjs`,
//! `opencode-server.cjs`, `opencode-events.cjs`, `opencode-model-list.cjs`).
mod asks;
pub mod events;
pub mod http;
pub mod js;
pub mod lease;
pub mod models;
pub mod permissions;
mod routing;
pub mod server;
mod session;
pub mod start;
mod starting;
pub mod steps;

use crate::adapter::{sessions, Adapter, Check, Command, Commands, Driver, SessionFuture, Sink};
use lease::Servers;
pub use permissions::{BabysitCheck, Policy, RiskCheck};
use serde_json::Value;
use server::Launch;
use start::CatalogWait;
use std::{path::PathBuf, sync::Arc, time::Duration};

pub use asks::form_answer;

/// Everything the OpenCode adapter needs from its owner, captured once.
#[derive(Clone)]
pub struct Config {
    /// The `opencode` program; `None` when it isn't installed, so every turn fails with Node's notice.
    pub program: Option<PathBuf>,
    /// The session environment Node passes as `env`: HOME, PATH, USER, the OpenCode profile dirs and the rest of
    /// what the owner captured. The shared server gets it without the Chat's own browser variables.
    pub env: Vec<(String, String)>,
    /// `sessionInstructions(...)`, computed by the owner; the session adds its workspace note.
    pub instructions: String,
    /// Where Milagre's bundled skills live: reading them is always allowed and shows as a skill step.
    pub skills_directory: Option<String>,
    /// The directory the shared server runs in (`os.tmpdir()`'s real path in Node).
    pub server_cwd: PathBuf,
    /// The command classifiers; without them the session fails safe.
    pub policy: Policy,
    /// The running servers, shared by every session of this adapter.
    pub servers: Servers,
    pub interrupt_grace: Duration,
    pub wake_wait: Duration,
    pub start_slow: Duration,
    pub start_limit: Duration,
    pub catalog_wait: CatalogWait,
    /// SessionManager's idle close after a turn ends.
    pub idle: Duration,
}

impl Config {
    /// Node's timings for `program` with `env`.
    pub fn new(
        program: Option<PathBuf>,
        env: Vec<(String, String)>,
        instructions: String,
        server_cwd: PathBuf,
    ) -> Self {
        Config {
            program,
            env,
            instructions,
            skills_directory: None,
            server_cwd,
            policy: Policy::default(),
            servers: Servers::default(),
            interrupt_grace: Duration::from_millis(3000),
            wake_wait: Duration::from_millis(15_000),
            start_slow: Duration::from_secs(10),
            start_limit: Duration::from_secs(5 * 60),
            catalog_wait: CatalogWait::default(),
            idle: crate::adapter::IDLE_AFTER,
        }
    }

    /// `listOpenCodeModels` on one of `servers`: the Go and Zen models OpenCode offers, `None` when it isn't there
    /// or lists neither.
    pub async fn list_models(&self) -> Option<Vec<Value>> {
        let launch = self.launch()?;
        let lease = self.servers.lease(&launch).await.ok()?;
        let catalog = start::read_catalog(&lease.server, "", self.catalog_wait).await;
        lease.release();
        models::list_from_catalog(&Value::Array(catalog.ok()?))
    }

    pub(crate) fn launch(&self) -> Option<Launch> {
        Some(Launch {
            program: self.program.clone()?,
            env: self
                .env
                .iter()
                .filter(|(key, _)| key != "MILAGRE_BROWSER_OWNER" && key != "AGENT_BROWSER_SESSION")
                .cloned()
                .collect(),
            cwd: self.server_cwd.clone(),
        })
    }
}

/// The OpenCode [`Driver`].
pub struct OpenCodeDriver {
    config: Arc<Config>,
}

impl OpenCodeDriver {
    pub fn config(&self) -> &Config {
        &self.config
    }

    /// `stopOpenCodeServers`: stops the shared servers, for an owner shutting down.
    pub async fn stop_servers(&self) {
        self.config.servers.stop_all().await;
    }
}

impl Driver for OpenCodeDriver {
    fn name(&self) -> &'static str {
        session::PROVIDER
    }

    fn run(self: Arc<Self>, commands: Commands, sink: Sink) -> SessionFuture {
        let config = self.config.clone();
        Box::pin(async move {
            sessions(commands, &sink, |queued, commands| {
                let (config, sink) = (config.clone(), sink.clone());
                async move {
                    let Some(Command::Start { turn, request }) = queued.front() else {
                        return (commands, Vec::new());
                    };
                    session::Session::new(config, sink, *turn, request)
                        .run(queued, commands)
                        .await
                }
            })
            .await
        })
    }
}

/// The OpenCode adapter for one owner.
pub fn adapter(
    config: Config,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<OpenCodeDriver> {
    Adapter::new(
        OpenCodeDriver {
            config: Arc::new(config),
        },
        check,
        lifetime,
    )
}
