//! The OpenCode adapter against Node's `OpenCodeSession`: each scenario runs through `tests/opencode/node-driver.cjs`
//! and then through the Rust adapter, both against `tests/fixtures/opencode/fake-opencode.cjs`, and the events,
//! start results, answer outcomes and the fake's request log must match once ids and timings are normalised.
use milagre_agent_providers::{
    adapter::{runtime, Adapter},
    opencode::{self, Config, OpenCodeDriver, Policy},
};
use milagre_owner_store::{
    chat_host::{AnswerId, AnswerOutcome, Provider, ProviderEvent, TurnId},
    jsjson::RawJson,
};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    time::{Duration, Instant},
};

const CHAT: &str = "chat-1";
const WAIT: Duration = Duration::from_secs(20);

fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    crate_dir().join("../..").canonicalize().unwrap()
}

fn fake() -> PathBuf {
    crate_dir().join("tests/fixtures/opencode/fake-opencode.cjs")
}

fn node_dir() -> String {
    let output = Command::new("sh")
        .args(["-c", "command -v node"])
        .output()
        .expect("sh runs");
    let path = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    assert!(
        !path.is_empty(),
        "node must be installed for the OpenCode differential test"
    );
    Path::new(&path)
        .parent()
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

struct Setup {
    _dir: tempfile::TempDir,
    cwd: String,
    log: PathBuf,
    env: Vec<(String, String)>,
    program: Option<PathBuf>,
    idle_ms: Option<u64>,
}

fn setup(program: bool) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let cwd = root.join("work");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::write(cwd.join("notes.txt"), "line one\nline two\n").unwrap();
    std::fs::create_dir_all(root.join("home")).unwrap();
    let log = root.join("calls.jsonl");
    let env = vec![
        (
            "HOME".to_owned(),
            root.join("home").to_string_lossy().into_owned(),
        ),
        ("PATH".to_owned(), format!("{}:/usr/bin:/bin", node_dir())),
        ("USER".to_owned(), "tester".to_owned()),
        (
            "FAKE_OPENCODE_LOG".to_owned(),
            log.to_string_lossy().into_owned(),
        ),
        ("MILAGRE_BROWSER_OWNER".to_owned(), "owner-token".to_owned()),
    ];
    Setup {
        _dir: dir,
        cwd: cwd.to_string_lossy().into_owned(),
        log,
        env,
        program: program.then(fake),
        idle_ms: None,
    }
}

/// What one side did.
#[derive(Debug, Default)]
struct Outcome {
    events: Vec<Value>,
    started: Vec<Value>,
    answers: Vec<Value>,
    calls: Vec<Value>,
}

