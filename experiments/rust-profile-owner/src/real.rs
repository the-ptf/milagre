//! Real provider Chats on the profile owner (feature `real-providers`), turned on for one run by
//! `profile-owner serve ... --provider-launch FILE`. Without that option a `real-providers` build starts like any
//! other: read/settings only, no Chat command advertised.
//!
//! FILE is the owner's launch capture, a JSON object with exactly `skillsDirectory` (Milagre's bundled skills) and at
//! least one provider. `claude` and `codex` are each `{program, home, configDirectory, path, user}`: the CLI as an
//! absolute path, the `HOME` and account folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) it reads its own sign-in from, its
//! `PATH` and the user name. `pi`, `antigravity` and `grok` have the same keys, their `configDirectory` the folder
//! Milagre owns and prepares for them (`PI_CODING_AGENT_DIR`, `GEMINI_HOME`, `GROK_HOME`). `opencode` and `kiro` have
//! no account folder in Milagre and are `{program, home, path, user}`. The owner never reads the sign-in itself, and
//! no request field can choose any of these.
use crate::{
    handler::{DataLock, Drains},
    providers::{claude_key, codex_key, tldr_key, Make, Router},
    Options, Owner,
};
use milagre_owner_store::{chat_host::Provider, Isolation};
pub use milagre_rust_runtime::agent_providers::AgentLaunch;
pub use milagre_rust_runtime::profile_providers::Launch;
use milagre_rust_runtime::{
    agent_models::{ModelCatalog, ModelLaunches},
    agent_providers::{self, Vendor},
    profile_providers::{self, Check},
};
use serde_json::Value;
use std::{
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
};

const LAUNCH_LIMIT: u64 = 64 * 1024;

/// The provider CLIs one run may start.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RealProviders {
    pub skills_directory: PathBuf,
    pub claude: Option<Launch>,
    pub codex: Option<Launch>,
    pub opencode: Option<AgentLaunch>,
    pub pi: Option<Launch>,
    pub antigravity: Option<Launch>,
    pub kiro: Option<AgentLaunch>,
    pub grok: Option<Launch>,
}

/// The providers a launch capture may name.
const PROVIDERS: [&str; 7] = [
    "claude",
    "codex",
    "opencode",
    "pi",
    "antigravity",
    "kiro",
    "grok",
];

/// The providers a launch file may name, and the keys each entry holds.
const ACCOUNT_KEYS: [&str; 5] = ["program", "home", "configDirectory", "path", "user"];
const AGENT_KEYS: [&str; 4] = ["program", "home", "path", "user"];

/// Takes `--provider-launch FILE` (or `--provider-launch=FILE`) out of `serve`'s arguments.
pub fn take_launch_argument(args: Vec<String>) -> Result<(Vec<String>, Option<PathBuf>), String> {
    let mut rest = Vec::new();
    let mut launch = None;
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        let value = if arg == "--provider-launch" {
            Some(
                iter.next()
                    .ok_or("Option '--provider-launch <value>' argument missing")?,
            )
        } else {
            arg.strip_prefix("--provider-launch=").map(str::to_owned)
        };
        match value {
            Some(value) => {
                let path = PathBuf::from(value);
                if !path.is_absolute() {
                    return Err("Pass an absolute --provider-launch".into());
                }
                if launch.replace(path).is_some() {
                    return Err("Pass --provider-launch once".into());
                }
            }
            None => rest.push(arg),
        }
    }
    Ok((rest, launch))
}

fn absolute(value: &Value, key: &str, directory: bool) -> Result<PathBuf, String> {
    let text = value[key]
        .as_str()
        .filter(|text| !text.contains('\0'))
        .ok_or_else(|| format!("{key} must be a path"))?;
    let path = PathBuf::from(text);
    let kind = std::fs::metadata(&path).map_err(|error| format!("{key}: {error}"))?;
    if !path.is_absolute() || (directory && !kind.is_dir()) || (!directory && !kind.is_file()) {
        return Err(format!(
            "{key} must be an absolute path to an existing {}",
            if directory { "folder" } else { "file" }
        ));
    }
    Ok(path)
}

