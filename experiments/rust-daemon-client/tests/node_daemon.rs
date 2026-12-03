//! The installed-owner client against this checkout's Node daemon on a throwaway profile: adoption, the two-step
//! handshake, load_view, snapshot, a Chat page and main's typed calls. No provider is ever started: Subchat and
//! advisor calls target a Chat that doesn't exist, so the daemon refuses them before any launch.
#![cfg(feature = "installed-owner")]

use futures::executor::block_on;
use milagre_daemon_client::{
    ChatPageOptions, ClientOptions, Error, InstalledOwner, SearchOptions, SearchScope,
};
use serde_json::Value;
use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

const VERSION: &str = "0.0.0-client-test";

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

struct Daemon(Child);
impl Drop for Daemon {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}
impl Daemon {
    fn stop(mut self) {
        unsafe { libc::kill(self.0.id() as i32, libc::SIGTERM) };
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline {
            if let Ok(Some(status)) = self.0.try_wait() {
                assert!(status.success(), "daemon exit {status}");
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("daemon did not stop on SIGTERM");
    }
}

struct Profile {
    _root: tempfile::TempDir,
    data: PathBuf,
    home: PathBuf,
    chats: PathBuf,
    worktrees: PathBuf,
    project: PathBuf,
}

fn command(program: &str, home: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .env("HOME", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("LANG", "en_US.UTF-8");
    command
}

fn run(mut command: Command) {
    let output = command.output().expect("command runs");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn profile() -> Profile {
    let root = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(root.path()).unwrap();
    let [data, home, chats, worktrees, project] =
        ["data", "home", "chats", "worktrees", "project"].map(|name| base.join(name));
    for dir in [&data, &home, &chats, &worktrees, &project] {
        std::fs::create_dir(dir).unwrap();
    }
    let mut init = command("git", &home);
    init.args(["init", "-q", "-b", "main"]).arg(&project);
    run(init);
    let mut commit = command("git", &home);
    commit
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
        ])
        .args(["-c", "commit.gpgsign=false", "-C"])
        .arg(&project)
        .args(["commit", "-q", "--allow-empty", "-m", "init"]);
    run(commit);
    let mut seed = command("node", &home);
    seed.arg("-e")
        .arg(
            r#"const [store, project] = process.argv.slice(1);
const at = Date.parse("2026-12-01T10:00:00.000Z");
require(store).saveProjectState(project, {
  next_id: 10,
  worktrees: { 1: { id: 1, path: project, name: "project" } },
  sessions: { 1: { id: 1, worktree_id: 1, title: "Parser fix", provider: "claude", model: "claude-opus-5-5" } },
  messages: [
    { id: 1, session_id: 1, role: "user", body: "Fix the zebra parser", clientMessageId: "cm-1", createdAt: at },
    { id: 2, session_id: 1, role: "assistant", body: "The zebra parser works.", outcome: "completed", createdAt: at + 1000 },
  ],
}).then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });"#,
        )
        .arg(repo().join("packages/core/src/project-store.cjs"))
        .arg(&project);
    run(seed);
    Profile {
        _root: root,
        data,
        home,
        chats,
        worktrees,
        project,
    }
}

fn start(profile: &Profile) -> (Daemon, Value) {
    let mut serve = command("node", &profile.home);
    serve
        .arg(repo().join("apps/daemon/src/cli.cjs"))
        .args(["serve", "--data-dir"])
        .arg(&profile.data)
        .args(["--app-version", VERSION, "--cwd", "/", "--chats-home"])
        .arg(&profile.chats)
        .arg("--worktree-root")
        .arg(&profile.worktrees)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = serve.spawn().expect("node daemon starts");
    let mut line = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let daemon = Daemon(child);
    let ready: Value = serde_json::from_str(&line).expect("ready line");
    assert_eq!(ready["status"], "ready");
    (daemon, ready)
}

fn remote_message(result: Result<Value, Error>) -> String {
    match result {
        Err(Error::Remote { message, .. }) => message,
        other => panic!("expected a daemon refusal, got {other:?}"),
    }
}