fn take_calls(log: &Path) -> Vec<Value> {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    let _ = std::fs::remove_file(log);
    text.lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn run_node(setup: &Setup, steps: &Value) -> (Outcome, String) {
    let env: Map<String, Value> = setup
        .env
        .iter()
        .map(|(key, value)| (key.clone(), json!(value)))
        .collect();
    let scenario = json!({
        "command": setup.program.as_ref().map(|program| program.to_string_lossy().into_owned()),
        "cwd": setup.cwd,
        "chatId": CHAT,
        "env": env,
        "steps": steps,
        "idleMs": setup.idle_ms,
    });
    let file = setup.log.with_file_name("scenario.json");
    std::fs::write(&file, scenario.to_string()).unwrap();
    let output = Command::new("node")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg(crate_dir().join("tests/opencode/node-driver.cjs"))
        .arg(&file)
        .output()
        .expect("node must be installed for the OpenCode differential test");
    assert!(
        output.status.success(),
        "the Node driver failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let result: Value = serde_json::from_slice(&output.stdout).unwrap();
    let started = result["started"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| match entry.get("error") {
            Some(error) => json!({ "turn": entry["turn"], "error": error }),
            None => json!({ "turn": entry["turn"], "result": entry["result"] }),
        })
        .collect();
    let outcome = Outcome {
        events: result["events"].as_array().unwrap().clone(),
        started,
        answers: result["answers"].as_array().unwrap().clone(),
        calls: take_calls(&setup.log),
    };
    let instructions = result["instructions"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    (outcome, instructions)
}

struct Rust {
    adapter: Adapter<OpenCodeDriver>,
    seen: Vec<ProviderEvent>,
}

impl Rust {
    fn pump(&mut self) {
        self.seen.extend(self.adapter.take_events());
    }

    fn agent_events(&self) -> Vec<Value> {
        self.seen
            .iter()
            .filter_map(|event| match event {
                ProviderEvent::Agent { event, .. } => Some(event.0.clone()),
                _ => None,
            })
            .collect()
    }

    fn until(&mut self, what: &str, check: impl Fn(&Rust) -> bool) {
        let deadline = Instant::now() + WAIT;
        loop {
            self.pump();
            if check(self) {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {what}; events: {:#?}",
                self.agent_events()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn nth_request(&self, kind: &str, nth: usize) -> Option<String> {
        self.agent_events()
            .into_iter()
            .filter(|event| event["type"] == kind)
            .nth(nth - 1)
            .and_then(|event| event["requestId"].as_str().map(str::to_owned))
    }
}

fn babysit() -> Policy {
    Policy {
        babysit: Some(Arc::new(|command: &str, _guard: &Value| {
            (command.starts_with("git push") || command.starts_with("gh "))
                .then(|| "It writes to a remote.".to_owned())
        })),
        risk: None,
    }
}

fn run_rust(setup: &Setup, steps: &Value, instructions: String) -> Outcome {
    let server_cwd = std::env::temp_dir().canonicalize().unwrap();
    let mut config = Config::new(
        setup.program.clone(),
        setup.env.clone(),
        instructions,
        server_cwd,
    );
    config.skills_directory = Some(
        repo_root()
            .join("packages/core/src/bundled-skills")
            .to_string_lossy()
            .into_owned(),
    );
    config.policy = babysit();
    if let Some(idle) = setup.idle_ms {
        config.idle = Duration::from_millis(idle);
    }
    let mut rust = Rust {
        adapter: opencode::adapter(config, None, None),
        seen: Vec::new(),
    };
    let mut last = TurnId(1);
    for step in steps.as_array().unwrap() {
        let turn = TurnId(step["turn"].as_u64().unwrap_or(last.0));
        match step["do"].as_str().unwrap() {
            "start" => {
                let mut request = json!({ "chatId": CHAT, "cwd": setup.cwd, "provider": "opencode" });
                for (key, value) in step["request"].as_object().unwrap() {
                    request[key] = value.clone();
                }
                last = turn;
                rust.adapter.start_turn(turn, &RawJson(request)).unwrap();
            }
            "wait" => {
                let kind = step["type"].as_str().unwrap().to_owned();
                let count = step["count"].as_u64().unwrap_or(1) as usize;
                rust.until(&format!("{count} × {kind}"), |rust| {
                    rust.agent_events().iter().filter(|event| event["type"] == kind.as_str()).count() >= count
                });
            }
            "settled" => rust.until("the turn to settle", |rust| {
                rust.seen.iter().any(|event| {
                    matches!(event, ProviderEvent::Started { turn: done, .. } | ProviderEvent::StartFailed { turn: done, .. } if *done == turn)
                })
            }),
            "permission" | "question" => {
                let kind = if step["do"] == "permission" { "permission-request" } else { "question-request" };
                let nth = step["nth"].as_u64().unwrap_or(1) as usize;
                rust.until(kind, |rust| rust.nth_request(kind, nth).is_some());
                let request_id = rust.nth_request(kind, nth).unwrap();
                let answer = AnswerId(step["answer"].as_u64().unwrap());
                if kind == "permission-request" {
                    rust.adapter
                        .respond_permission(CHAT, turn, answer, &request_id, step["decision"].as_str().unwrap())
                        .unwrap();
                } else {
                    rust.adapter
                        .answer_question(CHAT, turn, answer, &request_id, &RawJson(step["answers"].clone()))
                        .unwrap();
                }
            }
            "interrupt" => rust.adapter.interrupt(CHAT, turn).unwrap(),
            "close" => {
                rust.adapter.close_chat(CHAT, last).unwrap();
                assert!(rust.adapter.monitor().wait_stopped(WAIT), "the session didn't stop");
            }
            "sleep" => std::thread::sleep(Duration::from_millis(step["ms"].as_u64().unwrap())),
            "released" => {
                let deadline = Instant::now() + WAIT;
                while rust.adapter.holds_session(CHAT) {
                    assert!(Instant::now() < deadline, "the session never closed itself");
                    std::thread::sleep(Duration::from_millis(5));
                }
                assert!(rust.adapter.monitor().wait_stopped(WAIT), "the idle session didn't stop");
            }
            other => panic!("unknown step {other}"),
        }
    }
    rust.pump();
    runtime().block_on(rust.adapter.driver().stop_servers());
    let mut outcome = Outcome {
        events: rust.agent_events(),
        calls: take_calls(&setup.log),
        ..Outcome::default()
    };
    for event in &rust.seen {
        match event {
            ProviderEvent::Started { turn, result, .. } => {
                outcome
                    .started
                    .push(json!({ "turn": turn.0, "result": result.0 }));
            }
            ProviderEvent::StartFailed { turn, error, .. } => {
                outcome
                    .started
                    .push(json!({ "turn": turn.0, "error": error.message }));
            }
            ProviderEvent::AnswerSettled {
                answer,
                outcome: settled,
                ..
            } => {
                let accepted = match settled {
                    AnswerOutcome::Accepted => true,
                    AnswerOutcome::NotWaiting => false,
                    other => panic!("answer {answer:?} settled {other:?}"),
                };
                outcome
                    .answers
                    .push(json!({ "answer": answer.0, "accepted": accepted }));
            }
            ProviderEvent::Exited { error, .. } => panic!("the session exited: {}", error.message),
            _ => {}
        }
    }
    outcome
}

fn normalise(value: &Value, uuid: &Regex, thought: &Regex) -> Value {
    match value {
        Value::String(text) => {
            let text = uuid.replace_all(text, "<uuid>");
            Value::String(thought.replace_all(&text, "Thought for <n>").into_owned())
        }
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|item| normalise(item, uuid, thought))
                .collect(),
        ),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, item)| {
                    let item = if matches!(key.as_str(), "durationMs" | "endedAt" | "startedAt") {
                        json!(0)
                    } else {
                        normalise(item, uuid, thought)
                    };
                    (key.clone(), item)
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

fn normalised(outcome: &Outcome) -> (Vec<Value>, Vec<Value>, Vec<Value>, Vec<String>) {
    let uuid = Regex::new("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap();
    let thought = Regex::new(r"Thought for [^\x22]+").unwrap();
    let all = |items: &[Value]| -> Vec<Value> {
        items
            .iter()
            .map(|item| normalise(item, &uuid, &thought))
            .collect()
    };
    let mut started = all(&outcome.started);
    started.sort_by_key(|entry| entry["turn"].as_u64());
    let mut answers = all(&outcome.answers);
    answers.sort_by_key(|entry| entry["answer"].as_u64());
    let mut calls: Vec<String> = all(&outcome.calls).iter().map(Value::to_string).collect();
    calls.sort();
    (all(&outcome.events), started, answers, calls)
}

/// Runs `steps` through Node and Rust and asserts both did the same.
fn differential(steps: Value) -> Outcome {
    differential_with(true, steps)
}

fn differential_with(program: bool, steps: Value) -> Outcome {
    differential_setup(setup(program), steps)
}

fn differential_setup(setup: Setup, steps: Value) -> Outcome {
    let (node, instructions) = run_node(&setup, &steps);
    let rust = run_rust(&setup, &steps, instructions);
    let (node_events, node_started, node_answers, node_calls) = normalised(&node);
    let (rust_events, rust_started, rust_answers, rust_calls) = normalised(&rust);
    let pretty = |items: &[Value]| serde_json::to_string_pretty(items).unwrap();
    assert_eq!(pretty(&rust_events), pretty(&node_events), "events differ");
    assert_eq!(rust_started, node_started, "start results differ");
    assert_eq!(rust_answers, node_answers, "answer outcomes differ");
    assert_eq!(
        rust_calls.join("\n"),
        node_calls.join("\n"),
        "requests to OpenCode differ"
    );
    node
}

fn types(outcome: &Outcome) -> Vec<String> {
    outcome
        .events
        .iter()
        .map(|event| event["type"].as_str().unwrap_or_default().to_owned())
        .collect()
}

#[test]
fn plain_reply() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "plain hello", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
    assert_eq!(
        types(&node),
        [
            "session-started",
            "turn-started",
            "text-delta",
            "text-delta",
            "context-usage",
            "turn-completed"
        ]
    );
    assert!(node
        .calls
        .iter()
        .any(|call| call["method"] == "START" && call["owner"].is_null()));
}

#[test]
fn streaming_thinking_and_tools() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "tools", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
    assert!(types(&node).iter().any(|kind| kind == "step-output"));
}

fn permission_steps(first: &str, second: Option<&str>) -> Value {
    let mut steps = vec![
        json!({ "do": "start", "turn": 1, "request": { "prompt": "permission", "permissionMode": "ask" } }),
        json!({ "do": "permission", "turn": 1, "answer": 1, "nth": 1, "decision": first }),
    ];
    if let Some(second) = second {
        steps.push(
            json!({ "do": "permission", "turn": 1, "answer": 2, "nth": 2, "decision": second }),
        );
    }
    steps.push(json!({ "do": "wait", "type": "turn-completed" }));
    steps
        .push(json!({ "do": "permission", "turn": 1, "answer": 3, "nth": 1, "decision": "allow" }));
    steps.push(json!({ "do": "close" }));
    Value::Array(steps)
}

#[test]
fn permission_allowed() {
    let node = differential(permission_steps("allow", Some("allow")));
    assert_eq!(node.answers[0]["accepted"], true);
    assert_eq!(node.answers[2]["accepted"], false);
}

#[test]
fn permission_denied() {
    differential(permission_steps("deny", Some("deny")));
}

#[test]
fn permission_allowed_for_chat() {
    let node = differential(permission_steps("allow-for-chat", None));
    let asked = types(&node)
        .iter()
        .filter(|kind| *kind == "permission-request")
        .count();
    assert_eq!(asked, 1, "the second command runs without asking");
}

#[test]
fn question_answered() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "question", "permissionMode": "ask" } },
        { "do": "question", "turn": 1, "answer": 1, "answers": { "color": ["Red"], "extras": ["Sprinkles", " Glitter "] } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
}

#[test]
fn question_dismissed() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "question", "permissionMode": "ask" } },
        { "do": "question", "turn": 1, "answer": 1, "answers": {} },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
}

#[test]
fn interrupt_mid_turn() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "interrupt", "permissionMode": "ask" } },
        { "do": "wait", "type": "permission-request" },
        { "do": "interrupt", "turn": 1 },
        { "do": "wait", "type": "turn-cancelled" },
        { "do": "permission", "turn": 1, "answer": 1, "nth": 1, "decision": "allow" },
        { "do": "close" },
    ]));
    assert_eq!(node.answers[0]["accepted"], false);
}

