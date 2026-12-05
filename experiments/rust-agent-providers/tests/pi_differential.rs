//! Runs each scenario through Node's PiSession (`tests/pi/node-driver.cjs`) and through the Rust adapter, both
//! against the fake Pi in `packages/core/src/agents/fixtures`, and compares what each emitted, how each start
//! resolved, how each answer settled and how Pi was launched.
use milagre_agent_providers::pi::{self, CommandPolicy, Instructions, ModelList, PiConfig};
use milagre_owner_store::{
    chat_host::{AnswerId, AnswerOutcome, Provider, ProviderEvent, TurnId},
    jsjson::RawJson,
};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

const CHAT: &str = "chat-pi-differential";
const TIMINGS: [&str; 4] = ["startedAt", "endedAt", "durationMs", "ttftMs"];
const RATES_PAST_A_100_MS_WINDOW: [&str; 2] = ["outputTps", "prefillTps"];
const HOSTED: &str = "pi:openrouter/z-ai/glm-4.6";
const LOCAL: &str = "ollama:qwen3:8b";

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn node() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .map(|dir| dir.join("node"))
        .find(|file| file.is_file())
        .expect("node must be installed to run the Pi differential test")
}

fn instructions() -> Instructions {
    static TEXTS: OnceLock<Instructions> = OnceLock::new();
    TEXTS
        .get_or_init(|| {
            let texts = run_node_script(&["--instructions".into()]);
            Instructions {
                hosted: texts["hosted"].as_str().unwrap().to_owned(),
                local: texts["local"].as_str().unwrap().to_owned(),
            }
        })
        .clone()
}

fn run_node_script(args: &[String]) -> Value {
    let output = Command::new(node())
        .arg(root().join("tests/pi/node-driver.cjs"))
        .args(args)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .output()
        .expect("node runs");
    assert!(
        output.status.success(),
        "node driver failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("node driver prints JSON")
}

/// Answers like `commandRisk` and `writesRemote` for the commands the scenarios run.
struct Policy;

impl CommandPolicy for Policy {
    fn risk(&self, command: &str, _cwd: &str, _roots: &[String]) -> Option<String> {
        match command {
            "ls" => None,
            "git push origin main" => Some("writes to GitHub".into()),
            other => Some(format!("runs {other}")),
        }
    }

    fn writes_remote(&self, command: &str) -> bool {
        command.starts_with("git push")
    }

    fn babysit_denial(&self, command: &str, guard: &Value) -> Option<String> {
        (command.starts_with("git push") && guard["level"].as_u64().unwrap_or(0) < 3).then(|| {
            "Babysit level Report only doesn't allow pushing to GitHub. Change it in Settings › Worktrees › Babysit PRs.".to_owned()
        })
    }
}

struct Setup {
    _dir: tempfile::TempDir,
    cwd: PathBuf,
    profile: PathBuf,
    launches: PathBuf,
    env: BTreeMap<String, String>,
    ollama: bool,
    installed: bool,
    idle_ms: Option<u64>,
    list_delay_ms: Option<u64>,
    grace_ms: Option<u64>,
}

fn setup(scenario: &str, extra: &[(&str, &str)]) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let cwd = base.join("cwd");
    let profile = base.join("profile");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::create_dir_all(&profile).unwrap();
    std::fs::create_dir_all(base.join("home")).unwrap();
    let launches = base.join("launches.jsonl");
    let mut env = BTreeMap::from([
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ("HOME".to_owned(), base.join("home").display().to_string()),
        ("USER".to_owned(), "tester".to_owned()),
        ("FAKE_SCENARIO".to_owned(), scenario.to_owned()),
        ("FAKE_LAUNCHES".to_owned(), launches.display().to_string()),
        ("ANTHROPIC_OAUTH_TOKEN".to_owned(), "hidden".to_owned()),
        ("SHLVL".to_owned(), "2".to_owned()),
    ]);
    for (key, value) in extra {
        env.insert((*key).to_owned(), (*value).to_owned());
    }
    Setup {
        _dir: dir,
        cwd,
        profile,
        launches,
        env,
        ollama: true,
        installed: true,
        idle_ms: None,
        list_delay_ms: None,
        grace_ms: None,
    }
}

