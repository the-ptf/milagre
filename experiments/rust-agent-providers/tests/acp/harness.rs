//! The Node/Rust differential for the ACP agents: one scenario runs through the real Node AcpSession
//! (`node-driver.cjs`) and through this crate's adapter, against the same fake agent, and both records must match
//! once ids, clocks and temporary paths are normalised.
use milagre_agent_providers::acp::{self, AcpConfig, CommandRisk, Platform, Vendor, WritesRemote};
use milagre_owner_store::{
    chat_host::{AnswerId, AnswerOutcome, Provider, ProviderEvent, TurnId},
    jsjson::RawJson,
};
use regex::Regex;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    time::{Duration, Instant},
};

const CHAT: &str = "chat-1";
const INSTRUCTIONS: &str = "Follow the Milagre house rules.";

/// One scenario: the agent, the fake's script, the session's launch and the steps both sides play.
pub struct Scenario {
    pub vendor: Vendor,
    pub fake: &'static str,
    pub steps: Vec<Value>,
    pub resume_id: Option<&'static str>,
    pub missing_cli: bool,
    pub grace_ms: u64,
    pub idle_ms: Option<u64>,
}

impl Scenario {
    pub fn new(vendor: Vendor, fake: &'static str, steps: Vec<Value>) -> Self {
        Scenario {
            vendor,
            fake,
            steps,
            resume_id: None,
            missing_cli: false,
            grace_ms: 3000,
            idle_ms: None,
        }
    }
}

fn node() -> String {
    let output = Command::new("node")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .args(["-p", "process.execPath"])
        .output()
        .expect("the differential needs node on PATH");
    assert!(output.status.success(), "node -p process.execPath failed");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

fn tests_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests")
}

struct Launch {
    node: String,
    cwd: String,
    env: Vec<(String, String)>,
    temp_root: PathBuf,
    _scratch: tempfile::TempDir,
}

fn launch(vendor: Vendor, fake: &str) -> Launch {
    let scratch = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(scratch.path()).unwrap();
    let cwd = base.join("work");
    let home = base.join("home");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    let env = vec![
        ("PATH".to_owned(), std::env::var("PATH").unwrap_or_default()),
        ("HOME".to_owned(), home.to_string_lossy().into_owned()),
        ("FAKE_VENDOR".to_owned(), vendor.provider().to_owned()),
        ("FAKE_SCENARIO".to_owned(), fake.to_owned()),
    ];
    Launch {
        node: node(),
        cwd: cwd.to_string_lossy().into_owned(),
        env,
        temp_root: base.join("tmp"),
        _scratch: scratch,
    }
}

fn fake_agent() -> String {
    tests_dir()
        .join("fixtures/acp/fake-agent.cjs")
        .to_string_lossy()
        .into_owned()
}