#[test]
fn provider_crash() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "crash", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-failed" },
        { "do": "close" },
    ]));
    let failed = node
        .events
        .iter()
        .find(|event| event["type"] == "turn-failed")
        .unwrap();
    assert!(failed["message"]
        .as_str()
        .unwrap()
        .contains("out of memory"));
}

#[test]
fn second_turn_on_the_same_session() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "plain first", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "settled", "turn": 1 },
        { "do": "start", "turn": 2, "request": { "prompt": "plain second", "permissionMode": "ask", "model": "opencode:opencode/big-pickle" } },
        { "do": "wait", "type": "turn-completed", "count": 2 },
        { "do": "close" },
    ]));
}

#[test]
fn resumed_session_switches_model() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "plain again", "permissionMode": "ask", "resumeId": "ses_saved", "model": "opencode:opencode-go/glm-5.3", "effort": "high" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
}

#[test]
fn resume_failure_resets_the_session() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "plain", "permissionMode": "ask", "resumeId": "ses_gone" } },
        { "do": "wait", "type": "turn-failed" },
        { "do": "settled", "turn": 1 },
    ]));
    assert_eq!(types(&node), ["session-reset", "turn-failed"]);
}

#[test]
fn unknown_model_fails_the_turn() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "plain", "permissionMode": "ask", "model": "opencode:opencode-go/nope" } },
        { "do": "wait", "type": "turn-failed" },
        { "do": "settled", "turn": 1 },
        { "do": "close" },
    ]));
}

