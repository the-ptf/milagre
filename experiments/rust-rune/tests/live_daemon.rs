//! The live source against this checkout's Node daemon on a throwaway profile (data folder, Chats home, Worktree
//! root and a Git repo, all temporary): the first sync, the shell model, a Chat's window, numbered patches after a
//! change, a new Chat, and the off-thread rebuild. No provider is ever started; the only writes go to the
//! throwaway daemon, through a separate client. With `RUNE_LIVE_SNAPS=<folder>` it also renders the shell on that
//! daemon to `<folder>/rune-live-{dark,light}.png`. `RUNE_LIVE_HOST=<profile-owner binary>` runs it on the Rust host,
//! with `RUNE_LIVE_LAUNCH=<launch.json>` naming its stand-in agents; then it also holds a two-turn conversation with the
//! stand-in Codex, which answers "Hello".
#![cfg(feature = "live")]

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use milagre_daemon_client::{ClientOptions, InstalledOwner};
use milagre_rune::data::{DataSource, Delivery, Isolation, LOCAL, NewChatRequest, OutgoingMessage, PermissionMode, ScopeKey, now};
use milagre_rune::live::shell::{LiveShell, now_ms};
use milagre_rune::live::{Live, LiveSource, block_on};
use milagre_rune::workspace::ShellModel;
use milagre_rune::workspace::model::TranscriptItem;
use serde_json::json;

const VERSION: &str = "0.0.0-rune-live-test";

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
    root: PathBuf,
    data: PathBuf,
    home: PathBuf,
    chats: PathBuf,
    worktrees: PathBuf,
    project: PathBuf,
}

impl Drop for Profile {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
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
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}

fn profile() -> Profile {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("rune-live-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let root = std::fs::canonicalize(root).unwrap();
    let copy = root.join("copy");
    std::fs::create_dir(&copy).unwrap();
    std::fs::write(copy.join("MILAGRE-ISOLATED-COPY"), "").unwrap();
    let home = root.join("home");
    let [data, chats, worktrees, project] = ["data", "chats", "worktrees", "app"].map(|name| copy.join(name));
    for dir in [&data, &home, &chats, &worktrees, &project] {
        std::fs::create_dir(dir).unwrap();
    }
    let mut init = command("git", &home);
    init.args(["init", "-q", "-b", "main"]).arg(&project);
    run(init);
    let mut commit = command("git", &home);
    commit
        .args(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-C"])
        .arg(&project)
        .args(["commit", "-q", "--allow-empty", "-m", "init"]);
    run(commit);
    let mut seed = command("node", &home);
    seed.arg("-e")
        .arg(
            r#"const [store, project] = process.argv.slice(1);
const at = Date.now() - 3 * 3600 * 1000;
require(store).saveProjectState(project, {
  next_id: 10,
  worktrees: { 1: { id: 1, path: project, name: "app" } },
  sessions: {
    1: { id: 1, worktree_id: 1, title: "Parser fix", provider: "claude", model: "claude-opus-5-5",
      summary: { count: 2, firstId: 1, lastId: 2, firstAt: at, lastAt: at + 1000, lastOutcome: "completed", lastModel: "claude-opus-5-5" } },
    2: { id: 2, worktree_id: 1, title: "Release notes", provider: "codex", model: "gpt-5.5",
      summary: { count: 2, firstId: 3, lastId: 4, firstAt: at - 60000, lastAt: at - 59000, lastOutcome: "completed", lastModel: "gpt-5.5" } },
  },
  messages: [
    { id: 1, session_id: 1, role: "user", body: "Fix the zebra parser", clientMessageId: "cm-1", createdAt: at },
    { id: 2, session_id: 1, role: "assistant", body: "The zebra parser works: the tokenizer now keeps stripes.", outcome: "completed", createdAt: at + 1000 },
    { id: 3, session_id: 2, role: "user", body: "Draft the release notes", clientMessageId: "cm-3", createdAt: at - 60000 },
    { id: 4, session_id: 2, role: "assistant", body: "Drafted.", outcome: "completed", createdAt: at - 59000 },
  ],
}).then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });"#,
        )
        .arg(repo().join("packages/core/src/project-store.cjs"))
        .arg(&project);
    run(seed);
    Profile { root, data, home, chats, worktrees, project }
}