#[test]
fn installed_client_drives_this_checkouts_node_daemon() {
    if !repo().join("apps/daemon/src/cli.cjs").exists() {
        eprintln!("apps/daemon not in this checkout; Node daemon not checked");
        return;
    }
    let profile = profile();
    let (daemon, ready) = start(&profile);
    let path = profile.project.to_str().unwrap();
    block_on(async {
        let owner = InstalledOwner::adopt_profile(&profile.data)
            .await
            .expect("adopt");
        assert_eq!(owner.info().pid as u64, ready["pid"].as_u64().unwrap());
        assert_eq!(owner.info().version, VERSION);
        let project = owner.project(path).unwrap();
        let (client, hello, notifications) = project
            .connect(ClientOptions::default())
            .await
            .expect("connect");
        notifications.discard();
        assert!(hello.capabilities.contains("desktop-commands-v1"));
        project
            .call(&client, "project:open", serde_json::json!([path]))
            .await
            .expect("project:open through call");
        let known = owner.known_projects().await.expect("known");
        assert!(known.iter().any(|entry| entry.path == path));
        let view = client.load_view(path).await.expect("load_view");
        assert_eq!(view["path"], path);
        let snapshot = client.runtime_snapshot().await.expect("snapshot");
        assert!(snapshot.body["projects"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["path"] == path));
        client.accept_snapshot(&snapshot).await.expect("accept");
        let page = client
            .chat_messages(path, 1, ChatPageOptions::default())
            .await
            .expect("chat page");
        assert_eq!(page["messages"].as_array().unwrap().len(), 2);

        let everywhere = project
            .search_messages(&client, "zebra", SearchOptions::default())
            .await
            .expect("search");
        let here = project
            .search_messages(
                &client,
                "zebra",
                SearchOptions {
                    scope: SearchScope::ThisProject,
                    ..Default::default()
                },
            )
            .await
            .expect("search here");
        for found in [&everywhere, &here] {
            assert!(found.to_string().contains("zebra parser"), "{found}");
        }

        let fork = project.fork_chat(&client, 1, None).await.expect("fork");
        let forked = fork["sessionId"]
            .as_u64()
            .or_else(|| {
                fork["chatId"]
                    .as_str()
                    .and_then(|key| key.rsplit('#').next()?.parse().ok())
            })
            .unwrap_or_else(|| panic!("fork result names the new Chat: {fork}"));
        assert_ne!(forked, 1);
        let copy = client
            .chat_messages(path, forked, ChatPageOptions::default())
            .await
            .expect("forked page");
        let bodies: Vec<_> = copy["messages"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|message| message["body"].as_str())
            .collect();
        assert!(
            bodies.contains(&"Fix the zebra parser") && bodies.contains(&"The zebra parser works."),
            "{bodies:?}"
        );
        project
            .delete_chat(&client, forked)
            .await
            .expect("delete fork");
        let gone = remote_message(project.delete_chat(&client, forked).await);
        assert_eq!(gone, "Open an existing Chat before deleting it.");

        assert_eq!(
            remote_message(project.start_subchat(&client, 99, "hi", Some("pi")).await),
            "Open an existing Chat before starting a Subchat."
        );
        assert_eq!(
            remote_message(project.ask_advisor(&client, 99, "why", None).await),
            "Open an existing Chat before asking an advisor."
        );
        assert_eq!(
            remote_message(project.stop_advisor(&client, 99, "a").await),
            "Open an existing Chat before controlling advisors."
        );
        assert_eq!(
            remote_message(project.stop_subagent(&client, 99, "s", false).await),
            "Open an existing Chat before stopping a subagent."
        );

        let accounts = project.accounts(&client, false).await.expect("accounts");
        assert!(accounts.is_object(), "{accounts}");
        let scope = project
            .account_scope(&client, false)
            .await
            .expect("account scope");
        assert!(scope.is_object(), "{scope}");
        let status = project.secrets_status(&client).await.expect("secrets");
        assert_eq!(status["unlocked"], false);
        match project.secrets(&client).await {
            Ok(list) => assert!(list.is_array(), "{list}"),
            Err(Error::Remote { .. }) => {}
            Err(other) => panic!("secrets:list {other:?}"),
        }
        client.disconnect();
    });
    daemon.stop();
}