#[test]
fn usage_limit() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "limit", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-failed" },
        { "do": "close" },
    ]));
    let failed = node
        .events
        .iter()
        .find(|event| event["type"] == "turn-failed")
        .unwrap();
    assert!(failed.get("limit").is_some());
}

#[test]
fn login_and_provider_errors() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "login", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-failed" },
        { "do": "settled", "turn": 1 },
        { "do": "start", "turn": 2, "request": { "prompt": "failed", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-failed", "count": 2 },
        { "do": "close" },
    ]));
}

#[test]
fn steering_a_running_turn() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "steer", "permissionMode": "ask" } },
        { "do": "wait", "type": "text-delta" },
        { "do": "start", "turn": 2, "request": { "prompt": "check the tests too", "permissionMode": "ask" } },
        { "do": "settled", "turn": 2 },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
    assert!(node
        .started
        .iter()
        .any(|entry| entry["result"]["steered"] == true));
}

#[test]
fn compaction() {
    differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "/compact", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
}

#[test]
fn missing_cli() {
    differential_with(
        false,
        json!([
            { "do": "start", "turn": 1, "request": { "prompt": "plain", "permissionMode": "ask" } },
            { "do": "settled", "turn": 1 },
            { "do": "close" },
        ]),
    );
}

#[test]
fn background_subagent() {
    let node = differential(json!([
        { "do": "start", "turn": 1, "request": { "prompt": "subagent", "permissionMode": "ask" } },
        { "do": "wait", "type": "turn-completed" },
        { "do": "close" },
    ]));
    assert!(node.events.iter().any(
        |event| event["id"] == "call_task" && event["detail"] == "Found the notes in notes.txt"
    ));
}