fn host(profile: &Profile) -> Command {
    let Some(rust) = std::env::var_os("RUNE_LIVE_HOST") else {
        let mut node = command("node", &profile.home);
        node.arg(repo().join("apps/daemon/src/cli.cjs"));
        return node;
    };
    command(rust.to_str().expect("a UTF-8 path"), &profile.home)
}

fn start(profile: &Profile) -> Daemon {
    let mut serve = host(profile);
    serve
        .args(["serve", "--data-dir"])
        .arg(&profile.data)
        .args(["--app-version", VERSION, "--cwd", "/", "--chats-home"])
        .arg(&profile.chats)
        .arg("--worktree-root")
        .arg(&profile.worktrees)
        .args(std::env::var("RUNE_LIVE_LAUNCH").iter().flat_map(|file| ["--provider-launch", file]))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    let mut child = serve.spawn().expect("node daemon starts");
    let mut line = String::new();
    BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let daemon = Daemon(child);
    let ready: serde_json::Value = serde_json::from_str(&line).expect("ready line");
    assert_eq!(ready["status"], "ready");
    daemon
}

fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn title(source: &LiveSource, path: &str, chat: u64) -> Option<String> {
    let read = now(source.read_state(ScopeKey::project(LOCAL, path))).ok()?;
    read.state.sessions.get(&chat)?.title.as_deref().map(str::to_owned)
}

fn a_conversation(live: &std::sync::Arc<Live>, path: &str) {
    let source = LiveSource::new(live.clone());
    let message = |body: &str| OutgoingMessage {
        body: body.into(),
        files: Vec::new(),
        images: Vec::new(),
        provider: "codex".into(),
        model: "gpt-6-astra".into(),
        effort: None,
        fast_mode: false,
        ultracode: false,
        permission: PermissionMode::Ask,
        delivery: Delivery::Now,
    };
    let started = block_on(source.start_chat(NewChatRequest {
        computer: LOCAL.into(),
        project: path.into(),
        isolation: Isolation::Local,
        message: message("Rename the tokenizer"),
        github_issue: None,
        checkout: None,
    }));
    let key = started.expect("the new Chat starts").expect("the host names it");
    let chat = key.rsplit('#').next().unwrap().parse().unwrap();
    let turns = |count: usize| {
        wait_for("the reply", || {
            let model = ShellModel::load_at(&source, Some(&key), now_ms()).unwrap();
            let replies = model.chat.items.iter().filter(|item| matches!(item, TranscriptItem::Assistant(body) if body == "Hello")).count();
            model.rows.iter().any(|row| row.key == key) && replies == count && !model.chat.running
        });
    };
    turns(1);
    block_on(source.send_message(ScopeKey::project(LOCAL, path), chat, message("And the tests"))).expect("a second message");
    turns(2);
}

fn snap(profile: &Profile, folder: &Path) {
    for theme in ["dark", "light"] {
        let out = folder.join(format!("rune-live-{theme}.png"));
        let status = Command::new(env!("CARGO_BIN_EXE_milagre-rune"))
            .env("MILAGRE_RUNE_PROFILE", &profile.data)
            .env_remove("MILAGRE_RUNE_SOURCE")
            .arg("--snap")
            .arg(&out)
            .args(["--scene", "shell", "--theme", theme, "--size", "1440x900", "--scale", "2"])
            .status()
            .expect("snapshot runs");
        assert!(status.success(), "snapshot {theme}: {status}");
        assert!(out.exists());
    }
}