fn wrapper() -> PathBuf {
    root().join("tests/fixtures/pi/recording-pi.cjs")
}

fn launches(setup: &Setup) -> Value {
    let text = std::fs::read_to_string(&setup.launches).unwrap_or_default();
    let _ = std::fs::remove_file(&setup.launches);
    Value::Array(
        text.lines()
            .map(|line| {
                let mut launch: Value = serde_json::from_str(line).unwrap();
                let env: BTreeMap<String, Value> =
                    serde_json::from_value(launch["env"].take()).unwrap();
                launch["env"] = json!(env);
                launch
            })
            .collect(),
    )
}

fn run_node(setup: &Setup, steps: &Value) -> Value {
    let scenario = json!({
        "setup": {
            "cwd": setup.cwd,
            "profile": setup.profile,
            "wrapper": wrapper(),
            "env": setup.env,
            "chatId": CHAT,
            "ollama": setup.ollama,
            "installed": setup.installed,
            "idleMs": setup.idle_ms,
            "listDelayMs": setup.list_delay_ms,
            "interruptGraceMs": setup.grace_ms,
        },
        "steps": steps,
    });
    let file = setup.cwd.parent().unwrap().join("scenario.json");
    std::fs::write(&file, scenario.to_string()).unwrap();
    let mut record = run_node_script(&[file.display().to_string()]);
    record["launches"] = launches(setup);
    record
}

fn request(setup: &Setup, start: &Value) -> Value {
    json!({
        "provider": "pi",
        "model": start.get("model").cloned().unwrap_or(Value::Null),
        "permissionMode": start.get("permissionMode").cloned().unwrap_or(json!("ask")),
        "effort": start.get("effort").cloned().unwrap_or(Value::Null),
        "ultracode": false,
        "fastMode": false,
        "replies": null,
        "tldrEnabled": true,
        "prompt": start["prompt"],
        "compactWindow": null,
        "chatId": CHAT,
        "cwd": setup.cwd,
        "images": [],
        "resumeId": start.get("resumeId").cloned().unwrap_or(Value::Null),
        "guard": start.get("guard").cloned().unwrap_or(Value::Null),
    })
}

struct Rust {
    adapter: milagre_agent_providers::adapter::Adapter<pi::PiDriver>,
    events: Vec<Value>,
    started: Vec<Value>,
    settled: BTreeMap<u64, bool>,
}

impl Rust {
    fn pump(&mut self) {
        for event in self.adapter.take_events() {
            match event {
                ProviderEvent::Agent { event, .. } => self.events.push(event.0),
                ProviderEvent::Started { result, .. } => self.started.push(result.0),
                ProviderEvent::StartFailed { error, .. } => {
                    self.started.push(json!({ "error": error.message }))
                }
                ProviderEvent::AnswerSettled {
                    answer, outcome, ..
                } => {
                    let taken = match outcome {
                        AnswerOutcome::Accepted => true,
                        AnswerOutcome::NotWaiting => false,
                        other => panic!("answer settled {other:?}"),
                    };
                    self.settled.insert(answer.0, taken);
                }
                other => panic!("unexpected {other:?}"),
            }
        }
    }