fn run_node(scenario: &Scenario, launch: &Launch) -> Vec<Value> {
    let env: serde_json::Map<String, Value> = launch
        .env
        .iter()
        .map(|(key, value)| (key.clone(), json!(value)))
        .collect();
    let script = json!({
        "provider": scenario.vendor.provider(),
        "instructions": INSTRUCTIONS,
        "cwd": launch.cwd,
        "resumeId": scenario.resume_id,
        "command": if scenario.missing_cli { Value::Null } else { json!(launch.node) },
        "args": [fake_agent()],
        "env": env,
        "tempRoot": launch.temp_root.join("node"),
        "graceMs": scenario.grace_ms,
        "idleMs": scenario.idle_ms,
        "steps": scenario.steps,
    });
    let file = launch.temp_root.with_file_name("scenario.json");
    std::fs::write(&file, script.to_string()).unwrap();
    let output = Command::new(&launch.node)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg(tests_dir().join("acp/node-driver.cjs"))
        .arg(&file)
        .output()
        .expect("the Node driver runs");
    assert!(
        output.status.success(),
        "the Node driver failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("the Node driver prints JSON")
}

fn record(event: ProviderEvent) -> Option<Value> {
    match event {
        ProviderEvent::Agent { event, .. } => Some(json!({ "event": event.0 })),
        ProviderEvent::Started { result, .. } => Some(json!({ "started": result.0 })),
        ProviderEvent::StartFailed { error, .. } => Some(json!({ "startFailed": error.message })),
        ProviderEvent::AnswerSettled { outcome, .. } => {
            Some(json!({ "answered": outcome == AnswerOutcome::Accepted }))
        }
        _ => None,
    }
}

struct Rust<P: Provider> {
    adapter: P,
    records: Vec<Value>,
}

impl<P: Provider> Rust<P> {
    fn pump(&mut self) {
        let events = self.adapter.take_events();
        self.records.extend(events.into_iter().filter_map(record));
    }

    fn count(&self, kind: &str) -> usize {
        self.records
            .iter()
            .filter(|record| match kind {
                "started" => record.get("started").is_some(),
                kind => record["event"]["type"] == kind,
            })
            .count()
    }

    fn until(&mut self, what: &str, mut done: impl FnMut(&Self) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            self.pump();
            if done(self) {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {what}: {:#?}",
                self.records
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn latest(&self, kind: &str) -> String {
        self.records
            .iter()
            .rev()
            .find(|record| record["event"]["type"] == kind)
            .and_then(|record| record["event"]["requestId"].as_str())
            .unwrap_or_else(|| panic!("no {kind} to answer"))
            .to_owned()
    }
}

/// The stand-in for permissions.cjs `writesRemote` on the scenarios' commands.
fn writes_remote() -> WritesRemote {
    Arc::new(|command: &str| command.contains("git push"))
}

/// The stand-in for command-risk.cjs on the scenarios' commands.
fn command_risk() -> CommandRisk {
    Arc::new(|command: &str, _cwd: &str, _roots: &[String]| {
        command
            .contains("git push")
            .then(|| "writes to GitHub".to_owned())
    })
}

fn run_rust(scenario: &Scenario, launch: &Launch) -> Vec<Value> {
    let command = (!scenario.missing_cli).then(|| launch.node.clone());
    let mut config = AcpConfig::new(command, launch.env.clone(), INSTRUCTIONS.to_owned());
    config.args = Some(vec![fake_agent()]);
    config.temp_root = Some(launch.temp_root.join("rust"));
    config.interrupt_grace = Duration::from_millis(scenario.grace_ms);
    if let Some(idle) = scenario.idle_ms {
        config.idle = Duration::from_millis(idle);
    }
    config.writes_remote = Some(writes_remote());
    config.command_risk = Some(command_risk());
    config.platform = Platform::current();
    let mut rust = Rust {
        adapter: acp::adapter(scenario.vendor, config, None, None),
        records: Vec::new(),
    };
    let monitor = rust.adapter.monitor();
    let mut turn = 0;
    let mut answer = 0;
    for step in &scenario.steps {
        if let Some(start) = step.get("start") {
            turn += 1;
            let mut request = start.clone();
            request["chatId"] = json!(CHAT);
            request["cwd"] = json!(launch.cwd);
            if let Some(resume) = scenario.resume_id {
                request["resumeId"] = json!(resume);
            }
            rust.adapter
                .start_turn(TurnId(turn), &RawJson(request))
                .unwrap();
        } else if let Some(wait) = step.get("waitFor") {
            let kind = wait["type"].as_str().unwrap().to_owned();
            let count = wait["count"].as_u64().unwrap_or(1) as usize;
            rust.until(&kind, |rust| rust.count(&kind) >= count);
        } else if let Some(decision) = step.get("permission").and_then(Value::as_str) {
            answer += 1;
            let request = rust.latest("permission-request");
            let settled = rust.count_answers() + 1;
            rust.adapter
                .respond_permission(CHAT, TurnId(turn), AnswerId(answer), &request, decision)
                .unwrap();
            rust.until("the answer", |rust| rust.count_answers() >= settled);
        } else if let Some(answers) = step.get("answer") {
            answer += 1;
            let request = rust.latest("question-request");
            let settled = rust.count_answers() + 1;
            rust.adapter
                .answer_question(
                    CHAT,
                    TurnId(turn),
                    AnswerId(answer),
                    &request,
                    &RawJson(answers.clone()),
                )
                .unwrap();
            rust.until("the answer", |rust| rust.count_answers() >= settled);
        } else if step.get("interrupt").is_some() {
            let _ = rust.adapter.interrupt(CHAT, TurnId(turn));
        } else if let Some(ms) = step.get("sleep").and_then(Value::as_u64) {
            std::thread::sleep(Duration::from_millis(ms));
        } else if step.get("released").is_some() {
            let deadline = Instant::now() + Duration::from_secs(20);
            while rust.adapter.holds_session(CHAT) {
                assert!(Instant::now() < deadline, "the session never closed itself");
                std::thread::sleep(Duration::from_millis(5));
            }
            assert!(
                monitor.wait_stopped(Duration::from_secs(20)),
                "the idle session stops"
            );
        }
    }
    rust.adapter.close_chat(CHAT, TurnId(turn)).unwrap();
    assert!(
        monitor.wait_stopped(Duration::from_secs(20)),
        "the session stops"
    );
    rust.pump();
    rust.records
}

impl<P: Provider> Rust<P> {
    fn count_answers(&self) -> usize {
        self.records
            .iter()
            .filter(|record| record.get("answered").is_some())
            .count()
    }
}

fn normalise(value: &mut Value) {
    static UUID: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static RUN: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let uuid = UUID.get_or_init(|| {
        Regex::new(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap()
    });
    let run = RUN.get_or_init(|| Regex::new(r"run-[0-9]+-[A-Za-z0-9]{6}").unwrap());
    match value {
        Value::String(text) => {
            let replaced = uuid.replace_all(text, "<uuid>");
            *text = run.replace_all(&replaced, "run-<tmp>").into_owned();
        }
        Value::Array(items) => items.iter_mut().for_each(normalise),
        Value::Object(fields) => {
            for (key, field) in fields.iter_mut() {
                if ["startedAt", "endedAt", "durationMs", "at", "timestamp"].contains(&key.as_str())
                    && field.is_number()
                {
                    *field = json!("<time>");
                } else {
                    normalise(field);
                }
            }
            fields.sort_keys();
        }
        _ => {}
    }
}

/// Runs `scenario` on both sides and asserts identical records; returns them for scenario-specific checks.
pub fn differential(scenario: Scenario) -> Vec<Value> {
    let node_launch = launch(scenario.vendor, scenario.fake);
    let mut node = run_node(&scenario, &node_launch);
    let rust_launch = Launch {
        cwd: node_launch.cwd.clone(),
        env: node_launch.env.clone(),
        node: node_launch.node.clone(),
        temp_root: node_launch.temp_root.clone(),
        _scratch: tempfile::tempdir().unwrap(),
    };
    let mut rust = run_rust(&scenario, &rust_launch);
    node.iter_mut().for_each(normalise);
    rust.iter_mut().for_each(normalise);
    if std::env::var_os("ACP_DIFF_SHOW").is_some() {
        eprintln!("{}", serde_json::to_string(&node).unwrap());
    }
    if rust != node {
        let at = rust
            .iter()
            .zip(&node)
            .position(|(left, right)| left != right)
            .unwrap_or(rust.len().min(node.len()));
        panic!(
            "Rust and Node differ at record {at}\nrust kinds: {:?}\nnode kinds: {:?}\nrust: {}\nnode: {}",
            kinds(&rust),
            kinds(&node),
            rust.get(at).map(Value::to_string).unwrap_or_default(),
            node.get(at).map(Value::to_string).unwrap_or_default(),
        );
    }
    node
}

/// The record types in order, for a readable check of what a scenario covered.
pub fn kinds(records: &[Value]) -> Vec<String> {
    records
        .iter()
        .map(
            |record| match record.as_object().and_then(|fields| fields.keys().next()) {
                Some(key) if key == "event" => record["event"]["type"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned(),
                Some(key) => key.clone(),
                None => String::new(),
            },
        )
        .collect()
}

/// What the `echo` fake reports it received on the last prompt: the prompt blocks, the session/new cwd and
/// mcpServers, and the model, mode and effort settings in force.
pub fn received(records: &[Value]) -> Value {
    let text = records
        .iter()
        .rev()
        .find(|record| record["event"]["type"] == "text-delta")
        .and_then(|record| record["event"]["text"].as_str())
        .expect("the echo fake replied");
    serde_json::from_str(text).expect("the echo fake replies JSON")
}

/// Whether a record of `kind` was seen.
pub fn has(kinds: &[String], kind: &str) -> bool {
    kinds.iter().any(|seen| seen == kind)
}

/// A start step in Ask mode.
pub fn start(prompt: &str) -> Value {
    json!({ "start": { "prompt": prompt, "permissionMode": "ask" } })
}

/// Waits until `count` records of `kind` (an event type or `started`) were seen.
pub fn wait(kind: &str, count: u64) -> Value {
    json!({ "waitFor": { "type": kind, "count": count } })
}
