//! A throwaway Node-format profile with one scratch Project, the owner binary started on it, and the CP4c Chat script
//! driven through the unchanged `InstalledOwner` client.
#![allow(dead_code)]

use milagre_daemon_client::{
    ChatPageOptions, ClientOptions, InstalledOwner, Notice, PermissionMode, ReplyStyle,
    SendOptions, SendTarget,
};
use milagre_owner_store::Isolation;
use milagre_profile_owner::policy::owner_policy;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::{fs::PermissionsExt, net::UnixStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

pub const OWNER: &str = env!("CARGO_BIN_EXE_profile-owner");
pub const NOTE: &str = "The secret word is pineapple-42.";

pub fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap()
}

/// A stand-in `codex` CLI: Milagre's fake app server under `scenario`.
pub fn fake_codex(dir: &Path, scenario: &str) -> PathBuf {
    let output = Command::new("/usr/bin/which").arg("node").output().unwrap();
    let node = PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap();
    let program = dir.join(format!("codex-{scenario}"));
    let server = repo().join("packages/core/src/agents/fixtures/fake-app-server.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\n[ \"$1\" = app-server ] || exit 92\nexport FAKE_SCENARIO={scenario}\nexec '{}' '{}'\n",
            node.display(),
            server.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

pub struct Layout {
    pub root: PathBuf,
    pub data_dir: PathBuf,
    pub chats_home: PathBuf,
    pub worktree_root: PathBuf,
    pub project: PathBuf,
}

impl Layout {
    pub fn at(root: &Path) -> Self {
        Self {
            root: root.to_owned(),
            data_dir: root.join("profile"),
            chats_home: root.join("chats"),
            worktree_root: root.join("worktrees"),
            project: root.join("scratch"),
        }
    }

    /// A new isolated copy at `root`: an empty profile that knows one never-opened scratch Git repository.
    pub fn create(root: &Path) -> Self {
        Isolation::create(root, &owner_policy()).unwrap();
        let layout = Self::at(root);
        for folder in [&layout.data_dir, &layout.project] {
            fs::create_dir_all(folder).unwrap();
        }
        fs::write(layout.project.join("NOTE.txt"), format!("{NOTE}\n")).unwrap();
        let git = |args: &[&str]| {
            let status = Command::new("/usr/bin/git")
                .args(["-c", "user.name=CP4c", "-c", "user.email=cp4c@example.test"])
                .args(args)
                .current_dir(&layout.project)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .stdout(Stdio::null())
                .status()
                .unwrap();
            assert!(status.success(), "git {args:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["add", "NOTE.txt"]);
        git(&["commit", "-q", "-m", "Scratch note"]);
        let at = "2026-12-03T10:00:00.000Z";
        let path = layout.project.to_str().unwrap();
        fs::write(
            layout.data_dir.join("recent-projects.json"),
            json!([{"path": path, "name": "scratch", "openedAt": at}]).to_string(),
        )
        .unwrap();
        fs::write(
            layout.data_dir.join("project-registry.json"),
            serde_json::to_string_pretty(&json!({"scanned": true, "projects": [{"id": path, "path": path, "name": "scratch", "position": null, "openedAt": at}], "links": []})).unwrap(),
        )
        .unwrap();
        layout
    }
}

pub fn copy_tree(from: &Path, to: &Path) {
    let status = Command::new("cp")
        .arg("-Rp")
        .arg(from)
        .arg(to)
        .status()
        .unwrap();
    assert!(status.success());
}

/// The owner binary serving `layout`, started with `extra` arguments.
pub struct Running {
    pub child: Child,
    pub socket: PathBuf,
    stdin: Option<ChildStdin>,
}

impl Running {
    pub fn owner(layout: &Layout, extra: &[&str], env: &[(&str, &str)]) -> Self {
        let mut command = Command::new(OWNER);
        command
            .arg("serve")
            .arg("--data-dir")
            .arg(&layout.data_dir)
            .args(["--app-version", "cp4c-qualification", "--cwd", "/"])
            .arg("--chats-home")
            .arg(&layout.chats_home)
            .arg("--worktree-root")
            .arg(&layout.worktree_root)
            .args(extra)
            .env_remove("ELECTRON_RUN_AS_NODE")
            .env_remove("MILAGRE_DATA_DIR");
        for (name, value) in env {
            command.env(name, value);
        }
        Self::start(command)
    }

    pub fn start(mut command: Command) -> Self {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let ready: Value =
            serde_json::from_str(&line).unwrap_or_else(|_| panic!("no ready line: {line:?}"));
        assert_eq!(ready["status"], "ready", "{ready}");
        Self {
            child,
            socket: PathBuf::from(ready["socketPath"].as_str().unwrap()),
            stdin,
        }
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    /// `daemon:stop`, then the exit status.
    pub fn stop(mut self) -> std::process::ExitStatus {
        let mut stream = UnixStream::connect(&self.socket).unwrap();
        writeln!(
            stream,
            "{}",
            json!({"v":1,"id":1,"method":"daemon:stop","args":[]})
        )
        .unwrap();
        let mut reader = BufReader::new(stream);
        loop {
            let mut line = String::new();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            let value: Value = serde_json::from_str(&line).unwrap();
            if value.get("id") == Some(&json!(1)) {
                assert_eq!(value["result"], json!({"stopping": true}), "{value}");
                break;
            }
        }
        self.wait()
    }

    /// Ends stdin and waits (the Node harness and the owner both stop at the end of stdin).
    pub fn wait(&mut self) -> std::process::ExitStatus {
        drop(self.stdin.take());
        let until = Instant::now() + Duration::from_secs(60);
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            if Instant::now() > until {
                let _ = self.child.kill();
                panic!("the owner didn't exit");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

/// Every descendant of `pid` now (`pgrep -P`, recursively).
pub fn descendants(pid: u32) -> Vec<u32> {
    let mut found = Vec::new();
    let mut queue = vec![pid];
    while let Some(parent) = queue.pop() {
        let output = Command::new("/usr/bin/pgrep")
            .args(["-P", &parent.to_string()])
            .output()
            .unwrap();
        for child in String::from_utf8_lossy(&output.stdout)
            .split_whitespace()
            .filter_map(|text| text.parse().ok())
        {
            found.push(child);
            queue.push(child);
        }
    }
    found
}

pub fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

/// What one provider's script ran, as the client saw it.
#[derive(Clone, Copy)]
pub struct Script<'a> {
    pub provider: &'a str,
    pub model: &'a str,
    pub effort: Option<&'a str>,
    pub mode: PermissionMode,
    pub first: &'a str,
    pub queued: &'a str,
    pub interrupted: Option<&'a str>,
    pub timeout: Duration,
}

impl Script<'static> {
    /// The real-provider script: each provider's smallest model at low effort, three short prompts.
    pub fn real(provider: &str) -> Self {
        let (provider, model) = if provider == "claude" {
            ("claude", "claude-haiku-5-5")
        } else {
            ("codex", "gpt-6-luna")
        };
        Script {
            provider,
            model,
            effort: Some("low"),
            mode: PermissionMode::Auto,
            first: "Reply with only the word ok.",
            queued:
                "Read the file NOTE.txt in the current folder and reply with only its contents.",
            interrupted: Some(
                "Without using any tool, write the numbers 1 to 400, one per line, nothing else.",
            ),
            timeout: Duration::from_secs(240),
        }
    }
}

fn turn_end(kind: &str) -> bool {
    matches!(kind, "turn-completed" | "turn-failed" | "turn-cancelled")
}

fn agent_events(events: &Mutex<Vec<Value>>, chat: &str, from: usize) -> Vec<String> {
    events.lock().unwrap()[from..]
        .iter()
        .filter(|event| event["channel"] == "agent:event" && event["chat"] == chat)
        .filter_map(|event| event["type"].as_str().map(str::to_owned))
        .collect()
}

/// Runs `script` in a new Chat of `layout`'s Project on whichever owner serves its data directory: the first message,
/// a message queued behind it, then (optionally) a third one interrupted as soon as it streams.
pub async fn run(layout: &Layout, script: Script<'_>) -> Value {
    let path = layout.project.to_str().unwrap();
    let owner = InstalledOwner::adopt_profile(&layout.data_dir)
        .await
        .expect("adopt_profile");
    let project = owner.project(path).unwrap();
    let (client, _, mut notifications) = project.connect(ClientOptions::default()).await.unwrap();
    client.load_view(path).await.unwrap();
    let snapshot = client.runtime_snapshot().await.unwrap();
    client.accept_snapshot(&snapshot).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let collected = events.clone();
    let collector = tokio::spawn(async move {
        while let Some(notice) = notifications.next().await {
            let Notice::Event {
                channel, payload, ..
            } = notice
            else {
                break;
            };
            let entry = if channel == "agent:event" {
                json!({"channel": channel, "chat": payload["chatId"], "type": payload["event"]["type"], "event": payload["event"]})
            } else {
                json!({"channel": channel})
            };
            collected.lock().unwrap().push(entry);
        }
    });
    let actions = project
        .chat_actions(&client, script.provider, script.model)
        .unwrap();
    let options = |queue: bool| SendOptions {
        permission_mode: script.mode,
        effort: script.effort.map(str::to_owned),
        replies: ReplyStyle::Normal,
        tldr_enabled: true,
        ultracode: false,
        fast_mode: false,
        queue,
    };
    // Idle: every turn sent so far has ended (its turn-end event arrived), nothing runs and nothing is queued.
    let idle = |chat: u64, turns: usize| {
        let (client, events) = (&client, &events);
        async move {
            let key = format!("{path}#{chat}");
            let until = Instant::now() + script.timeout;
            loop {
                assert!(Instant::now() < until, "Chat {chat} never went idle");
                let ended = agent_events(events, &key, 0)
                    .iter()
                    .filter(|kind| turn_end(kind))
                    .count();
                if ended >= turns {
                    let runs = client.chat_runs().await.unwrap();
                    let state = client.state_read(path).await.unwrap();
                    let queued = state.state["sessions"][chat.to_string()]["queued"]
                        .as_array()
                        .is_some_and(|queued| !queued.is_empty());
                    let running = runs.runs.as_object().is_some_and(|runs| !runs.is_empty());
                    if !running && !queued {
                        return;
                    }
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
    };
    let mut steps = Vec::new();
    let first = actions
        .send(
            SendTarget::NewProjectChat,
            script.first,
            &format!("cp4c-{}-first", script.provider),
            options(false),
        )
        .await;
    let first = first.unwrap_or_else(|error| panic!("first send: {error:?}"));
    let chat = first["sessionId"].as_u64().unwrap();
    let key = format!("{path}#{chat}");
    steps.push(json!({"step": "send", "result": first}));
    let queued = actions
        .send(
            SendTarget::Existing(chat),
            script.queued,
            &format!("cp4c-{}-queued", script.provider),
            options(true),
        )
        .await;
    let mut turns = 1 + usize::from(queued.is_ok());
    steps.push(json!({"step": "queue", "result": format!("{queued:?}")}));
    idle(chat, turns).await;
    if let Some(prompt) = script.interrupted {
        let from = events.lock().unwrap().len();
        let sent = actions
            .send(
                SendTarget::Existing(chat),
                prompt,
                &format!("cp4c-{}-interrupted", script.provider),
                options(false),
            )
            .await
            .unwrap();
        steps.push(json!({"step": "send", "result": sent}));
        let until = Instant::now() + script.timeout;
        turns += 1;
        let seen = loop {
            let seen = agent_events(&events, &key, from);
            let busy = seen.iter().any(|kind| {
                kind.contains("delta") || kind.starts_with("step-") || kind.ends_with("-request")
            });
            let ended = seen.iter().any(|kind| turn_end(kind));
            if busy || ended || Instant::now() >= until {
                break seen;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        steps.push(json!({"step": "before-interrupt", "events": seen}));
        let interrupted = actions.interrupt(chat).await;
        steps.push(json!({"step": "interrupt", "result": format!("{interrupted:?}")}));
        idle(chat, turns).await;
    }
    let messages = client
        .chat_messages(
            path,
            chat,
            ChatPageOptions {
                turns: Some(50),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let state = client.state_read(path).await.unwrap().state;
    tokio::time::sleep(Duration::from_millis(300)).await;
    client.disconnect();
    collector.abort();
    let events = events.lock().unwrap().clone();
    json!({
        "provider": script.provider,
        "chat": chat,
        "steps": steps,
        "events": events,
        "messages": messages,
        "session": state["sessions"][chat.to_string()],
        "state": state,
    })
}

pub fn block_on<T>(future: impl std::future::Future<Output = T>) -> T {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(future)
}

pub fn fake_opencode(dir: &Path) -> PathBuf {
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
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

pub fn fake_pi(dir: &Path) -> PathBuf {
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
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

pub fn fake_acp(dir: &Path, vendor: &str) -> PathBuf {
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
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}
