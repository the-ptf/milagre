//! The configured adapters of `milagre-agent-providers` (OpenCode, Pi, Antigravity, Kiro and Grok) for the profile
//! owner. As for Claude and Codex, the owner captures each launch once and no request field selects an executable,
//! account, environment or instruction bundle.
use crate::{
    instructions::Bundle,
    profile_providers::{Adapter, Check, Launch},
};
pub use milagre_agent_providers::acp::{profiles::grok_gate, Vendor};
pub use milagre_agent_providers::pi::ModelSource as PiModels;
use milagre_agent_providers::{
    acp,
    opencode::{self, lease::Servers},
    pi,
};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::Instant,
};

/// One provider CLI captured by the owner. These providers have no per-account folder in Milagre: they read their
/// sign-in from `HOME`, or from a profile their module derives from it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentLaunch {
    /// The CLI, as an absolute path.
    pub program: PathBuf,
    /// `HOME` for the CLI.
    pub home: PathBuf,
    /// `PATH` for the CLI and the tools it runs.
    pub path: String,
    /// `USER` and `LOGNAME`.
    pub user_name: String,
}

impl AgentLaunch {
    fn env(&self) -> Vec<(String, String)> {
        vec![
            ("HOME".into(), self.home.to_string_lossy().into_owned()),
            ("PATH".into(), self.path.clone()),
            ("USER".into(), self.user_name.clone()),
            ("LOGNAME".into(), self.user_name.clone()),
        ]
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn bundle(skills_directory: &Path) -> Result<Bundle, String> {
    let skills = skills_directory.canonicalize().map_err(text)?;
    let writing = std::fs::read_to_string(skills.join("tldr/default.md")).map_err(text)?;
    Bundle::new(
        skills
            .to_str()
            .ok_or("The bundled skills path isn't UTF-8")?,
        &writing,
    )
    .map_err(text)
}

/// `sessionInstructions(...)` for an ordinary Chat: the bundled skills under `skills_directory`, TLDR on or off.
pub fn session_instructions(skills_directory: &Path, tldr_enabled: bool) -> Result<String, String> {
    Ok(bundle(skills_directory)?.milagre_instructions(tldr_enabled, None, false))
}

/// `listPiModels` for one owner: every Pi adapter shares its few minutes' cache of hosted models.
pub fn pi_models() -> PiModels {
    pi::listing::model_source()
}

/// Pi with TLDR on or off, run from the Milagre-owned Pi profile in `launch.config_directory`
/// (`PI_CODING_AGENT_DIR`). Pi reads the user's sign-ins from `$HOME/.pi/agent`, linked into that profile.
pub fn pi(
    launch: &Launch,
    skills_directory: &Path,
    tldr_enabled: bool,
    models: PiModels,
    lifetime: Arc<dyn Send + Sync>,
    check: Check,
) -> Result<Adapter, String> {
    let bundle = bundle(skills_directory)?;
    let instructions = pi::Instructions {
        hosted: bundle.milagre_instructions(tldr_enabled, None, false),
        local: bundle.local_model_instructions(tldr_enabled, None),
    };
    let env: BTreeMap<String, String> = [
        ("HOME", launch.home.to_string_lossy().into_owned()),
        ("PATH", launch.path.clone()),
        ("USER", launch.user_name.clone()),
        ("LOGNAME", launch.user_name.clone()),
    ]
    .into_iter()
    .map(|(name, value)| (name.to_owned(), value))
    .collect();
    let mut config = pi::PiConfig::new(
        Some(launch.program.clone()),
        env,
        launch.config_directory.clone(),
        instructions,
        models,
    );
    config.skills = Some(skills_directory.canonicalize().map_err(text)?);
    let adapter = pi::adapter(config, Some(check), Some(lifetime));
    let monitor = adapter.monitor();
    Ok(Adapter {
        provider: Box::new(adapter),
        stopped: Box::new(move |timeout| monitor.wait_stopped(timeout)),
    })
}

/// OpenCode with TLDR on or off. Every adapter of one owner shares `servers`, so the owner runs one `opencode serve`
/// per program as Node does, whatever the Project.
pub fn opencode(
    launch: &AgentLaunch,
    skills_directory: &Path,
    tldr_enabled: bool,
    servers: OpenCodeServers,
    lifetime: Arc<dyn Send + Sync>,
    check: Check,
) -> Result<Adapter, String> {
    let temp = std::env::temp_dir().canonicalize().map_err(text)?;
    let mut config = opencode::Config::new(
        Some(launch.program.clone()),
        launch.env(),
        session_instructions(skills_directory, tldr_enabled)?,
        temp,
    );
    config.skills_directory = Some(
        skills_directory
            .canonicalize()
            .map_err(text)?
            .to_string_lossy()
            .into_owned(),
    );
    config.servers = servers.servers.clone();
    let adapter = opencode::adapter(config, Some(check), Some(lifetime));
    let monitor = adapter.monitor();
    Ok(Adapter {
        provider: Box::new(adapter),
        stopped: Box::new(move |timeout| {
            let deadline = Instant::now() + timeout;
            monitor.wait_stopped(timeout) && servers.stop(deadline)
        }),
    })
}

/// The OpenCode servers every adapter of one owner shares, stopped once with the owner.
#[derive(Clone, Default)]
pub struct OpenCodeServers {
    pub(crate) servers: Servers,
    stopped: Arc<AtomicBool>,
}

impl OpenCodeServers {
    /// Stops the shared OpenCode servers once the owner's sessions are gone: `true` when every server exited by
    /// `deadline`. Asked again (the owner checks its drains twice), it answers at once.
    fn stop(&self, deadline: Instant) -> bool {
        if self.stopped.load(Ordering::SeqCst) && self.servers.running() == 0 {
            return true;
        }
        let (done, exited) = mpsc::channel();
        let (servers, stopped) = (self.servers.clone(), self.stopped.clone());
        milagre_agent_providers::adapter::runtime().spawn(async move {
            servers.stop_all().await;
            stopped.store(true, Ordering::SeqCst);
            let _ = done.send(());
        });
        exited
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .is_ok()
    }
}

/// The session config of Antigravity, Kiro or Grok. `profile` is the folder Milagre owns for the agent: Antigravity's
/// account folder (`GEMINI_HOME`) and Grok's profile (`GROK_HOME`), both already prepared by the app; Kiro has none
/// and reads `~/.kiro` from `HOME`.
pub fn acp_config(
    vendor: Vendor,
    launch: &AgentLaunch,
    profile: Option<&Path>,
    instructions: String,
    client_version: &str,
) -> Result<acp::AcpConfig, String> {
    let mut env = launch.env();
    let variable = match vendor {
        Vendor::Antigravity => Some("GEMINI_HOME"),
        Vendor::Grok => Some("GROK_HOME"),
        Vendor::Kiro => None,
    };
    match (variable, profile) {
        (Some(variable), Some(profile)) => {
            prepare_profile(vendor, launch, profile)?;
            env.push((variable.into(), profile.to_string_lossy().into_owned()))
        }
        (None, None) => {}
        _ => return Err(format!("{} has the wrong profile folder", vendor.name())),
    }
    let mut config = acp::AcpConfig::new(
        Some(launch.program.to_string_lossy().into_owned()),
        env,
        instructions,
    );
    config.client_version = client_version.to_owned();
    if vendor == Vendor::Antigravity {
        config.temp_root = Some(
            std::env::temp_dir()
                .canonicalize()
                .map_err(text)?
                .join("milagre-antigravity"),
        );
    }
    Ok(config)
}

/// The command Grok's hook runs: this executable's `grok-gate`, which answers with [`grok_gate`].
fn grok_gate_command() -> Result<String, String> {
    let program = std::env::current_exe().map_err(text)?;
    Ok(format!("\"{}\" grok-gate", program.display()))
}

fn prepare_profile(vendor: Vendor, launch: &AgentLaunch, profile: &Path) -> Result<(), String> {
    match vendor {
        Vendor::Antigravity => {
            acp::profiles::prepare_antigravity_profile(profile, &launch.home).map_err(text)
        }
        Vendor::Grok => grok_gate_command()
            .and_then(|gate| {
                acp::profiles::prepare_grok_profile(profile, &launch.home.join(".grok"), &gate)
                    .map_err(text)
            })
            .map_err(|error| format!("Milagre couldn't set up Grok's profile: {error}")),
        Vendor::Kiro => Ok(()),
    }
}

/// Antigravity, Kiro or Grok with TLDR on or off, from [`acp_config`]. An Antigravity session records the models it
/// offered in `report`.
#[allow(clippy::too_many_arguments)] // -- one launch capture plus the per-adapter choices, as `codex` takes them
pub fn acp(
    vendor: Vendor,
    launch: &AgentLaunch,
    profile: Option<&Path>,
    skills_directory: &Path,
    tldr_enabled: bool,
    client_version: &str,
    report: Option<acp::discovery::AntigravityReport>,
    lifetime: Arc<dyn Send + Sync>,
    check: Check,
) -> Result<Adapter, String> {
    let skills = skills_directory.canonicalize().map_err(text)?;
    let instructions = bundle(&skills)?.milagre_instructions(tldr_enabled, None, false);
    let mut config = acp_config(vendor, launch, profile, instructions, client_version)?;
    config.skills_directory = Some(skills.to_string_lossy().into_owned());
    config.antigravity_report = report.filter(|_| vendor == Vendor::Antigravity);
    let adapter = acp::adapter(vendor, config, Some(check), Some(lifetime));
    let monitor = adapter.monitor();
    Ok(Adapter {
        provider: Box::new(adapter),
        stopped: Box::new(move |timeout| monitor.wait_stopped(timeout)),
    })
}
