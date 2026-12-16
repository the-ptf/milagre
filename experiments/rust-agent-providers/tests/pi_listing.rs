//! `listPiModels` against Node's `createPiModels` over the same fakes: a stand-in Ollama on a loopback port, a
//! stand-in Pi answering `get_available_models`, and a user Pi folder under a temporary `HOME`. Both sides list the
//! same models, hide the same providers and write the same profile files, and both refresh Pi's catalogs once and
//! ask again after it.
use milagre_agent_providers::pi::{listing::model_source, Cancel, ModelQuery};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::Command,
};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn node() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .map(|dir| dir.join("node"))
        .find(|file| file.is_file())
        .expect("node must be installed to run the Pi listing test")
}

fn reply(path: &str, body: &str) -> (u16, Value) {
    match path {
        "/api/tags" => (
            200,
            json!({ "models": [
                { "name": "llama3:8b", "modified_at": "2025-01-01T00:00:00Z" },
                { "name": "qwen3:8b", "modified_at": "2026-01-02T00:00:00Z", "details": { "parameter_size": "8B", "quantization_level": "Q4_K_M" } },
            ] }),
        ),
        "/api/ps" => (
            200,
            json!({ "models": [{ "name": "qwen3:8b", "context_length": 40960 }] }),
        ),
        "/api/show" if body.contains("qwen3") => (
            200,
            json!({ "capabilities": ["completion", "tools", "thinking"], "model_info": { "qwen3.context_length": 131072 }, "parameters": "num_ctx 8192" }),
        ),
        _ => (404, json!({ "error": "not found" })),
    }
}

/// A stand-in Ollama: one answer per connection, until the test ends.
fn fake_ollama() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut reader = BufReader::new(stream);
            let mut first = String::new();
            if reader.read_line(&mut first).is_err() {
                continue;
            }
            let mut length = 0;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        length = value.trim().parse().unwrap_or(0);
                    }
                }
            }
            let mut body = vec![0; length];
            let _ = reader.read_exact(&mut body);
            let path = first.split(' ').nth(1).unwrap_or("").to_owned();
            let (status, answer) = reply(&path, &String::from_utf8_lossy(&body));
            let answer = answer.to_string();
            let mut stream = reader.into_inner();
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
                answer.len()
            );
        }
    });
    port
}