    fn wait(&mut self, what: &str, done: impl Fn(&Rust) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            self.pump();
            if done(self) {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {what}: {:#?}",
                self.events
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn count(&self, kind: &str) -> usize {
        self.events
            .iter()
            .filter(|event| event["type"] == kind)
            .count()
    }
}

fn run_rust(setup: &Setup, steps: &Value) -> Value {
    let source: pi::ModelSource = {
        let ollama = setup.ollama;
        let slow = setup.list_delay_ms.is_some();
        Arc::new(move |_query: &pi::ModelQuery, cancel: &pi::Cancel| {
            let deadline = Instant::now() + Duration::from_secs(30);
            while slow && Instant::now() < deadline {
                if cancel.is_cancelled() {
                    return Err("The agent session closed before this message was sent.".into());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Ok(ModelList {
                local: ollama.then(|| {
                    vec![json!({ "name": "qwen3:8b", "capabilities": ["tools", "thinking"], "contextWindow": 65536 })]
                }),
                models: vec![
                    json!({ "id": "pi:ollama/qwen3:8b", "name": "qwen3:8b", "recommended": true, "efforts": ["low", "medium", "high"], "local": true }),
                    json!({ "id": "pi:openrouter/z-ai/glm-4.6", "name": "GLM 4.6", "recommended": false, "efforts": [] }),
                ],
                hidden: vec!["openai-codex".into()],
            })
        })
    };
    let mut config = PiConfig::new(
        setup.installed.then(node),
        setup.env.clone(),
        setup.profile.clone(),
        instructions(),
        source,
    );
    config.args = vec![wrapper().display().to_string()];
    config.skills = Some(root().join("../../packages/core/src/bundled-skills"));
    config.commands = Some(Arc::new(Policy));
    if let Some(idle) = setup.idle_ms {
        config.idle = Duration::from_millis(idle);
    }
    if let Some(grace) = setup.grace_ms {
        config.interrupt_grace = Duration::from_millis(grace);
    }
    let mut rust = Rust {
        adapter: pi::adapter(config, None, None),
        events: Vec::new(),
        started: Vec::new(),
        settled: BTreeMap::new(),
    };
    let monitor = rust.adapter.monitor();
    let mut turn = TurnId(0);
    let mut answers = 0;
    for step in steps.as_array().unwrap() {
        if let Some(start) = step.get("start") {
            turn = TurnId(turn.0 + 1);
            rust.adapter
                .start_turn(turn, &RawJson(request(setup, start)))
                .unwrap();
        } else if let Some(wait) = step.get("waitFor") {
            let kind = wait["type"].as_str().unwrap().to_owned();
            let count = wait.get("count").and_then(Value::as_u64).unwrap_or(1) as usize;
            rust.wait(&kind.clone(), move |rust| rust.count(&kind) >= count);
        } else if let Some(count) = step.get("waitStarted").and_then(Value::as_u64) {
            rust.wait("starts", |rust| rust.started.len() >= count as usize);
        } else if let Some(decision) = step.get("permission").and_then(Value::as_str) {
            rust.pump();
            let id = rust
                .events
                .iter()
                .rev()
                .find(|event| event["type"] == "permission-request")
                .map(|event| event["requestId"].as_str().unwrap().to_owned())
                .unwrap();
            answers += 1;
            rust.adapter
                .respond_permission(CHAT, turn, AnswerId(answers), &id, decision)
                .unwrap();
            rust.wait("the answer", |rust| rust.settled.contains_key(&answers));
        } else if step.get("question").is_some() {
            answers += 1;
            rust.adapter
                .answer_question(
                    CHAT,
                    turn,
                    AnswerId(answers),
                    "question-1",
                    &RawJson(Value::Null),
                )
                .unwrap();
            rust.wait("the answer", |rust| rust.settled.contains_key(&answers));
        } else if step.get("interrupt").is_some() {
            rust.adapter.interrupt(CHAT, turn).unwrap();
        } else if step.get("close").is_some() {
            let asked = Instant::now();
            rust.adapter.close_chat(CHAT, turn).unwrap();
            assert!(monitor.wait_stopped(Duration::from_secs(20)));
            assert!(
                asked.elapsed() < Duration::from_secs(5),
                "the close waited {:?}",
                asked.elapsed()
            );
        } else if let Some(ms) = step.get("sleep").and_then(Value::as_u64) {
            std::thread::sleep(Duration::from_millis(ms));
        }
    }
    rust.pump();
    rust.adapter.shutdown();
    assert!(monitor.wait_stopped(Duration::from_secs(20)));
    json!({
        "events": rust.events,
        "started": rust.started,
        "settled": rust.settled.values().collect::<Vec<_>>(),
        "launches": launches(setup),
    })
}

fn normalize(value: &mut Value, ids: &Regex) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| !RATES_PAST_A_100_MS_WINDOW.contains(&key.as_str()));
            for (key, value) in map.iter_mut() {
                if TIMINGS.contains(&key.as_str()) && value.is_number() {
                    *value = json!("<n>");
                } else {
                    normalize(value, ids);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|item| normalize(item, ids)),
        Value::String(text) => *text = ids.replace_all(text, "<uuid>").into_owned(),
        _ => {}
    }
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap()
}

/// Runs `steps` on both sides and asserts identical records; returns Node's.
fn differential(setup: Setup, steps: Value) -> Map<String, Value> {
    differential_in(&setup, steps)
}

fn differential_in(setup: &Setup, steps: Value) -> Map<String, Value> {
    let ids = Regex::new(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap();
    let mut node = run_node(setup, &steps);
    let mut rust = run_rust(setup, &steps);
    normalize(&mut node, &ids);
    normalize(&mut rust, &ids);
    for key in ["events", "started", "settled", "launches"] {
        assert_eq!(pretty(&rust[key]), pretty(&node[key]), "{key} differ");
    }
    node.as_object().unwrap().clone()
}

fn types(record: &Map<String, Value>) -> Vec<String> {
    record["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|event| event["type"].as_str().unwrap().to_owned())
        .collect()
}

fn start(prompt: &str, model: &str, mode: &str) -> Value {
    json!({ "start": { "prompt": prompt, "model": model, "permissionMode": mode } })
}

fn wait(kind: &str, count: usize) -> Value {
    json!({ "waitFor": { "type": kind, "count": count } })
}

#[test]
fn plain_reply() {
    let record = differential(
        setup("plain", &[]),
        json!([start("hi", HOSTED, "ask"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    assert_eq!(types(&record).last().unwrap(), "turn-completed");
    assert!(!pretty(&record["launches"]).contains("--no-skills"));
    assert!(!pretty(&record["launches"]).contains("ANTHROPIC_OAUTH_TOKEN"));
}

#[test]
fn streaming_with_thinking() {
    let record = differential(
        setup("chat", &[]),
        json!([{ "start": { "prompt": "hi", "model": LOCAL, "permissionMode": "ask", "effort": "low" } }, wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    assert!(types(&record).contains(&"step-started".to_owned()));
    assert!(pretty(&record["launches"]).contains("--no-skills"));
}

#[test]
fn streaming_with_tool_steps() {
    let record = differential(
        setup("steps", &[]),
        json!([start("look", HOSTED, "ask"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    assert!(
        types(&record)
            .iter()
            .filter(|kind| *kind == "step-completed")
            .count()
            >= 4
    );
}

fn permission(decision: &str) -> Map<String, Value> {
    differential(
        setup("tool", &[]),
        json!([
            start("run ls", HOSTED, "ask"),
            wait("permission-request", 1),
            { "permission": decision },
            wait("turn-completed", 1),
            { "waitStarted": 1 },
        ]),
    )
}

#[test]
fn permission_allow() {
    assert_eq!(permission("allow")["settled"], json!([true]));
}

#[test]
fn permission_deny() {
    assert!(pretty(&Value::Object(permission("deny"))).contains("answer:deny:"));
}

#[test]
fn permission_allow_for_chat() {
    let record = differential(
        setup("tool", &[]),
        json!([
            start("run ls", HOSTED, "ask"),
            wait("permission-request", 1),
            { "permission": "allow-for-chat" },
            wait("turn-completed", 1),
            start("again", HOSTED, "ask"),
            wait("turn-completed", 2),
            { "waitStarted": 2 },
            { "permission": "allow" },
        ]),
    );
    assert_eq!(record["settled"], json!([true, false]));
    assert_eq!(
        types(&record)
            .iter()
            .filter(|kind| *kind == "permission-request")
            .count(),
        1
    );
}

#[test]
fn permission_modes() {
    differential(
        setup("tool", &[]),
        json!([start("run ls", HOSTED, "auto"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    differential(
        setup(
            "tool",
            &[(
                "FAKE_TOOL",
                r#"{"toolName":"bash","input":{"command":"git push origin main"}}"#,
            )],
        ),
        json!([
            start("push", HOSTED, "auto"),
            wait("permission-request", 1),
            { "permission": "allow-for-chat" },
            wait("turn-completed", 1),
            { "waitStarted": 1 },
        ]),
    );
    differential(
        setup(
            "tool",
            &[(
                "FAKE_TOOL",
                r#"{"toolName":"write","input":{"path":"a.txt","content":"x"}}"#,
            )],
        ),
        json!([start("write", HOSTED, "auto"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    differential(
        setup(
            "tool",
            &[(
                "FAKE_TOOL",
                r#"{"toolName":"write","input":{"path":"/etc/a.txt","content":"x"}}"#,
            )],
        ),
        json!([start("write", HOSTED, "full"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
}

#[test]
fn question_is_never_waiting() {
    let record = differential(
        setup("chat", &[]),
        json!([start("hi", LOCAL, "ask"), wait("turn-started", 1), { "question": true }, wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    assert_eq!(record["settled"], json!([false]));
}

#[test]
fn interrupt_mid_turn() {
    let record = differential(
        setup("hang", &[]),
        json!([start("wait", HOSTED, "ask"), wait("turn-started", 1), {"waitStarted": 1}, { "interrupt": true }, wait("turn-cancelled", 1)]),
    );
    assert_eq!(types(&record).last().unwrap(), "turn-cancelled");
}

#[test]
fn steer_mid_turn() {
    let record = differential(
        setup("hang", &[]),
        json!([
            start("wait", HOSTED, "ask"),
            wait("turn-started", 1),
            { "waitStarted": 1 },
            start("also this", HOSTED, "ask"),
            { "waitStarted": 2 },
            wait("text-delta", 1),
            { "interrupt": true },
            wait("turn-cancelled", 1),
        ]),
    );
    assert_eq!(record["started"][1]["steered"], json!(true));
}

#[test]
fn provider_crash() {
    let record = differential(
        setup("crash", &[]),
        json!([start("hi", HOSTED, "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
    assert!(pretty(&record["events"]).contains("Pi exited with code 3"));
}

#[test]
fn resume_on_later_turns() {
    let record = differential(
        setup("chat", &[]),
        json!([
            start("one", LOCAL, "ask"),
            wait("turn-completed", 1),
            { "waitStarted": 1 },
            start("two", LOCAL, "ask"),
            wait("turn-completed", 2),
            { "waitStarted": 2 },
            { "close": true },
            { "start": { "prompt": "three", "model": LOCAL, "permissionMode": "ask", "resumeId": "pi-session-1" } },
            wait("turn-completed", 3),
            { "waitStarted": 3 },
        ]),
    );
    assert_eq!(record["launches"].as_array().unwrap().len(), 2);
    assert!(pretty(&record["launches"][1]["args"]).contains("pi-session-1"));
}

#[test]
fn resume_failure_resets() {
    let record = differential(
        setup("chat", &[("FAKE_MISSING_SESSION", "1")]),
        json!([
            { "start": { "prompt": "hi", "model": LOCAL, "permissionMode": "ask", "resumeId": "gone" } },
            wait("turn-failed", 1),
            { "waitStarted": 1 },
        ]),
    );
    assert!(types(&record).contains(&"session-reset".to_owned()));
}

#[test]
fn usage_and_cost() {
    let record = differential(
        setup("chat", &[("FAKE_COST", "0.25")]),
        json!([start("hi", LOCAL, "ask"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    assert!(pretty(&record["events"]).contains("\"cost\": 0.25"));
}

#[test]
fn provider_errors() {
    differential(
        setup("retry", &[]),
        json!([start("hi", HOSTED, "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
    differential(
        setup("error", &[]),
        json!([start("hi", LOCAL, "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
}

#[test]
fn compaction() {
    differential(
        setup("chat", &[]),
        json!([start("/compact", LOCAL, "ask"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
}

#[test]
fn start_failures() {
    let mut down = setup("chat", &[]);
    down.ollama = false;
    differential(
        down,
        json!([start("hi", LOCAL, "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
    differential(
        setup("chat", &[]),
        json!([start("hi", "pi:openai-codex/gpt-5", "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
    let mut missing = setup("chat", &[]);
    missing.installed = false;
    differential(
        missing,
        json!([start("hi", LOCAL, "ask"), wait("turn-failed", 1), {"waitStarted": 1}]),
    );
}

#[test]
fn launch_writes_the_extension_into_the_profile() {
    let setup = setup("plain", &[]);
    differential_in(
        &setup,
        json!([start("hi", HOSTED, "ask"), wait("turn-completed", 1), {"waitStarted": 1}]),
    );
    let extension =
        std::fs::read_to_string(Path::new(&setup.profile).join("milagre-extension.mjs")).unwrap();
    assert_eq!(extension, pi::profile::extension_source());
}

#[test]
fn idle_close_then_a_new_session() {
    let mut idle = setup("chat", &[]);
    idle.idle_ms = Some(300);
    let record = differential(
        idle,
        json!([
            start("one", LOCAL, "ask"),
            wait("turn-completed", 1),
            { "waitStarted": 1 },
            { "sleep": 900 },
            { "start": { "prompt": "two", "model": LOCAL, "permissionMode": "ask", "resumeId": "pi-session-1" } },
            wait("turn-completed", 2),
            { "waitStarted": 2 },
        ]),
    );
    assert_eq!(record["launches"].as_array().unwrap().len(), 2);
}

#[test]
fn a_turn_sent_while_the_idle_close_stops_pi_runs() {
    let mut idle = setup("chat", &[("FAKE_STUBBORN", "1")]);
    idle.idle_ms = Some(300);
    let record = differential(
        idle,
        json!([
            start("one", LOCAL, "ask"),
            wait("turn-completed", 1),
            { "waitStarted": 1 },
            { "sleep": 700 },
            { "start": { "prompt": "two", "model": LOCAL, "permissionMode": "ask", "resumeId": "pi-session-1" } },
            wait("turn-completed", 2),
            { "waitStarted": 2 },
        ]),
    );
    assert_eq!(record["started"][1]["turnId"], json!("<uuid>"));
    assert_eq!(record["launches"].as_array().unwrap().len(), 2);
}

#[test]
fn a_close_stops_the_model_list() {
    let mut slow = setup("chat", &[]);
    slow.list_delay_ms = Some(1500);
    let record = differential(
        slow,
        json!([
            start("hi", LOCAL, "ask"),
            { "sleep": 300 },
            { "close": true },
            wait("turn-cancelled", 1),
            { "waitStarted": 1 },
        ]),
    );
    assert_eq!(record["launches"], json!([]));
}

fn gone(pid: i32) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if unsafe { libc::kill(pid, 0) } != 0 {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

#[test]
fn a_forced_stop_kills_escaped_descendants() {
    let dir = tempfile::tempdir().unwrap();
    let escaped = dir.path().join("escaped.txt");
    let escape = escaped.display().to_string();
    let mut stuck = setup(
        "hang",
        &[("FAKE_ESCAPE", escape.as_str()), ("FAKE_DEAF", "abort")],
    );
    stuck.grace_ms = Some(400);
    let record = differential(
        stuck,
        json!([
            start("wait", HOSTED, "ask"),
            wait("turn-started", 1),
            { "waitStarted": 1 },
            { "interrupt": true },
            wait("turn-cancelled", 1),
        ]),
    );
    assert_eq!(types(&record).last().unwrap(), "turn-cancelled");
    let pids: Vec<i32> = std::fs::read_to_string(&escaped)
        .unwrap()
        .lines()
        .map(|line| line.parse().unwrap())
        .collect();
    assert_eq!(pids.len(), 2, "one escaped child per side");
    for pid in pids {
        assert!(gone(pid), "escaped child {pid} outlived the forced stop");
    }
}

#[test]
fn babysit_and_escalation_guards() {
    let push = r#"{"toolName":"bash","input":{"command":"git push origin main"}}"#;
    let record = differential(
        setup("tool", &[("FAKE_TOOL", push)]),
        json!([
            { "start": { "prompt": "push", "model": HOSTED, "permissionMode": "full", "guard": { "level": 1, "resolveThreads": false } } },
            wait("turn-completed", 1),
            { "waitStarted": 1 },
        ]),
    );
    assert!(pretty(&record["events"]).contains("Babysit level Report only"));
    let record = differential(
        setup("tool", &[]),
        json!([
            { "start": { "prompt": "ls", "model": HOSTED, "permissionMode": "full", "guard": { "level": "escalation", "requests": [] } } },
            wait("turn-completed", 1),
            { "waitStarted": 1 },
        ]),
    );
    assert!(pretty(&record["events"]).contains("only tells the human"));
}