#[test]
fn the_live_source_follows_this_checkouts_node_daemon() {
    if !repo().join("apps/daemon/src/cli.cjs").exists() || !repo().join("node_modules").exists() {
        eprintln!("apps/daemon or node_modules not in this checkout; Node daemon not checked");
        return;
    }
    let profile = profile();
    let daemon = start(&profile);
    let path = profile.project.to_str().unwrap().to_owned();

    let owner = block_on(InstalledOwner::adopt_profile(&profile.data)).expect("adopt");
    let project = owner.project(&path).unwrap();
    let (writer, _, notifications) = block_on(project.connect(ClientOptions::default())).expect("connect");
    notifications.discard();
    block_on(project.call(&writer, "project:open", json!([path]))).expect("register the throwaway Project");
    writer.disconnect();
    daemon.stop();

    let daemon = start(&profile);
    let (fresh, first) = LiveShell::connect(Some(profile.data.clone()));
    assert!(first.rows.iter().any(|row| row.title == "Parser fix"), "a daemon that just started has its Projects opened");
    assert!(!first.chat.items.is_empty(), "the first frame's Chat has its messages");
    let live = fresh.live().clone();
    let together: Vec<_> = (0..4)
        .map(|_| {
            let live = live.clone();
            std::thread::spawn(move || block_on(live.request("together", LOCAL, "project:recent", json!([]))).map(drop))
        })
        .collect();
    for call in together {
        call.join().unwrap().expect("calls that open one lane together all answer");
    }
    live.stop();

    let owner = block_on(InstalledOwner::adopt_profile(&profile.data)).expect("adopt again");
    let project = owner.project(&path).unwrap();
    let (writer, _, notifications) = block_on(project.connect(ClientOptions::default())).expect("connect again");
    notifications.discard();

    let live = Live::connect(Some(profile.data.clone()));
    let source = LiveSource::new(live.clone());
    assert_eq!(live.store.read(|reducer| reducer.notice.clone()), None);
    assert_eq!(title(&source, &path, 1).as_deref(), Some("Parser fix"));
    let recent = now(source.recent_projects(LOCAL.into())).unwrap();
    assert!(recent.iter().any(|p| p.path.as_ref() == path), "{recent:?}");
    assert!(now(source.current_project()).unwrap().is_some());

    let key = ScopeKey::project(LOCAL, &path).chat_key(1);
    live.preload(&key);
    let model = ShellModel::load_at(&source, Some(&key), now_ms()).unwrap();
    let titles: Vec<_> = model.rows.iter().map(|row| row.title.as_str()).collect();
    assert!(titles.contains(&"Parser fix") && titles.contains(&"Release notes"), "{titles:?}");
    assert_eq!(model.chat.key, key);
    assert!(
        matches!(model.chat.items.first(), Some(TranscriptItem::User(body)) if body == "Fix the zebra parser"),
        "{:?}",
        model.chat.items
    );
    assert!(model.chat.items.iter().any(|item| matches!(item, TranscriptItem::Assistant(body) if body.contains("keeps stripes"))));

    block_on(project.call(&writer, "chat:patch", json!([path, 1, { "title": "Zebra parser" }]))).expect("rename");
    wait_for("the rename", || title(&source, &path, 1).as_deref() == Some("Zebra parser"));
    block_on(project.call(&writer, "chat:patch", json!([path, 2, { "title": "Notes v2" }]))).expect("rename again");
    wait_for("the second rename", || title(&source, &path, 2).as_deref() == Some("Notes v2"));
    let held = live.store.read(|reducer| reducer.held().version(&path));
    assert!(held.is_some(), "numbered patches: the scope holds a version");
    assert!(live.store.read(|reducer| reducer.state().is_ok()));

    block_on(writer.load_view(&path)).expect("the writer's view");
    let fork = block_on(project.fork_chat(&writer, 1, None)).expect("fork");
    let forked = fork["sessionId"]
        .as_u64()
        .or_else(|| fork["chatId"].as_str().and_then(|key| key.rsplit('#').next()?.parse().ok()))
        .unwrap_or_else(|| panic!("fork names the new Chat: {fork}"));
    wait_for("the forked Chat", || {
        now(source.read_state(ScopeKey::project(LOCAL, &path))).is_ok_and(|read| read.state.sessions.contains_key(&forked))
    });

    let (mut shell, first) = LiveShell::connect(Some(profile.data.clone()));
    assert!(first.rows.iter().any(|row| row.title == "Zebra parser"));
    let open = first.chat.key.clone();
    block_on(project.call(&writer, "chat:patch", json!([path, 1, { "title": "Zebra parser, rebuilt" }]))).expect("rename for the rebuild");
    let mut rebuilt = None;
    wait_for("an off-thread rebuild", || {
        rebuilt = shell.poll(Some(&open)).filter(|model| model.rows.iter().any(|row| row.title == "Zebra parser, rebuilt"));
        rebuilt.is_some()
    });

    if std::env::var_os("RUNE_LIVE_LAUNCH").is_some() {
        a_conversation(shell.live(), &path);
    }

    if let Some(folder) = std::env::var_os("RUNE_LIVE_SNAPS") {
        snap(&profile, Path::new(&folder));
    }

    shell.live().stop();
    live.stop();
    writer.disconnect();
    daemon.stop();
}