/// The entry for `provider`, checked to hold exactly `keys`, with its common fields.
fn entry<'a>(
    value: &'a Value,
    provider: &str,
    keys: &[&str],
) -> Result<Option<(&'a Value, AgentLaunch)>, String> {
    let Some(entry) = value.get(provider) else {
        return Ok(None);
    };
    let object = entry
        .as_object()
        .filter(|object| {
            object.len() == keys.len() && keys.iter().all(|key| object.contains_key(*key))
        })
        .ok_or_else(|| format!("{provider} must hold exactly {}", keys.join(", ")))?;
    let text = |key: &str| {
        object[key]
            .as_str()
            .filter(|text| !text.contains('\0') && text.len() <= 64 * 1024)
            .map(str::to_owned)
            .ok_or_else(|| format!("{provider}.{key} must be text"))
    };
    let user = text("user")?;
    if user.is_empty() {
        return Err(format!("{provider}.user must not be empty"));
    }
    Ok(Some((
        entry,
        AgentLaunch {
            program: absolute(entry, "program", false)?,
            home: absolute(entry, "home", true)?,
            path: text("path")?,
            user_name: user,
        },
    )))
}

fn launch(value: &Value, provider: &str) -> Result<Option<Launch>, String> {
    let Some((entry, agent)) = entry(value, provider, &ACCOUNT_KEYS)? else {
        return Ok(None);
    };
    Ok(Some(Launch {
        program: agent.program,
        home: agent.home,
        config_directory: absolute(entry, "configDirectory", true)?,
        path: agent.path,
        user_name: agent.user_name,
    }))
}

fn agent_launch(value: &Value, provider: &str) -> Result<Option<AgentLaunch>, String> {
    Ok(entry(value, provider, &AGENT_KEYS)?.map(|(_, launch)| launch))
}

/// Reads and checks a launch file.
pub fn read_launch(path: &Path) -> Result<RealProviders, String> {
    let file = std::fs::File::open(path).map_err(|error| format!("{}: {error}", path.display()))?;
    if !file
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err(format!("{} isn't a file", path.display()));
    }
    let mut bytes = Vec::new();
    file.take(LAUNCH_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > LAUNCH_LIMIT {
        return Err("The provider launch file is larger than 64 KiB".into());
    }
    parse_launch(&serde_json::from_slice(&bytes).map_err(|error| error.to_string())?)
}

/// Checks a launch capture (see the module docs).
pub fn parse_launch(value: &Value) -> Result<RealProviders, String> {
    let object = value
        .as_object()
        .ok_or("The provider launch must be an object")?;
    if object
        .keys()
        .any(|key| key != "skillsDirectory" && !PROVIDERS.contains(&key.as_str()))
    {
        return Err(format!(
            "The provider launch holds only skillsDirectory and {}",
            PROVIDERS.join(", ")
        ));
    }
    if !PROVIDERS
        .iter()
        .any(|provider| object.contains_key(*provider))
    {
        return Err(format!(
            "Name at least one of {} in the provider launch",
            PROVIDERS.join(", ")
        ));
    }
    let real = RealProviders {
        skills_directory: absolute(value, "skillsDirectory", true)?,
        claude: launch(value, "claude")?,
        codex: launch(value, "codex")?,
        opencode: agent_launch(value, "opencode")?,
        pi: launch(value, "pi")?,
        antigravity: launch(value, "antigravity")?,
        kiro: agent_launch(value, "kiro")?,
        grok: launch(value, "grok")?,
    };
    Ok(real)
}

fn folder(isolation: &Isolation, request: &Value) -> Result<PathBuf, String> {
    let cwd = request["cwd"].as_str().ok_or("The turn has no folder")?;
    let resolved = isolation
        .resolve(Path::new(cwd))
        .map_err(|error| error.to_string())?;
    if resolved != Path::new(cwd) || !resolved.is_dir() {
        return Err(
            "The Chat's folder must be an existing folder named by its real path inside the isolated copy".into(),
        );
    }
    Ok(resolved)
}

fn owned(data_lock: &DataLock) -> Check {
    let data_lock = data_lock.clone();
    Arc::new(move || {
        data_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .as_ref()
            .ok_or_else(|| "The data directory's lock was released".to_string())?
            .verify()
            .map_err(|error| error.to_string())
    })
}

/// A router whose adapters are per folder and TLDR choice, made by `make`.
fn tldr_router(
    name: &str,
    isolation: &Isolation,
    drains: &Drains,
    make: impl Fn(bool) -> Result<profile_providers::Adapter, String> + Send + Sync + 'static,
) -> Box<dyn Provider> {
    let isolation = isolation.clone();
    let make: Make = Arc::new(move |request| {
        folder(&isolation, request)?;
        let adapter = make(request["tldrEnabled"].as_bool().unwrap_or(true))?;
        Ok((adapter.provider, adapter.stopped))
    });
    Box::new(Router::new(name, tldr_key, make, drains.clone()))
}

