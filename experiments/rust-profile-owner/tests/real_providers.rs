//! CP4c with a stand-in provider CLI: `--provider-launch` composition, per-folder adapters, the unchanged
//! `InstalledOwner` client, and no agent process left after the owner stops. The real CLIs run only in
//! `tests/real_qualification.rs`.
#![cfg(feature = "real-providers")]

mod support;

use milagre_daemon_client::{ClientOptions, InstalledOwner, SendOptions, SendTarget};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use support::{alive, block_on, descendants, fake_codex, repo, Layout, Running, Script};

fn launch_file(dir: &Path, codex: &Path) -> PathBuf {
    let home = dir.join("home");
    let account = dir.join("codex-home");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&account).unwrap();
    let file = dir.join("launch.json");
    fs::write(
        &file,
        json!({
            "skillsDirectory": repo().join("packages/core/src/bundled-skills"),
            "codex": {"program": codex, "home": home, "configDirectory": account, "path": "/usr/bin:/bin", "user": "cp4c"},
        })
        .to_string(),
    )
    .unwrap();
    file
}

fn status(socket: &Path) -> Value {
    let mut stream = UnixStream::connect(socket).unwrap();
    writeln!(
        stream,
        "{}",
        json!({"v":1,"id":1,"method":"daemon:status","args":[]})
    )
    .unwrap();
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).unwrap();
    serde_json::from_str::<Value>(&line).unwrap()["result"].clone()
}

fn fresh() -> (tempfile::TempDir, Layout, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let layout = Layout::create(&base.join("copy"));
    let tools = base.join("tools");
    fs::create_dir(&tools).unwrap();
    (temp, layout, tools)
}

#[test]
fn without_provider_launch_a_real_provider_build_starts_read_only() {
    let (_temp, layout, _) = fresh();
    let owner = Running::owner(&layout, &[], &[]);
    let methods = status(&owner.socket)["methods"].clone();
    assert!(methods.as_array().unwrap().contains(&json!("project:read")));
    assert!(!methods.as_array().unwrap().contains(&json!("chat:send")));
    assert!(owner.stop().success());
}

#[test]
fn a_bad_launch_file_stops_the_owner_before_it_takes_the_profile() {
    let (_temp, layout, tools) = fresh();
    let file = tools.join("launch.json");
    fs::write(
        &file,
        json!({"skillsDirectory": tools, "codex": {"program": "codex"}}).to_string(),
    )
    .unwrap();
    let output = std::process::Command::new(support::OWNER)
        .args(["serve", "--data-dir"])
        .arg(&layout.data_dir)
        .args(["--app-version", "x", "--chats-home"])
        .arg(&layout.chats_home)
        .arg("--worktree-root")
        .arg(&layout.worktree_root)
        .arg("--provider-launch")
        .arg(&file)
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("codex must hold exactly"));
    assert!(!layout.data_dir.join("runtime.lock").exists());
}

#[test]
fn a_queued_turn_runs_behind_the_first_through_the_installed_owner_client() {
    let (_temp, layout, tools) = fresh();
    let launch = launch_file(&tools, &fake_codex(&tools, "reply"));
    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    assert!(status(&owner.socket)["methods"]
        .as_array()
        .unwrap()
        .contains(&json!("chat:send")));
    let script = Script {
        model: "fixture-model",
        interrupted: None,
        timeout: Duration::from_secs(30),
        ..Script::real("codex")
    };
    let recorded = block_on(support::run(&layout, script));
    let messages: Vec<_> = recorded["messages"]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|message| (message["role"].clone(), message["body"].clone()))
        .collect();
    assert_eq!(
        messages,
        [
            (json!("user"), json!(script.first)),
            (json!("assistant"), json!("Hello")),
            (json!("user"), json!(script.queued)),
            (json!("assistant"), json!("Hello")),
        ],
        "{recorded:#}"
    );
    assert_eq!(recorded["session"]["provider"], "codex");
    assert_eq!(recorded["session"]["summary"]["lastModel"], "fixture-model");
    let pid = owner.pid();
    let agents = descendants(pid);
    assert!(!agents.is_empty(), "no agent process ran under the owner");
    assert!(owner.stop().success());
    for agent in agents {
        assert!(!alive(agent), "agent process {agent} outlived the owner");
    }
    assert!(!layout.data_dir.join("runtime.lock").exists());
    assert!(!layout.project.join(".milagre/runtime.lock").exists());
}

