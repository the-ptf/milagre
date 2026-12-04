//! Pi in RPC mode (`pi-session.cjs`, `pi-rpc.cjs`, `pi-events.cjs`, `pi-extension.cjs`, `pi-profile.cjs`): local
//! Ollama models and every hosted provider Pi is connected to, run from a Milagre-owned profile whose extension sends
//! each tool call that can change something to Milagre first.
mod events;
pub mod js;
pub mod listing;
pub mod models;
pub mod profile;
mod rpc;
mod session;
pub mod tools;

use crate::adapter::{Adapter, Check, Command, Commands, Driver, SessionFuture, Sink};
use milagre_owner_store::chat_host::TurnId;
use serde_json::Value;
use std::{
    collections::{BTreeMap, VecDeque},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

/// The two texts `sessionInstructions(...)` gives a Pi session: Milagre's normal prompt for a hosted model and the
/// small one for a local model (`localModelInstructions`). The owner computes both.
#[derive(Clone, Debug, Default)]
pub struct Instructions {
    pub hosted: String,
    pub local: String,
}

/// What a model list is asked for (`syncModels({ command, profile, env })`).
#[derive(Clone, Debug)]
pub struct ModelQuery {
    pub program: PathBuf,
    pub profile: PathBuf,
    pub env: BTreeMap<String, String>,
}

/// `listPiModels`'s answer: Ollama's entries (`None` when Ollama didn't answer), Milagre's models, and the providers
/// left out of Pi.
#[derive(Clone, Debug, Default)]
pub struct ModelList {
    pub local: Option<Vec<Value>>,
    pub models: Vec<Value>,
    pub hidden: Vec<String>,
}

/// Lists Pi's models for a session about to start; may block (it runs on a blocking thread).
pub type ModelSource = Arc<dyn Fn(&ModelQuery) -> Result<ModelList, String> + Send + Sync>;

/// The command classifiers Node's session consults: `commandRisk` (`command-risk.cjs`) and `writesRemote`
/// (`babysit-guard.cjs`). Without one, every command asks in Auto and never offers Always allow in this Chat.
pub trait CommandPolicy: Send + Sync {
    /// `None` for a command that stays in the Chat's folders, else why it is risky (lower case, no period).
    fn risk(&self, command: &str, cwd: &str, roots: &[String]) -> Option<String>;
    /// Whether the command writes somewhere remote (a push, a PR comment).
    fn writes_remote(&self, command: &str) -> bool;
}

/// Everything a Pi session needs, captured once by the owner: nothing is read from the ambient environment.
#[derive(Clone)]
pub struct PiConfig {
    /// The `pi` executable; `None` when it isn't installed (each turn then says how to install it).
    pub program: Option<PathBuf>,
    /// Arguments before Milagre's own, as Node's session `args`.
    pub args: Vec<String>,
    /// The environment the owner captured (HOME, PATH, USER, provider keys, …), before the profile's variables.
    pub env: BTreeMap<String, String>,
    /// The Milagre-owned Pi profile (`PI_CODING_AGENT_DIR`), where the extension is written.
    pub profile: PathBuf,
    pub instructions: Instructions,
    /// Milagre's bundled skills, for showing a skill read as one and letting reads inside it run.
    pub skills: Option<PathBuf>,
    pub models: ModelSource,
    pub commands: Option<Arc<dyn CommandPolicy>>,
    /// How long Stop waits for Pi to settle before stopping the process (Node's `interruptGraceMs`).
    pub interrupt_grace: Duration,
    /// SessionManager's idle close after a turn ends.
    pub idle: Duration,
    /// `watchStart`: when the Chat shows that it waits for Pi, and when it stops waiting.
    pub start_slow: Duration,
    pub start_limit: Duration,
}

impl PiConfig {
    /// A config with Node's timings.
    pub fn new(
        program: Option<PathBuf>,
        env: BTreeMap<String, String>,
        profile: PathBuf,
        instructions: Instructions,
        models: ModelSource,
    ) -> PiConfig {
        PiConfig {
            program,
            args: Vec::new(),
            env,
            profile,
            instructions,
            skills: None,
            models,
            commands: None,
            interrupt_grace: Duration::from_millis(3000),
            idle: Duration::from_secs(10 * 60),
            start_slow: Duration::from_secs(10),
            start_limit: Duration::from_secs(5 * 60),
        }
    }

    /// The environment Pi runs with (`piEnvironment`).
    pub fn environment(&self) -> BTreeMap<String, String> {
        profile::pi_environment(&self.env, &self.profile)
    }
}

/// Pi's session logic for [`Adapter`].
pub struct PiDriver {
    config: Arc<PiConfig>,
}

/// Pi as a ChatHost provider.
pub fn adapter(
    config: PiConfig,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> Adapter<PiDriver> {
    Adapter::new(
        PiDriver {
            config: Arc::new(config),
        },
        check,
        lifetime,
    )
}

impl Driver for PiDriver {
    fn name(&self) -> &'static str {
        "pi"
    }

    fn run(self: Arc<Self>, commands: Commands, sink: Sink) -> SessionFuture {
        let (done, finished) = tokio::sync::oneshot::channel::<()>();
        let config = self.config.clone();
        let spawned = std::thread::Builder::new()
            .name("milagre-pi-session".into())
            .spawn(move || {
                let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                else {
                    return;
                };
                tokio::task::LocalSet::new().block_on(&runtime, drive(config, commands, sink));
                let _ = done.send(());
            });
        Box::pin(async move {
            if spawned.is_err() || finished.await.is_err() {
                panic!("Pi's session thread stopped.");
            }
        })
    }
}

/// One generation: a Pi session per run of turns, a new one for the turns a closed session couldn't take, until
/// nothing is left to start.
async fn drive(config: Arc<PiConfig>, mut commands: Commands, sink: Sink) {
    let mut queued: VecDeque<Command> = VecDeque::new();
    loop {
        if !matches!(queued.front(), Some(Command::Start { .. })) {
            match commands.recv().await {
                Some(Command::Start { turn, request }) => {
                    queued.push_front(Command::Start { turn, request })
                }
                Some(Command::Permission { receipt, .. } | Command::Question { receipt, .. }) => {
                    receipt.settle_bool(false);
                    continue;
                }
                Some(Command::Interrupt { .. }) => continue,
                Some(Command::Close) | None => return,
            }
        }
        let fresh = session::run(
            config.clone(),
            sink.clone(),
            &mut commands,
            std::mem::take(&mut queued),
        )
        .await;
        queued.extend(
            fresh
                .into_iter()
                .map(|(turn, request): (TurnId, Value)| Command::Start { turn, request }),
        );
        if queued.is_empty() {
            commands.close();
            while let Ok(command) = commands.try_recv() {
                match command {
                    Command::Start { .. } => queued.push_back(command),
                    Command::Permission { receipt, .. } | Command::Question { receipt, .. } => {
                        receipt.settle_bool(false)
                    }
                    Command::Interrupt { .. } | Command::Close => {}
                }
            }
            if queued.is_empty() {
                return;
            }
        }
    }
}