fn agent(launch: Launch) -> (AgentLaunch, Option<PathBuf>) {
    let profile = Some(launch.config_directory);
    (
        AgentLaunch {
            program: launch.program,
            home: launch.home,
            path: launch.path,
            user_name: launch.user_name,
        },
        profile,
    )
}

fn compose(
    real: RealProviders,
    catalog: &ModelCatalog,
    app_version: String,
    isolation: &Isolation,
    data_lock: &DataLock,
    drains: Drains,
) -> Vec<Box<dyn Provider>> {
    let lifetime: Arc<dyn Send + Sync> = Arc::new(data_lock.clone());
    let mut providers: Vec<Box<dyn Provider>> = Vec::new();
    if let Some(launch) = real.claude {
        let (isolation, skills, lifetime, check) = (
            isolation.clone(),
            real.skills_directory.clone(),
            lifetime.clone(),
            owned(data_lock),
        );
        let make: Make = Arc::new(move |request| {
            let project = folder(&isolation, request)?;
            let adapter = profile_providers::claude(
                &isolation,
                &project,
                &launch,
                &skills,
                lifetime.clone(),
                check.clone(),
            )?;
            Ok((adapter.provider, adapter.stopped))
        });
        providers.push(Box::new(Router::new(
            "claude",
            claude_key,
            make,
            drains.clone(),
        )));
    }
    if let Some(launch) = real.opencode {
        let (skills, lifetime, check) = (
            real.skills_directory.clone(),
            lifetime.clone(),
            owned(data_lock),
        );
        let servers = catalog.opencode_servers();
        providers.push(tldr_router("opencode", isolation, &drains, move |tldr| {
            agent_providers::opencode(
                &launch,
                &skills,
                tldr,
                servers.clone(),
                lifetime.clone(),
                check.clone(),
            )
        }));
    }
    if let Some(launch) = real.pi {
        let (skills, lifetime, check) = (
            real.skills_directory.clone(),
            lifetime.clone(),
            owned(data_lock),
        );
        let models = catalog.pi_models();
        providers.push(tldr_router("pi", isolation, &drains, move |tldr| {
            agent_providers::pi(
                &launch,
                &skills,
                tldr,
                models.clone(),
                lifetime.clone(),
                check.clone(),
            )
        }));
    }
    let acp = [
        (Vendor::Antigravity, real.antigravity.map(agent)),
        (Vendor::Kiro, real.kiro.map(|launch| (launch, None))),
        (Vendor::Grok, real.grok.map(agent)),
    ];
    for (vendor, launch) in acp {
        let Some((launch, profile)) = launch else {
            continue;
        };
        let (skills, lifetime, check, version, report) = (
            real.skills_directory.clone(),
            lifetime.clone(),
            owned(data_lock),
            app_version.clone(),
            catalog.antigravity_report(),
        );
        providers.push(tldr_router(
            vendor.provider(),
            isolation,
            &drains,
            move |tldr| {
                agent_providers::acp(
                    vendor,
                    &launch,
                    profile.as_deref(),
                    &skills,
                    tldr,
                    &version,
                    Some(report.clone()),
                    lifetime.clone(),
                    check.clone(),
                )
            },
        ));
    }
    if let Some(launch) = real.codex {
        let (isolation, skills, check) =
            (isolation.clone(), real.skills_directory, owned(data_lock));
        let make: Make = Arc::new(move |request| {
            let project = folder(&isolation, request)?;
            let model = request["model"].as_str().ok_or("The turn has no model")?;
            let tldr = request["tldrEnabled"].as_bool().unwrap_or(true);
            let adapter = profile_providers::codex(
                &isolation,
                &project,
                &launch,
                &skills,
                model,
                tldr,
                lifetime.clone(),
                check.clone(),
            )?;
            Ok((adapter.provider, adapter.stopped))
        });
        providers.push(Box::new(Router::new("codex", codex_key, make, drains)));
    }
    providers
}

