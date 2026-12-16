//! CP4c: real Claude and Codex turns (approved by Victor on 2026-12-03 for a throwaway profile and a few short turns).
//! The same script runs through the unchanged `InstalledOwner` client on this repo's Node daemon and on the Rust owner
//! (`--provider-launch`), each on a copy of one new profile; then Node reopens what Rust wrote.
//!
//! Ignored, and a no-op unless `CP4C_REAL_TURNS=1`: it spends real usage. `CP4C_PROVIDERS` (default `claude,codex`)
//! and `CP4C_SIDES` (default `node,rust`) narrow it; `CP4C_OUT` keeps the recordings and the report.
#![cfg(feature = "real-providers")]

mod support;

use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use support::{alive, block_on, copy_tree, descendants, Layout, Running, Script};

const SCRIPT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/real-qualification.cjs");

fn which(name: &str) -> PathBuf {
    let output = Command::new("/usr/bin/which").arg(name).output().unwrap();
    assert!(output.status.success(), "{name} isn't on PATH");
    PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
}

fn version(program: &Path) -> String {
    let output = Command::new(program)
        .arg("--version")
        .current_dir("/")
        .output()
        .unwrap();
    assert!(output.status.success(), "{} --version", program.display());
    String::from_utf8_lossy(&output.stdout).trim().to_owned()
}

fn launch(dir: &Path) -> (PathBuf, Value) {
    let home = PathBuf::from(std::env::var("HOME").unwrap());
    let path = std::env::var("PATH").unwrap();
    let user = std::env::var("USER").unwrap();
    let entry = |program: PathBuf, config: &str| json!({"program": program, "home": home, "configDirectory": home.join(config), "path": path, "user": user});
    let (claude, codex) = (which("claude"), which("codex"));
    let versions = json!({"claude": version(&claude), "codex": version(&codex)});
    let launch = json!({
        "skillsDirectory": support::repo().join("packages/core/src/bundled-skills"),
        "claude": entry(claude, ".claude"),
        "codex": entry(codex, ".codex"),
    });
    let file = dir.join("launch.json");
    fs::write(&file, launch.to_string()).unwrap();
    (file, versions)
}