#[test]
fn an_interrupted_turn_is_cancelled_and_its_process_reaped_at_stop() {
    let (_temp, layout, tools) = fresh();
    let launch = launch_file(&tools, &fake_codex(&tools, "slow"));
    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    let path = layout.project.to_str().unwrap().to_owned();
    let agents = block_on(async {
        let installed = InstalledOwner::adopt_profile(&layout.data_dir)
            .await
            .unwrap();
        let project = installed.project(&path).unwrap();
        let (client, _, notifications) = project.connect(ClientOptions::default()).await.unwrap();
        notifications.discard();
        client.load_view(&path).await.unwrap();
        let actions = project
            .chat_actions(&client, "codex", "fixture-model")
            .unwrap();
        let sent = actions
            .send(
                SendTarget::NewProjectChat,
                "Wait for me",
                "slow-1",
                SendOptions::default(),
            )
            .await
            .unwrap();
        let chat = sent["sessionId"].as_u64().unwrap();
        let until = Instant::now() + Duration::from_secs(20);
        loop {
            let runs = client.chat_runs().await.unwrap().runs;
            if !runs.as_object().unwrap().is_empty() {
                break;
            }
            assert!(Instant::now() < until, "the turn never started: {runs}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let agents = loop {
            let agents = descendants(owner.pid());
            if !agents.is_empty() {
                break agents;
            }
            assert!(Instant::now() < until, "no agent process started");
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        actions.interrupt(chat).await.unwrap();
        while !client
            .chat_runs()
            .await
            .unwrap()
            .runs
            .as_object()
            .unwrap()
            .is_empty()
        {
            assert!(Instant::now() < until, "the interrupted turn never ended");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let state = client.state_read(&path).await.unwrap().state;
        let last = state["messages"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()
            .clone();
        assert_eq!(last["role"], "assistant", "{state:#}");
        assert_eq!(last["outcome"], "cancelled", "{state:#}");
        client.disconnect();
        agents
    });
    assert!(!agents.is_empty());
    assert!(owner.stop().success());
    for agent in agents {
        assert!(!alive(agent), "agent process {agent} outlived the owner");
    }
}

fn fake_opencode(dir: &Path) -> PathBuf {
    let output = std::process::Command::new("/usr/bin/which")
        .arg("node")
        .output()
        .unwrap();
    let node = PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap();
    let program = dir.join("opencode");
    let server =
        repo().join("experiments/rust-agent-providers/tests/fixtures/opencode/fake-opencode.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\nexport FAKE_OPENCODE_LOG='{}'\nexec '{}' '{}' \"$@\"\n",
            dir.join("opencode.log").display(),
            node.display(),
            server.display()
        ),
    )
    .unwrap();
    fs::set_permissions(
        &program,
        std::os::unix::fs::PermissionsExt::from_mode(0o700),
    )
    .unwrap();
    program
}

#[test]
fn opencode_turns_run_through_the_shared_server_and_stop_with_the_owner() {
    let (_temp, layout, tools) = fresh();
    let home = tools.join("home");
    fs::create_dir_all(&home).unwrap();
    let launch = tools.join("launch.json");
    fs::write(
        &launch,
        json!({
            "skillsDirectory": repo().join("packages/core/src/bundled-skills"),
            "opencode": {"program": fake_opencode(&tools), "home": home, "path": "/usr/bin:/bin", "user": "cp5b"},
        })
        .to_string(),
    )
    .unwrap();
    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    let script = Script {
        provider: "opencode",
        model: "opencode:opencode/big-pickle",
        effort: None,
        first: "plain first",
        queued: "plain queued",
        interrupted: None,
        timeout: Duration::from_secs(30),
        ..Script::real("codex")
    };
    let recorded = block_on(support::run(&layout, script));
    let messages: Vec<_> = recorded["messages"]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|message| (message["role"].clone(), message["body"].clone()))
        .collect();
    assert_eq!(
        messages,
        [
            (json!("user"), json!("plain first")),
            (json!("assistant"), json!("Hello from first")),
            (json!("user"), json!("plain queued")),
            (json!("assistant"), json!("Hello from queued")),
        ],
        "{recorded:#}"
    );
    assert_eq!(recorded["session"]["provider"], "opencode");
    let servers = descendants(owner.pid());
    assert!(
        !servers.is_empty(),
        "no OpenCode server ran under the owner"
    );
    assert!(owner.stop().success());
    for server in servers {
        assert!(
            !alive(server),
            "OpenCode process {server} outlived the owner"
        );
    }
    let log = fs::read_to_string(tools.join("opencode.log")).unwrap();
    assert_eq!(log.matches("\"method\":\"START\"").count(), 1, "{log}");
}

fn fake_pi(dir: &Path) -> PathBuf {
    let output = std::process::Command::new("/usr/bin/which")
        .arg("node")
        .output()
        .unwrap();
    let node = PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap();
    let program = dir.join("pi");
    let agent = repo().join("packages/core/src/agents/fixtures/fake-pi-agent.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\necho \"$@\" >> '{}'\nexport FAKE_SCENARIO=plain\nexec '{}' '{}' \"$@\"\n",
            dir.join("pi.log").display(),
            node.display(),
            agent.display()
        ),
    )
    .unwrap();
    fs::set_permissions(
        &program,
        std::os::unix::fs::PermissionsExt::from_mode(0o700),
    )
    .unwrap();
    program
}

#[test]
fn pi_turns_run_from_the_owned_profile_and_stop_with_the_owner() {
    let (_temp, layout, tools) = fresh();
    let home = tools.join("home");
    let profile = tools.join("pi-profile");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&profile).unwrap();
    let launch = tools.join("launch.json");
    fs::write(
        &launch,
        json!({
            "skillsDirectory": repo().join("packages/core/src/bundled-skills"),
            "pi": {"program": fake_pi(&tools), "home": home, "configDirectory": profile, "path": "/usr/bin:/bin", "user": "cp5b"},
        })
        .to_string(),
    )
    .unwrap();
    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    let script = Script {
        provider: "pi",
        model: "pi:openrouter/z-ai/glm-4.6",
        effort: None,
        interrupted: None,
        timeout: Duration::from_secs(30),
        ..Script::real("codex")
    };
    let recorded = block_on(support::run(&layout, script));
    let messages: Vec<_> = recorded["messages"]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|message| (message["role"].clone(), message["body"].clone()))
        .collect();
    assert_eq!(
        messages,
        [
            (json!("user"), json!(script.first)),
            (json!("assistant"), json!("Hi there.")),
            (json!("user"), json!(script.queued)),
            (json!("assistant"), json!("Hi there.")),
        ],
        "{recorded:#}"
    );
    assert_eq!(recorded["session"]["provider"], "pi");
    let agents = descendants(owner.pid());
    assert!(owner.stop().success());
    for agent in agents {
        assert!(!alive(agent), "Pi process {agent} outlived the owner");
    }
    assert!(profile.join("milagre-extension.mjs").is_file());
    assert!(profile.join("models.json").is_file());
    let log = fs::read_to_string(tools.join("pi.log")).unwrap();
    assert!(
        log.lines()
            .any(|line| line.contains("--provider openrouter --model z-ai/glm-4.6")),
        "{log}"
    );
}