/// A stand-in Pi that answers only `get_available_models`, logging each launch's arguments and whether it ran
/// offline. `update` waits for the `FAKE_PI_RELEASE` file (ten seconds at most) and logs its end.
fn fake_pi(dir: &Path) -> PathBuf {
    let reported = json!([
        { "provider": "openrouter", "id": "z-ai/glm-4.6", "name": "GLM 4.6", "contextWindow": 202752, "reasoning": true, "cost": { "input": 0.6, "output": 2.2 } },
        { "provider": "anthropic", "id": "claude-x", "name": "Claude X", "contextWindow": 200000, "reasoning": true, "cost": { "input": 3, "output": 15 } },
        { "provider": "openai-codex", "id": "gpt-5", "name": "GPT-5", "reasoning": true },
        { "provider": "ollama", "id": "qwen3:8b", "name": "qwen3:8b" },
    ]);
    let script = dir.join("fake-pi.cjs");
    fs::write(
        &script,
        format!(
            "const fs = require('node:fs');\n\
             const args = process.argv.slice(2);\n\
             fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({{ args, offline: process.env.PI_OFFLINE ?? null }}) + '\\n');\n\
             if (args[0] === 'update') {{\n\
               const started = Date.now();\n\
               const wait = () => {{\n\
                 if (!fs.existsSync(process.env.FAKE_PI_RELEASE ?? '') && Date.now() - started < 10000) return setTimeout(wait, 10);\n\
                 fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({{ updated: true }}) + '\\n');\n\
                 process.exit(0);\n\
               }};\n\
               wait();\n\
             }} else {{\n\
             if (process.env.FAKE_PI_PIDS) fs.appendFileSync(process.env.FAKE_PI_PIDS, process.pid + '\\n');\n\
             require('node:readline').createInterface({{ input: process.stdin }}).on('line', (line) => {{\n\
               const record = JSON.parse(line);\n\
               if (process.env.FAKE_PI_SILENT) return;\n\
               if (record.type === 'get_available_models') process.stdout.write(JSON.stringify({{ type: 'response', id: record.id, command: record.type, success: true, data: {{ models: {reported} }} }}) + '\\n');\n\
             }});\n\
             }}\n"
        ),
    )
    .unwrap();
    let program = dir.join("pi");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\nexec '{}' '{}' \"$@\"\n",
            node().display(),
            script.display()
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

struct Side {
    listed: Value,
    models_json: String,
    linked: Vec<String>,
    launches: usize,
}

fn user_dir(home: &Path, auth: &Value) {
    let user = home.join(".pi/agent");
    fs::create_dir_all(&user).unwrap();
    fs::write(user.join("auth.json"), auth.to_string()).unwrap();
    fs::write(
        user.join("models.json"),
        json!({ "providers": { "ollama": { "baseUrl": "theirs" }, "custom": { "baseUrl": "http://c", "models": [] } } })
            .to_string(),
    )
    .unwrap();
}

fn side(
    base: &Path,
    name: &str,
    port: u16,
    auth: &Value,
    run: impl Fn(&Path, &Path, &Path, &BTreeMap<String, String>) -> Value,
) -> Side {
    let dir = base.join(name);
    let home = dir.join("home");
    fs::create_dir_all(&home).unwrap();
    user_dir(&home, auth);
    let program = fake_pi(&dir);
    let profile = dir.join("profile");
    let log = dir.join("launches.log");
    let env = BTreeMap::from([
        ("HOME".to_owned(), home.display().to_string()),
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ("OLLAMA_HOST".to_owned(), format!("127.0.0.1:{port}")),
        ("FAKE_PI_LOG".to_owned(), log.display().to_string()),
        (
            "PI_CODING_AGENT_DIR".to_owned(),
            profile.display().to_string(),
        ),
        (
            "FAKE_PI_RELEASE".to_owned(),
            dir.join("release").display().to_string(),
        ),
    ]);
    let first = run(&program, &profile, &home, &env);
    let launches = asked(&log);
    fs::write(dir.join("release"), "").unwrap();
    wait_for(|| logged(&log).contains(&json!({ "updated": true })));
    let mut linked: Vec<String> = fs::read_dir(&profile)
        .unwrap()
        .flatten()
        .filter(|entry| entry.file_type().unwrap().is_symlink())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    linked.sort();
    Side {
        listed: first,
        models_json: fs::read_to_string(profile.join("models.json")).unwrap(),
        linked,
        launches,
    }
}

fn logged(log: &Path) -> Vec<Value> {
    fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

/// How many times a Pi was asked for its models.
fn asked(log: &Path) -> usize {
    logged(log)
        .iter()
        .filter(|entry| entry["args"][0] == "--mode")
        .count()
}

fn wait_for(done: impl Fn() -> bool) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    while !done() {
        assert!(std::time::Instant::now() < deadline, "the wait timed out");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

fn node_list(program: &Path, profile: &Path, home: &Path, env: &BTreeMap<String, String>) -> Value {
    let script = format!(
        "const {{ listPiModels: list }} = require({profile_cjs:?});\n\
         (async () => {{\n\
           const env = {env};\n\
           const one = await list({{ command: {program:?}, profile: {profile:?}, env }});\n\
           const two = await list({{ command: {program:?}, profile: {profile:?}, env }});\n\
           process.stdout.write(JSON.stringify([one, two], (_, value) => (value instanceof Set ? [...value] : value)));\n\
           process.exit(0);\n\
         }})().catch((error) => {{ console.error(error); process.exit(1); }});\n",
        profile_cjs = root()
            .join("../../packages/core/src/agents/pi-profile.cjs")
            .display()
            .to_string(),
        env = serde_json::to_string(env).unwrap(),
        program = program.display().to_string(),
        profile = profile.display().to_string(),
    );
    let output = Command::new(node())
        .arg("-e")
        .arg(script)
        .env("HOME", home)
        .env("FAKE_PI_LOG", &env["FAKE_PI_LOG"])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let both: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(both[0], both[1]);
    let one = &both[0];
    json!({ "local": one["local"], "models": one["models"], "hidden": one["hidden"] })
}

fn rust_list(
    program: &Path,
    profile: &Path,
    _home: &Path,
    env: &BTreeMap<String, String>,
) -> Value {
    let source = model_source();
    let query = ModelQuery {
        program: program.to_path_buf(),
        profile: profile.to_path_buf(),
        env: env.clone(),
    };
    let listed = source(&query, &Cancel::never()).unwrap();
    let again = source(&query, &Cancel::never()).unwrap();
    assert_eq!(
        (&listed.local, &listed.models, &listed.hidden),
        (&again.local, &again.models, &again.hidden),
        "a cached listing changed"
    );
    let mut hidden = listed.hidden;
    hidden.sort();
    json!({ "local": listed.local, "models": listed.models, "hidden": hidden })
}

fn sorted_hidden(mut value: Value) -> Value {
    if let Some(hidden) = value["hidden"].as_array_mut() {
        hidden.sort_by_key(|entry| entry.to_string());
    }
    value
}

#[test]
fn listing_matches_node_with_ollama_and_hosted_models() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let port = fake_ollama();
    for (index, auth) in [
        json!({}),
        json!({ "anthropic": { "type": "oauth" }, "openrouter": { "type": "api_key" } }),
    ]
    .iter()
    .enumerate()
    {
        let node = side(&base, &format!("node-{index}"), port, auth, node_list);
        let rust = side(&base, &format!("rust-{index}"), port, auth, rust_list);
        assert_eq!(
            sorted_hidden(rust.listed.clone()),
            sorted_hidden(node.listed.clone()),
            "{:#}",
            rust.listed
        );
        assert!(!rust.listed["models"].as_array().unwrap().is_empty());
        assert_eq!(
            rust.models_json,
            node.models_json
                .replace(&format!("node-{index}"), &format!("rust-{index}"))
        );
        assert_eq!(rust.linked, node.linked);
        assert_eq!(rust.launches, node.launches);
        assert_eq!(
            rust.launches, 1,
            "the hosted list is cached between listings"
        );
    }
}

#[test]
fn ollama_down_lists_hosted_models_only() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let closed = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let node = side(&base, "node", closed, &json!({}), node_list);
    let rust = side(&base, "rust", closed, &json!({}), rust_list);
    assert_eq!(rust.listed["local"], Value::Null);
    assert_eq!(sorted_hidden(rust.listed), sorted_hidden(node.listed));
    assert_eq!(rust.models_json, node.models_json);
}

#[test]
fn a_cancelled_listing_returns_and_stops_its_pi() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let home = base.join("home");
    fs::create_dir_all(&home).unwrap();
    user_dir(&home, &json!({}));
    let program = fake_pi(&base);
    let pids = base.join("pids.log");
    let closed = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let env = BTreeMap::from([
        ("HOME".to_owned(), home.display().to_string()),
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ("OLLAMA_HOST".to_owned(), format!("127.0.0.1:{closed}")),
        (
            "FAKE_PI_LOG".to_owned(),
            base.join("launches.log").display().to_string(),
        ),
        ("FAKE_PI_PIDS".to_owned(), pids.display().to_string()),
        ("FAKE_PI_SILENT".to_owned(), "1".to_owned()),
    ]);
    let query = ModelQuery {
        program,
        profile: base.join("profile"),
        env,
    };
    let (switch, cancel) = Cancel::new();
    let listing = std::thread::spawn(move || model_source()(&query, &cancel));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while fs::read_to_string(&pids).unwrap_or_default().is_empty() {
        assert!(std::time::Instant::now() < deadline, "Pi never started");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let asked = std::time::Instant::now();
    switch.send(true).unwrap();
    let listed = listing.join().unwrap();
    assert!(listed.is_err());
    assert!(asked.elapsed() < std::time::Duration::from_secs(5));
    let pid: i32 = fs::read_to_string(&pids).unwrap().trim().parse().unwrap();
    assert_ne!(
        unsafe { libc::kill(pid, 0) },
        0,
        "the asked Pi outlived the cancel"
    );
}

/// Lists once, lets the catalog refresh end, lists until Pi is asked again, then lists once more; the launch log.
fn refreshed_log(base: &Path, name: &str, port: u16, node_side: bool) -> Vec<Value> {
    let dir = base.join(name);
    let home = dir.join("home");
    fs::create_dir_all(&home).unwrap();
    user_dir(&home, &json!({}));
    let program = fake_pi(&dir);
    let profile = dir.join("profile");
    let log = dir.join("launches.log");
    let release = dir.join("release");
    let env = BTreeMap::from([
        ("HOME".to_owned(), home.display().to_string()),
        ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ("OLLAMA_HOST".to_owned(), format!("127.0.0.1:{port}")),
        ("FAKE_PI_LOG".to_owned(), log.display().to_string()),
        ("FAKE_PI_RELEASE".to_owned(), release.display().to_string()),
        ("PI_OFFLINE".to_owned(), "1".to_owned()),
    ]);
    if node_side {
        let script = format!(
            "const fs = require('node:fs');\n\
             const {{ listPiModels: list }} = require({profile_cjs:?});\n\
             const asked = () => fs.readFileSync({log:?}, 'utf8').split('\\n').filter((line) => line.includes('\"--mode\"')).length;\n\
             (async () => {{\n\
               const query = {{ command: {program:?}, profile: {profile:?}, env: {env} }};\n\
               await list(query);\n\
               fs.writeFileSync({release:?}, '');\n\
               const deadline = Date.now() + 15000;\n\
               while (asked() < 2) {{\n\
                 if (Date.now() > deadline) throw new Error('Pi was never asked again');\n\
                 await new Promise((resolve) => setTimeout(resolve, 10));\n\
                 await list(query);\n\
               }}\n\
               await list(query);\n\
               process.exit(0);\n\
             }})().catch((error) => {{ console.error(error); process.exit(1); }});\n",
            profile_cjs = root()
                .join("../../packages/core/src/agents/pi-profile.cjs")
                .display()
                .to_string(),
            log = log.display().to_string(),
            release = release.display().to_string(),
            env = serde_json::to_string(&env).unwrap(),
            program = program.display().to_string(),
            profile = profile.display().to_string(),
        );
        let output = Command::new(node())
            .arg("-e")
            .arg(script)
            .env("HOME", &home)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    } else {
        let source = model_source();
        let query = ModelQuery {
            program,
            profile,
            env,
        };
        source(&query, &Cancel::never()).unwrap();
        fs::write(&release, "").unwrap();
        wait_for(|| {
            source(&query, &Cancel::never()).unwrap();
            asked(&log) >= 2
        });
        source(&query, &Cancel::never()).unwrap();
    }
    logged(&log)
}

#[test]
fn pi_refreshes_its_catalogs_once_online_and_is_asked_again_after() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let port = fake_ollama();
    let node = refreshed_log(&base, "node", port, true);
    let rust = refreshed_log(&base, "rust", port, false);
    assert_eq!(rust, node);
    assert_eq!(
        rust,
        [
            json!({ "args": ASK, "offline": "1" }),
            json!({ "args": ["update", "--models"], "offline": null }),
            json!({ "updated": true }),
            json!({ "args": ASK, "offline": "1" }),
        ]
    );
}

const ASK: [&str; 7] = [
    "--mode",
    "rpc",
    "--no-session",
    "--no-extensions",
    "--no-skills",
    "--no-mcp",
    "--no-context-files",
];