fn idle_setup(ms: u64) -> Setup {
    let mut setup = setup(true);
    setup.idle_ms = Some(ms);
    setup
}

#[test]
fn an_idle_session_closes_and_the_next_turn_opens_a_new_one() {
    let node = differential_setup(
        idle_setup(300),
        json!([
            { "do": "start", "turn": 1, "request": { "prompt": "plain hello", "permissionMode": "ask" } },
            { "do": "wait", "type": "turn-completed" },
            { "do": "released" },
            { "do": "start", "turn": 2, "request": { "prompt": "plain again", "permissionMode": "ask" } },
            { "do": "wait", "type": "turn-completed", "count": 2 },
            { "do": "close" },
        ]),
    );
    assert_eq!(
        types(&node)
            .iter()
            .filter(|kind| *kind == "session-started")
            .count(),
        2
    );
}

#[test]
fn a_new_turn_restarts_the_idle_time() {
    let node = differential_setup(
        idle_setup(600),
        json!([
            { "do": "start", "turn": 1, "request": { "prompt": "plain hello", "permissionMode": "ask" } },
            { "do": "wait", "type": "turn-completed" },
            { "do": "sleep", "ms": 350 },
            { "do": "start", "turn": 2, "request": { "prompt": "plain again", "permissionMode": "ask" } },
            { "do": "wait", "type": "turn-completed", "count": 2 },
            { "do": "sleep", "ms": 350 },
            { "do": "close" },
        ]),
    );
    assert_eq!(
        types(&node)
            .iter()
            .filter(|kind| *kind == "session-started")
            .count(),
        1
    );
}