fn fake_acp(dir: &Path, vendor: &str) -> PathBuf {
    let output = std::process::Command::new("/usr/bin/which")
        .arg("node")
        .output()
        .unwrap();
    let node = PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap();
    let program = dir.join(vendor);
    let agent = repo().join("experiments/rust-agent-providers/tests/fixtures/acp/fake-agent.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\nenv | grep -E '^(GEMINI_HOME|GROK_HOME|HOME)=' | sort >> '{log}'\necho \"$@\" >> '{log}'\nexport FAKE_VENDOR={vendor}\nexec '{}' '{}' \"$@\"\n",
            node.display(),
            agent.display(),
            log = dir.join(format!("{vendor}.log")).display(),
        ),
    )
    .unwrap();
    fs::set_permissions(
        &program,
        std::os::unix::fs::PermissionsExt::from_mode(0o700),
    )
    .unwrap();
    program
}

#[test]
fn acp_agents_run_turns_from_their_profiles_and_stop_with_the_owner() {
    let (_temp, layout, tools) = fresh();
    let home = tools.join("home");
    let gemini = tools.join("antigravity-profile");
    let grok = tools.join("grok-profile");
    for dir in [&home, &gemini, &grok] {
        fs::create_dir_all(dir).unwrap();
    }
    let entry = |vendor: &str, profile: Option<&Path>| {
        let mut entry = json!({"program": fake_acp(&tools, vendor), "home": home, "path": "/usr/bin:/bin", "user": "cp5b"});
        if let Some(profile) = profile {
            entry["configDirectory"] = json!(profile);
        }
        entry
    };
    let launch = tools.join("launch.json");
    fs::write(
        &launch,
        json!({
            "skillsDirectory": repo().join("packages/core/src/bundled-skills"),
            "antigravity": entry("antigravity", Some(&gemini)),
            "kiro": entry("kiro", None),
            "grok": entry("grok", Some(&grok)),
        })
        .to_string(),
    )
    .unwrap();
    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    for (provider, model) in [
        ("antigravity", "antigravity:gemini-3.8-flash-high"),
        ("kiro", "kiro:auto"),
        ("grok", "grok:grok-code-fast-1"),
    ] {
        let script = Script {
            provider,
            model,
            effort: None,
            interrupted: None,
            timeout: Duration::from_secs(30),
            ..Script::real("codex")
        };
        let recorded = block_on(support::run(&layout, script));
        let messages: Vec<_> = recorded["messages"]["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|message| (message["role"].clone(), message["body"].clone()))
            .collect();
        assert_eq!(
            messages,
            [
                (json!("user"), json!(script.first)),
                (json!("assistant"), json!("Hello")),
                (json!("user"), json!(script.queued)),
                (json!("assistant"), json!("Hello")),
            ],
            "{provider}: {recorded:#}"
        );
        assert_eq!(recorded["session"]["provider"], provider);
    }
    let agents = descendants(owner.pid());
    assert!(!agents.is_empty(), "no ACP agent ran under the owner");
    assert!(owner.stop().success());
    for agent in agents {
        assert!(!alive(agent), "ACP agent {agent} outlived the owner");
    }
    let log = |vendor: &str| fs::read_to_string(tools.join(format!("{vendor}.log"))).unwrap();
    assert!(
        log("antigravity").contains(&format!("GEMINI_HOME={}", gemini.display())),
        "{}",
        log("antigravity")
    );
    assert!(
        log("kiro").contains("acp --agent-engine v3"),
        "{}",
        log("kiro")
    );
    assert!(!log("kiro").contains("GROK_HOME"), "{}", log("kiro"));
    assert!(
        log("grok").contains(&format!("GROK_HOME={}", grok.display())),
        "{}",
        log("grok")
    );
}
