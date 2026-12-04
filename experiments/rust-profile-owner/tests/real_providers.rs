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
    os::unix::{fs::PermissionsExt, net::UnixStream},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use support::{alive, block_on, descendants, repo, Layout, Running, Script};

fn node() -> PathBuf {
    let output = std::process::Command::new("/usr/bin/which")
        .arg("node")
        .output()
        .unwrap();
    PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap()
}

fn fake_codex(dir: &Path, scenario: &str) -> PathBuf {
    let program = dir.join(format!("codex-{scenario}"));
    let server = repo().join("packages/core/src/agents/fixtures/fake-app-server.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\n[ \"$1\" = app-server ] || exit 92\nexport FAKE_SCENARIO={scenario}\nexec '{}' '{}'\n",
            node().display(),
            server.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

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
            if !runs.as_object().unwrap().is_empty() && !runs.to_string().contains("\"preparing\"")
            {
                break;
            }
            assert!(Instant::now() < until, "the turn never started: {runs}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let agents = descendants(owner.pid());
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