/// [`crate::start`] with real provider Chats: the Chat commands of the `chat-fixture` constructors, with turns run by
/// the CLIs `real` names.
pub fn start_with_real_providers(options: &Options, real: RealProviders) -> Result<Owner, String> {
    let version = options.app_version.clone();
    let catalog = Arc::new(ModelCatalog::new(ModelLaunches {
        claude: real.claude.clone(),
        codex: real.codex.clone(),
        opencode: real.opencode.clone(),
        pi: real.pi.clone(),
        antigravity: real.antigravity.clone(),
        kiro: real.kiro.clone(),
        grok: real.grok.clone(),
        client_version: version.clone(),
    }));
    let shared = catalog.clone();
    crate::start_with_models(
        options,
        Box::new(move |isolation, data_lock, drains| {
            Ok(compose(
                real, &shared, version, isolation, data_lock, drains,
            ))
        }),
        Arc::new(crate::accounts::NoIdentities),
        Arc::new(move || catalog.read()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn takes_the_launch_option_out_of_serve_arguments() {
        let (rest, launch) = take_launch_argument(args(&[
            "serve",
            "--provider-launch",
            "/l.json",
            "--data-dir",
            "/d",
        ]))
        .unwrap();
        assert_eq!(rest, args(&["serve", "--data-dir", "/d"]));
        assert_eq!(launch, Some(PathBuf::from("/l.json")));
        let (rest, launch) =
            take_launch_argument(args(&["serve", "--provider-launch=/l.json"])).unwrap();
        assert_eq!(
            (rest, launch),
            (args(&["serve"]), Some(PathBuf::from("/l.json")))
        );
        assert_eq!(take_launch_argument(args(&["serve"])).unwrap().1, None);
        for bad in [
            &["serve", "--provider-launch"][..],
            &["serve", "--provider-launch", "relative.json"],
            &["serve", "--provider-launch=/a", "--provider-launch=/b"],
        ] {
            assert!(take_launch_argument(args(bad)).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn launch_captures_are_strict() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let program = root.join("claude");
        std::fs::write(&program, "").unwrap();
        let dir = root.to_str().unwrap();
        let entry = json!({"program": program, "home": dir, "configDirectory": dir, "path": "/usr/bin", "user": "u"});
        let parsed = parse_launch(&json!({"skillsDirectory": dir, "claude": entry})).unwrap();
        assert_eq!(parsed.claude.unwrap().config_directory, root);
        assert!(parsed.codex.is_none());
        let agent = json!({"program": program, "home": dir, "path": "/usr/bin", "user": "u"});
        let parsed = parse_launch(&json!({"skillsDirectory": dir, "opencode": agent})).unwrap();
        assert_eq!(parsed.opencode.unwrap().home, root);
        let parsed = parse_launch(&json!({"skillsDirectory": dir, "pi": entry})).unwrap();
        assert_eq!(parsed.pi.unwrap().config_directory, root);
        let parsed = parse_launch(
            &json!({"skillsDirectory": dir, "antigravity": entry, "kiro": agent, "grok": entry}),
        )
        .unwrap();
        assert_eq!(parsed.antigravity.unwrap().config_directory, root);
        assert_eq!(parsed.kiro.unwrap().home, root);
        assert_eq!(parsed.grok.unwrap().config_directory, root);
        let mut extra = entry.clone();
        extra["token"] = json!("x");
        let mut missing = entry.clone();
        missing.as_object_mut().unwrap().remove("user");
        let mut empty_user = entry.clone();
        empty_user["user"] = json!("");
        let mut relative = entry.clone();
        relative["program"] = json!("claude");
        let mut folder_program = entry.clone();
        folder_program["program"] = json!(dir);
        for bad in [
            json!({"skillsDirectory": dir}),
            json!({"skillsDirectory": dir, "claude": extra}),
            json!({"skillsDirectory": dir, "claude": missing}),
            json!({"skillsDirectory": dir, "claude": empty_user}),
            json!({"skillsDirectory": dir, "claude": relative}),
            json!({"skillsDirectory": dir, "codex": folder_program}),
            json!({"skillsDirectory": "skills", "claude": entry}),
            json!({"skillsDirectory": dir, "claude": entry, "gemini": entry}),
            json!({"skillsDirectory": dir, "opencode": entry}),
            json!({"skillsDirectory": dir, "pi": agent}),
            json!({"skillsDirectory": dir, "kiro": entry}),
            json!({"skillsDirectory": dir, "grok": agent}),
            json!([]),
        ] {
            assert!(parse_launch(&bad).is_err(), "{bad}");
        }
    }
}
