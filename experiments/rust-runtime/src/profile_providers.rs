//! The configured Claude and Codex adapters for an owner of several Projects (the profile owner), one adapter per
//! Project. The owner captures each launch once; no request field selects an executable, account, environment or
//! instruction bundle, and no process starts before the owner admits a turn.
use crate::{
    claude_fixture::{ClaudeInstructionInputs, ClaudeLaunchContext, ClaudeProvider},
    configured_codex::CodexLaunchContext,
    instructions::{Bundle, HostNetwork},
};
use milagre_claude::launch::LaunchOptions;
use milagre_owner_store::{chat_host::Provider, Isolation};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

/// One provider CLI and the sign-in it runs with, captured by the owner at startup.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Launch {
    /// The CLI, as an absolute path.
    pub program: PathBuf,
    /// `HOME` for the CLI.
    pub home: PathBuf,
    /// `CLAUDE_CONFIG_DIR` or `CODEX_HOME`: the account folder the CLI reads its own sign-in from.
    pub config_directory: PathBuf,
    /// `PATH` for the CLI and the tools it runs.
    pub path: String,
    /// `USER` and `LOGNAME`.
    pub user_name: String,
}

/// Whether the owner still holds its data. Checked before every Claude and Codex launch and every Codex answer.
pub type Check = Arc<dyn Fn() -> Result<(), String> + Send + Sync>;

/// Waits up to the duration for every process the adapter started to exit; `true` once none is left.
pub type Stopped = Box<dyn Fn(Duration) -> bool + Send + Sync>;

/// A configured adapter for one Project folder, and how to wait for its processes.
pub struct Adapter {
    pub provider: Box<dyn Provider>,
    pub stopped: Stopped,
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Claude Code for `project` (a folder inside `isolation`), with the bundled skills under `skills_directory`.
/// `lifetime` is held by each running session until its process is reaped.
pub fn claude(
    isolation: &Isolation,
    project: &Path,
    launch: &Launch,
    skills_directory: &Path,
    lifetime: Arc<dyn Send + Sync>,
    check: Check,
) -> Result<Adapter, String> {
    let mut options = LaunchOptions::new(&launch.program);
    options.cwd = Some(project.to_owned());
    options.env = Some(vec![
        ("HOME".into(), launch.home.clone().into_os_string()),
        (
            "CLAUDE_CONFIG_DIR".into(),
            launch.config_directory.clone().into_os_string(),
        ),
        ("PATH".into(), launch.path.clone().into()),
        ("USER".into(), launch.user_name.clone().into()),
        ("LOGNAME".into(), launch.user_name.clone().into()),
    ]);
    let ordinary = ClaudeInstructionInputs::bundled(skills_directory, HostNetwork::default(), true)
        .map_err(text)?;
    let provider = ClaudeProvider::configured(ClaudeLaunchContext {
        isolation: isolation.clone(),
        project: project.to_owned(),
        launch: options,
        ordinary,
        lifetime: Some(lifetime),
        check: Some(check),
    })
    .map_err(text)?;
    let monitor = provider.monitor();
    Ok(Adapter {
        provider: Box::new(provider),
        stopped: Box::new(move |timeout| monitor.wait_drained(timeout)),
    })
}

/// Codex's app-server for `project` and one `model` with TLDR on or off (Codex's instructions are fixed per thread,
/// so the owner keeps one adapter per combination).
#[allow(clippy::too_many_arguments)]
pub fn codex(
    isolation: &Isolation,
    project: &Path,
    launch: &Launch,
    skills_directory: &Path,
    model: &str,
    tldr_enabled: bool,
    lifetime: Arc<dyn Send + Sync>,
    check: Check,
) -> Result<Adapter, String> {
    let skills = skills_directory.canonicalize().map_err(text)?;
    let writing = std::fs::read_to_string(skills.join("tldr/default.md")).map_err(text)?;
    let bundle = Bundle::new(
        skills
            .to_str()
            .ok_or("The bundled skills path isn't UTF-8")?,
        &writing,
    )
    .map_err(text)?;
    let provider = crate::codex_fixture::CodexFixture::configured(CodexLaunchContext {
        isolation: isolation.clone(),
        project: project.to_owned(),
        program: launch.program.clone(),
        home: launch.home.clone(),
        config_directory: launch.config_directory.clone(),
        path: launch.path.clone(),
        user_name: launch.user_name.clone(),
        model: model.to_owned(),
        developer_instructions: bundle.milagre_instructions(tldr_enabled, None, false),
        tldr_enabled,
        lifetime,
        check,
    })
    .map_err(text)?;
    let monitor = provider.monitor();
    Ok(Adapter {
        provider: Box::new(provider),
        stopped: Box::new(move |timeout| monitor.wait_drained(timeout)),
    })
}