fn command_of(pid: u32) -> String {
    Command::new("ps")
        .args(["-o", "command=", "-p", &pid.to_string()])
        .output()
        .map(|output| {
            let text = String::from_utf8_lossy(&output.stdout);
            text.split_whitespace()
                .take(3)
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

struct Sampler {
    seen: Arc<Mutex<BTreeMap<u32, String>>>,
    done: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Sampler {
    fn start(pid: u32) -> Self {
        let seen: Arc<Mutex<BTreeMap<u32, String>>> = Arc::default();
        let done = Arc::new(AtomicBool::new(false));
        let thread = {
            let (seen, done) = (seen.clone(), done.clone());
            std::thread::spawn(move || {
                while !done.load(Ordering::Relaxed) {
                    for child in descendants(pid) {
                        seen.lock()
                            .unwrap()
                            .entry(child)
                            .or_insert_with(|| command_of(child));
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
            })
        };
        Self {
            seen,
            done,
            thread: Some(thread),
        }
    }

    fn finish(mut self) -> BTreeMap<u32, String> {
        self.done.store(true, Ordering::Relaxed);
        self.thread.take().unwrap().join().unwrap();
        let seen = self.seen.lock().unwrap().clone();
        seen
    }
}

fn files(root: &Path, under: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut stack = vec![under.to_owned()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let relative = path.strip_prefix(root).unwrap().display().to_string();
            if relative.contains("runtime.lock") || relative.contains("/.git/") {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
            } else {
                found.push(relative);
            }
        }
    }
    found.sort();
    found
}

fn classify(message: &Value) -> Value {
    let body = message["body"].as_str().unwrap_or("").to_lowercase();
    let role = &message["role"];
    let kind = if role == "user" {
        "prompt"
    } else if body.contains("pineapple-42") {
        "note"
    } else if body.trim_matches(|c: char| !c.is_alphanumeric()) == "ok" {
        "ok"
    } else {
        "other"
    };
    json!({"role": role, "kind": kind, "outcome": message.get("outcome")})
}

fn normalize(value: &Value, key: &str) -> Value {
    match value {
        Value::Object(object) => Value::Object(
            object
                .iter()
                .map(|(name, item)| (name.clone(), normalize(item, name)))
                .collect(),
        ),
        Value::Array(items) if key == "steps" => Value::Array(
            items
                .iter()
                .filter(|step| step["kind"] != "thinking")
                .map(|step| normalize(step, key))
                .collect(),
        ),
        Value::Array(items) => {
            Value::Array(items.iter().map(|item| normalize(item, key)).collect())
        }
        Value::Number(_) if matches!(key, "durationMs" | "used") => json!("<n>"),
        Value::Number(number) if number.as_f64().is_some_and(|n| n > 1.0e12) => json!("<ms>"),
        Value::String(text)
            if matches!(
                key,
                "body"
                    | "text"
                    | "id"
                    | "nativeId"
                    | "native_session_id"
                    | "resumeId"
                    | "turnId"
                    | "threadId"
                    | "lastAt"
                    | "firstAt"
            ) || text.len() == 24 && text.ends_with('Z') =>
        {
            json!("<text>")
        }
        other => other.clone(),
    }
}

fn differences(path: &str, node: &Value, rust: &Value, out: &mut Vec<Value>) {
    match (node, rust) {
        (Value::Object(a), Value::Object(b)) => {
            for key in a.keys().chain(b.keys()).collect::<BTreeSet<_>>() {
                let (x, y) = (
                    a.get(key).unwrap_or(&Value::Null),
                    b.get(key).unwrap_or(&Value::Null),
                );
                differences(&format!("{path}.{key}"), x, y, out);
            }
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            for (index, (x, y)) in a.iter().zip(b).enumerate() {
                differences(&format!("{path}[{index}]"), x, y, out);
            }
        }
        _ if node != rust => out.push(json!({"path": path, "node": node, "rust": rust})),
        _ => {}
    }
}

fn collapsed(events: &Value, chat: u64) -> Vec<String> {
    let suffix = format!("#{chat}");
    let mut sequence: Vec<String> = Vec::new();
    for event in events.as_array().unwrap() {
        let ours = event["chat"]
            .as_str()
            .is_some_and(|name| name.ends_with(&suffix));
        if event["channel"] != "agent:event" || !ours {
            continue;
        }
        let label = event["type"].as_str().unwrap_or("?").to_owned();
        if !(label.ends_with("-delta") && sequence.last() == Some(&label)) {
            sequence.push(label);
        }
    }
    sequence
}

fn core(sequence: &[String]) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for label in sequence {
        if label.starts_with("step-") || label == "context-usage" {
            continue;
        }
        if !(label.ends_with("-delta") && kept.last() == Some(label)) {
            kept.push(label.clone());
        }
    }
    kept
}

fn check(recording: &Value, provider: &str, side: &str, expected: &[(&str, &str)]) -> Vec<Value> {
    let messages = recording["messages"]["messages"].as_array().unwrap();
    let kinds: Vec<_> = messages.iter().map(classify).collect();
    assert_eq!(kinds.len(), expected.len(), "{side} {provider}: {kinds:?}");
    for (kind, (role, want)) in kinds.iter().zip(expected) {
        assert_eq!(kind["role"], *role, "{side} {provider}: {kinds:?}");
        assert!(
            *want == "*" || kind["kind"] == *want,
            "{side} {provider}: {kinds:?} {messages:?}"
        );
    }
    assert_eq!(
        recording["session"]["provider"], provider,
        "{side} {provider}"
    );
    kinds
}

struct Plan {
    launch_file: PathBuf,
    providers: Vec<String>,
    sides: Vec<String>,
    script: fn(&str) -> Script<'static>,
    expected: &'static [(&'static str, &'static str)],
    out: PathBuf,
}

fn finish(
    layout: &Layout,
    mut owner: Running,
    stop: bool,
    sampler: Sampler,
    recorded: Map<String, Value>,
) -> Value {
    let live: BTreeMap<u32, String> = descendants(owner.pid())
        .into_iter()
        .map(|pid| (pid, command_of(pid)))
        .collect();
    let status = if stop { owner.stop() } else { owner.wait() };
    let agents = sampler.finish();
    assert!(status.success(), "the owner exited with {status}");
    let stopped = Instant::now();
    let left = loop {
        let left: Vec<_> = live
            .iter()
            .filter(|(pid, command)| alive(**pid) && command_of(**pid) == **command)
            .collect();
        if left.is_empty() || stopped.elapsed() > Duration::from_secs(10) {
            break left;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    assert!(
        left.is_empty(),
        "agent processes outlived the owner by 10 s: {left:?}"
    );
    assert!(!layout.data_dir.join("runtime.lock").exists());
    let commands: BTreeSet<_> = agents.values().collect();
    json!({
        "recorded": recorded,
        "agentProcesses": {"count": agents.len(), "commands": commands, "lastExitAfterOwnerMs": stopped.elapsed().as_millis()},
        "files": files(&layout.root, &layout.root),
    })
}

fn rollback(layout: &Layout, providers: &[String], rust: &Value, out: &Path) -> Value {
    let reopened = out.join("reopened.json");
    let status = Command::new("node")
        .arg(SCRIPT)
        .arg("reopen")
        .arg(&layout.root)
        .arg(&reopened)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .status()
        .unwrap();
    assert!(status.success(), "Node couldn't reopen the Rust profile");
    let reopened: Value = serde_json::from_slice(&fs::read(&reopened).unwrap()).unwrap();
    for provider in providers {
        let recorded = &rust["recorded"][provider];
        let chat = recorded["chat"].to_string();
        assert_eq!(
            reopened["chats"][&chat]["messages"], recorded["messages"]["messages"],
            "Node reads {provider}'s Chat back differently"
        );
        for field in ["provider", "permissionMode", "nativeId"] {
            assert_eq!(
                reopened["state"]["sessions"][&chat][field], recorded["session"][field],
                "{provider} {field}"
            );
        }
    }
    json!("Node reopened the Rust profile and read every Chat back")
}

fn compare(
    providers: &[String],
    expected: &[(&str, &str)],
    report: &Map<String, Value>,
) -> Map<String, Value> {
    let mut comparison = Map::new();
    for provider in providers {
        let mut entry = Map::new();
        for name in ["node", "rust"] {
            if let Some(recording) = report.get(name).map(|side| &side["recorded"][provider]) {
                let kinds = check(recording, provider, name, expected);
                let events = collapsed(&recording["events"], recording["chat"].as_u64().unwrap());
                entry.insert(
                    name.into(),
                    json!({"messages": kinds, "events": core(&events), "allEvents": events, "steps": recording["steps"]}),
                );
            }
        }
        if let (Some(node), Some(rust)) = (report.get("node"), report.get("rust")) {
            let (a, b) = (&node["recorded"][provider], &rust["recorded"][provider]);
            let mut found = Vec::new();
            differences(
                "messages",
                &normalize(&a["messages"], ""),
                &normalize(&b["messages"], ""),
                &mut found,
            );
            differences(
                "session",
                &normalize(&a["session"], ""),
                &normalize(&b["session"], ""),
                &mut found,
            );
            entry.insert("differences".into(), Value::Array(found));
        }
        comparison.insert(provider.clone(), Value::Object(entry));
    }
    if let (Some(node), Some(rust)) = (report.get("node"), report.get("rust")) {
        let (a, b): (BTreeSet<String>, BTreeSet<String>) = (
            serde_json::from_value(node["files"].clone()).unwrap(),
            serde_json::from_value(rust["files"].clone()).unwrap(),
        );
        comparison.insert(
            "files".into(),
            json!({"nodeOnly": a.difference(&b).collect::<Vec<_>>(), "rustOnly": b.difference(&a).collect::<Vec<_>>()}),
        );
    }
    comparison
}

fn qualify(base: &Path, plan: &Plan) -> Value {
    fs::create_dir_all(&plan.out).unwrap();
    let root = base.join("copy");
    let layout = Layout::create(&root);
    let seed = base.join("seed");
    copy_tree(&root, &seed);
    let run = |owner: Running, stop: bool| {
        let sampler = Sampler::start(owner.pid());
        let mut recorded = Map::new();
        for provider in &plan.providers {
            recorded.insert(
                provider.clone(),
                block_on(support::run(&layout, (plan.script)(provider))),
            );
        }
        finish(&layout, owner, stop, sampler, recorded)
    };
    let save = |name: &str, value: &Value| {
        fs::write(
            plan.out.join(name),
            serde_json::to_string_pretty(value).unwrap(),
        )
        .unwrap();
    };

    let mut report = Map::new();
    if plan.sides.iter().any(|side| side == "node") {
        let mut command = Command::new("node");
        command
            .arg(SCRIPT)
            .arg("serve")
            .arg(&root)
            .arg(&plan.launch_file)
            .env_remove("ELECTRON_RUN_AS_NODE");
        let node = run(Running::start(command), false);
        save("node.json", &node);
        report.insert("node".into(), node);
        fs::rename(&root, base.join("node-copy")).unwrap();
        copy_tree(&seed, &root);
    }
    if plan.sides.iter().any(|side| side == "rust") {
        let owner = Running::owner(
            &layout,
            &["--provider-launch", plan.launch_file.to_str().unwrap()],
            &[],
        );
        let rust = run(owner, true);
        save("rust.json", &rust);
        report.insert("rust".into(), rust);
        let rollback = rollback(&layout, &plan.providers, &report["rust"], &plan.out);
        report.insert("rollback".into(), rollback);
    }
    let summary = json!({
        "providers": plan.providers,
        "rollback": report.get("rollback"),
        "comparison": compare(&plan.providers, plan.expected, &report),
    });
    save("report.json", &summary);
    summary
}

fn stand_in(provider: &str) -> Script<'static> {
    Script {
        model: "fixture-model",
        interrupted: None,
        timeout: Duration::from_secs(30),
        ..Script::real(provider)
    }
}

#[test]
fn the_qualification_harness_runs_both_owners_with_a_stand_in_codex() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let tools = base.join("tools");
    let home = tools.join("home");
    fs::create_dir_all(home.join(".codex")).unwrap();
    let codex = support::fake_codex(&tools, "reply");
    let launch_file = tools.join("launch.json");
    fs::write(
        &launch_file,
        json!({
            "skillsDirectory": support::repo().join("packages/core/src/bundled-skills"),
            "codex": {"program": codex, "home": home, "configDirectory": home.join(".codex"), "path": "/usr/bin:/bin", "user": "cp4c"},
        })
        .to_string(),
    )
    .unwrap();
    let plan = Plan {
        launch_file,
        providers: vec!["codex".into()],
        sides: vec!["node".into(), "rust".into()],
        script: stand_in,
        expected: &[
            ("user", "prompt"),
            ("assistant", "other"),
            ("user", "prompt"),
            ("assistant", "other"),
        ],
        out: out(&base),
    };
    let summary = qualify(&base, &plan);
    assert_matches(&summary["comparison"], &plan.providers);
}

fn assert_matches(comparison: &Value, providers: &[String]) {
    for provider in providers {
        let compared = &comparison[provider];
        if compared.get("differences").is_none() {
            continue;
        }
        assert_eq!(
            compared["node"]["events"], compared["rust"]["events"],
            "{provider}: {comparison:#}"
        );
        assert_eq!(
            unexplained(&compared["differences"]),
            json!([]),
            "{provider}: {comparison:#}"
        );
    }
}

fn unexplained(differences: &Value) -> Value {
    let known = |difference: &&Value| {
        let path = difference["path"].as_str().unwrap_or("");
        let native = path.starts_with("messages.messages[")
            && path.ends_with("].native")
            && difference["rust"].is_null();
        let title = path == "session.titlePending" && difference["node"].is_null();
        native || title
    };
    Value::Array(
        differences
            .as_array()
            .unwrap()
            .iter()
            .filter(|difference| !known(difference))
            .cloned()
            .collect(),
    )
}

fn out(base: &Path) -> PathBuf {
    std::env::var("CP4C_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| base.join("out"))
}

fn list(name: &str, default: &str) -> Vec<String> {
    std::env::var(name)
        .unwrap_or_else(|_| default.into())
        .split(',')
        .map(str::to_owned)
        .collect()
}

#[test]
#[ignore = "real Claude and Codex turns: set CP4C_REAL_TURNS=1 and pass --ignored"]
fn real_turns_match_node_and_node_reopens_the_rust_profile() {
    if std::env::var("CP4C_REAL_TURNS").as_deref() != Ok("1") {
        eprintln!("CP4C_REAL_TURNS isn't 1: no real turn runs");
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let (launch_file, versions) = launch(&base);
    let plan = Plan {
        launch_file,
        providers: list("CP4C_PROVIDERS", "claude,codex"),
        sides: list("CP4C_SIDES", "node,rust"),
        script: Script::real,
        expected: REAL_EXPECTED,
        out: out(&base),
    };
    let summary = qualify(&base, &plan);
    eprintln!("{versions}\n{summary:#}");
    assert_matches(&summary["comparison"], &plan.providers);
}

const REAL_EXPECTED: &[(&str, &str)] = &[
    ("user", "prompt"),
    ("assistant", "ok"),
    ("user", "prompt"),
    ("assistant", "note"),
    ("user", "prompt"),
    ("assistant", "*"),
];

#[test]
#[ignore = "replays saved real recordings offline: set CP4C_REPLAY to folder[=provider+provider],... and pass --ignored"]
fn saved_real_recordings_match_node() {
    let Ok(folders) = std::env::var("CP4C_REPLAY") else {
        eprintln!("CP4C_REPLAY isn't set: nothing to replay");
        return;
    };
    for entry in folders.split(',') {
        let (folder, only) = entry.split_once('=').unwrap_or((entry, ""));
        let folder = PathBuf::from(folder);
        let mut report = Map::new();
        for side in ["node", "rust"] {
            let saved = fs::read(folder.join(format!("{side}.json"))).unwrap();
            report.insert(side.into(), serde_json::from_slice(&saved).unwrap());
        }
        let providers: Vec<String> = report["node"]["recorded"]
            .as_object()
            .unwrap()
            .keys()
            .filter(|provider| only.is_empty() || only.split('+').any(|name| name == *provider))
            .cloned()
            .collect();
        let comparison = Value::Object(compare(&providers, REAL_EXPECTED, &report));
        eprintln!("{}\n{comparison:#}", folder.display());
        assert_matches(&comparison, &providers);
    }
}
