//! Node's own pairing store and phone channels (tests/node-profile-node.cjs) against `node_profile` and
//! `TemporaryAuthority::open_node_profile`, on throwaway data directories only. Every comparison is counted; zero
//! differences are required.
#![cfg(unix)]

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use milagre_remote::admission::Source;
use milagre_remote::channel::{phone_hello, DesktopAccess, HelloOptions};
use milagre_remote::node_profile::{
    self, read_draining, read_identity, read_mobile, read_retired, rotate_identity, save_mobile,
    Devices, Kind, MobileConfig, Rotation,
};
use milagre_remote::policy::{Limits, TemporaryAuthority};
use milagre_remote::{PublicKey, SecretKey};
use rand_core::OsRng;
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const PHONE: [u8; 32] = [1; 32];
const PHONE_HEX: &str = "0101010101010101010101010101010101010101010101010101010101010101";
const NAME: &str = "Oracle phone";

struct Dir(PathBuf);
impl Dir {
    fn new(label: &str) -> Self {
        let mut nonce = [0u8; 8];
        rand_core::RngCore::fill_bytes(&mut OsRng, &mut nonce);
        let hex: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
        let path = std::env::temp_dir().join(format!("milagre-node-profile-test-{label}-{hex}"));
        fs::create_dir(&path).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        Self(path)
    }
    fn copy(&self, label: &str) -> Self {
        let to = Self::new(label);
        fs::remove_dir(&to.0).unwrap();
        assert!(Command::new("cp")
            .arg("-Rp")
            .arg(&self.0)
            .arg(&to.0)
            .status()
            .unwrap()
            .success());
        to
    }
    fn read(&self, file: &str) -> Option<String> {
        fs::read_to_string(self.0.join(file)).ok()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn node(command: &str, dir: &Path, args: &[&str]) -> Value {
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/node-profile-node.cjs");
    let output = Command::new("node")
        .arg(script)
        .arg(command)
        .arg(dir)
        .args(args)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env_remove("MILAGRE_DATA_DIR")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "node {command}: {}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

#[derive(Default)]
struct Diff {
    cases: usize,
    differences: Vec<String>,
}
impl Diff {
    fn check<T: PartialEq + std::fmt::Debug>(&mut self, label: &str, node: T, rust: T) {
        self.cases += 1;
        if node != rust {
            self.differences
                .push(format!("{label}:\n  node: {node:?}\n  rust: {rust:?}"));
        }
    }
    fn finish(self, name: &str) {
        eprintln!(
            "{name}: {} cases, {} differences",
            self.cases,
            self.differences.len()
        );
        assert!(
            self.differences.is_empty(),
            "{}",
            self.differences.join("\n")
        );
    }
}

/// Numbers compared as JavaScript numbers.
fn numbers(value: Value) -> Value {
    match value {
        Value::Number(n) => Value::from(n.as_f64().unwrap()),
        Value::Array(items) => Value::Array(items.into_iter().map(numbers).collect()),
        Value::Object(map) => {
            Value::Object(map.into_iter().map(|(k, v)| (k, numbers(v))).collect())
        }
        other => other,
    }
}
fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

fn shown(device: &node_profile::Device) -> Value {
    json!({
        "key": device.key, "kind": device.kind.as_str(), "name": device.name,
        "pairedAt": device.paired_at, "lastSeen": device.last_seen, "isNew": device.is_new,
    })
}

fn put(dir: &Path, step: &Value) {
    let file = dir.join(step["file"].as_str().unwrap());
    let _ = fs::remove_file(&file);
    if let Some(link) = step["link"].as_str() {
        std::os::unix::fs::symlink(link, &file).unwrap();
    } else {
        fs::write(&file, step["text"].as_str().unwrap()).unwrap();
        let mode = step["mode"].as_u64().unwrap_or(0o600) as u32;
        fs::set_permissions(&file, fs::Permissions::from_mode(mode)).unwrap();
    }
}

/// The oracle's `devices` command, run on `node_profile::Devices`.
fn rust_devices(dir: &Dir, ops: &[Value]) -> Vec<Value> {
    let mut store = Devices::new(&dir.0);
    let mut time = 0.0;
    let mut steps = Vec::new();
    for step in ops {
        time = step["now"].as_f64().unwrap_or(time);
        let key = step["key"].as_str().unwrap_or("");
        let name = step["name"].as_str();
        let outcome: Result<Value, node_profile::ProfileError> = match step["op"].as_str().unwrap() {
            "put" => {
                put(&dir.0, step);
                Ok(Value::Null)
            }
            "load" => store.load().map(|()| Value::Null),
            "add" => {
                let kind = Kind::parse(step["kind"].as_str().unwrap_or("phone")).unwrap();
                store.add(key, kind, name, time).map(|()| Value::Null)
            }
            "seen" => store.seen(key, name, time).map(|()| Value::Null),
            "take" => store.take_notices(time).map(|n| {
                json!({ "claim": n.claim, "devices": n.devices.iter().map(shown).collect::<Vec<_>>() })
            }),
            "confirm" => store
                .confirm_notices(step["claim"].as_str().unwrap())
                .map(Value::from),
            "release" => {
                store.release_notices(step["claim"].as_str().unwrap());
                Ok(Value::Null)
            }
            "acknowledge" => {
                let keys: Vec<&str> = step["keys"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|k| k.as_str().unwrap())
                    .collect();
                store.acknowledge(&keys).map(Value::from)
            }
            "remove" => store.remove(key, time).map(Value::from),
            "clear" => store.clear().map(|()| Value::Null),
            op => panic!("unknown op {op}"),
        };
        let (result, error) = match outcome {
            Ok(value) => (value, false),
            Err(_) => (Value::Null, true),
        };
        let keys = step["keys"].as_array().cloned().unwrap_or_default();
        let removed_at: serde_json::Map<String, Value> = keys
            .iter()
            .map(|k| {
                let k = k.as_str().unwrap();
                (k.to_owned(), json!(store.removed_at(k)))
            })
            .collect();
        steps.push(json!({
            "result": result,
            "error": error,
            "list": store.list().iter().map(shown).collect::<Vec<_>>(),
            "removedAt": removed_at,
            "devices": dir.read("devices.json"),
            "legacy": dir.read("relay-phones.json"),
        }));
    }
    steps
}

fn device_scenarios() -> Vec<(&'static str, Vec<Value>)> {
    let base = vec![
        json!({"op": "add", "key": "K1", "kind": "phone", "name": "Phone A", "now": 1000}),
        json!({"op": "add", "key": "K2", "kind": "computer", "name": "Mac B", "now": 2000}),
        json!({"op": "seen", "key": "K1", "name": "Phone A", "now": 3000}),
        json!({"op": "seen", "key": "K1", "name": "Phone A", "now": 70000}),
        json!({"op": "seen", "key": "K1", "name": "Renamed", "now": 70500}),
        json!({"op": "seen", "key": "K1", "now": 70600}),
        json!({"op": "seen", "key": "K9", "name": "Nobody", "now": 70700}),
        json!({"op": "take", "now": 71000}),
        json!({"op": "take", "now": 72000}),
        json!({"op": "confirm", "claim": "n1"}),
        json!({"op": "add", "key": "K4", "kind": "phone", "now": 73000}),
        json!({"op": "take", "now": 74000}),
        json!({"op": "release", "claim": "n2"}),
        json!({"op": "take", "now": 75000}),
        json!({"op": "acknowledge", "keys": ["K1", "K2", "K4"]}),
        json!({"op": "remove", "key": "K2", "now": 300000, "keys": ["K2"]}),
        json!({"op": "remove", "key": "K2", "now": 300500, "keys": ["K2"]}),
        json!({"op": "add", "key": "K2", "kind": "computer", "now": 310000, "keys": ["K2"]}),
        json!({"op": "add", "key": "K1", "kind": "phone", "now": 315000}),
        json!({"op": "remove", "key": "K1", "now": 320000, "keys": ["K1", "K2"]}),
        json!({"op": "load", "keys": ["K1"]}),
        json!({"op": "clear", "now": 330000, "keys": ["K1"]}),
        json!({"op": "add", "key": "K3", "kind": "phone", "name": "", "now": 340000}),
        json!({"op": "load"}),
    ];
    let valid = r#"{"devices":[{"key":"V1","kind":"phone","name":"Valid","pairedAt":5,"lastSeen":6,"isNew":false,"announced":true}],"removed":[]}"#;
    let messy = r#"{"other":true,"removed":[{"key":"R1","removedAt":10},{"key":"R2","removedAt":"x"},{"key":"R1","removedAt":20},{"removedAt":3},{"key":"R3","removedAt":123456789012345680000},{"key":"R4","removedAt":1.5e-7}],
      "devices":[{"key":"M1","kind":"phone","name":"","pairedAt":1.5,"lastSeen":1e21,"isNew":"yes","announced":0,"extra":1},
      {"key":"M2","kind":"tablet"},null,7,{"key":5,"kind":"phone"},
      {"announced":false,"key":"M3","kind":"computer","name":"Desk \u0001 \"q\" \\ é","pairedAt":-0,"lastSeen":1e-7,"isNew":true},
      {"key":"M1","kind":"computer","pairedAt":"12"}]}"#;
    let mut eviction = vec![json!({"op": "load"})];
    for i in 0..34 {
        eviction.push(json!({"op": "add", "key": format!("E{i:02}"), "kind": if i % 3 == 0 { "computer" } else { "phone" }, "now": 1000 + i}));
    }
    for i in 0..34 {
        eviction.push(json!({"op": "remove", "key": format!("E{i:02}"), "now": 5000 + i, "keys": ["E00", "E01", "E02", "E33"]}));
    }
    eviction.push(json!({"op": "load", "keys": ["E00", "E01", "E02", "E33"]}));
    let with = |mut first: Vec<Value>, rest: &[Value]| {
        first.extend_from_slice(rest);
        first
    };
    vec![
        ("empty", base.clone()),
        (
            "legacy",
            with(
                vec![
                    json!({"op": "put", "file": "relay-phones.json", "text": r#"{"phones":["L0","L1",5,"L2"]}"#}),
                    json!({"op": "load"}),
                ],
                &base[..6],
            ),
        ),
        (
            "legacy-public",
            vec![
                json!({"op": "put", "file": "relay-phones.json", "text": r#"{"phones":["L1"]}"#, "mode": 0o644}),
                json!({"op": "load"}),
                base[0].clone(),
            ],
        ),
        (
            "legacy-null",
            vec![
                json!({"op": "put", "file": "relay-phones.json", "text": "null"}),
                json!({"op": "load"}),
                base[0].clone(),
            ],
        ),
        (
            "legacy-empty",
            vec![
                json!({"op": "put", "file": "relay-phones.json", "text": r#"{"phones":[]}"#}),
                json!({"op": "load"}),
            ],
        ),
        (
            "messy",
            vec![
                json!({"op": "put", "file": "devices.json", "text": messy}),
                json!({"op": "load", "keys": ["R1", "R2", "R3", "R4", "M1"]}),
                json!({"op": "take", "now": 1000}),
                json!({"op": "seen", "key": "M1", "name": "X", "now": 5000}),
                json!({"op": "acknowledge", "keys": ["M3"]}),
                json!({"op": "remove", "key": "M1", "now": 6000.5, "keys": ["R1", "M1"]}),
                json!({"op": "add", "key": "R1", "kind": "phone", "now": 7000, "keys": ["R1"]}),
            ],
        ),
        (
            "corrupt",
            vec![
                json!({"op": "put", "file": "devices.json", "text": "{\"devices\":"}),
                json!({"op": "load"}),
                json!({"op": "add", "key": "K1", "kind": "phone", "now": 1000}),
                json!({"op": "clear"}),
                json!({"op": "put", "file": "devices.json", "text": valid}),
                json!({"op": "take", "now": 2000}),
                json!({"op": "add", "key": "K1", "kind": "phone", "now": 3000}),
            ],
        ),
        (
            "not-private",
            vec![
                json!({"op": "put", "file": "devices.json", "text": valid, "mode": 0o644}),
                json!({"op": "load"}),
                json!({"op": "add", "key": "K1", "kind": "phone", "now": 1000}),
                json!({"op": "put", "file": "devices.json", "text": valid}),
                json!({"op": "add", "key": "K1", "kind": "phone", "now": 2000}),
            ],
        ),
        (
            "symlink",
            vec![
                json!({"op": "put", "file": "real.json", "text": valid}),
                json!({"op": "put", "file": "devices.json", "link": "real.json"}),
                json!({"op": "load"}),
                json!({"op": "remove", "key": "V1", "now": 1000}),
            ],
        ),
        (
            "null-store",
            vec![
                json!({"op": "put", "file": "devices.json", "text": "null"}),
                json!({"op": "load"}),
                json!({"op": "add", "key": "K1", "kind": "computer", "name": "Mac", "now": 1000}),
            ],
        ),
        (
            "utf8",
            vec![
                json!({"op": "put", "file": "devices.json", "text": "{\"devices\":[{\"key\":\"U1\",\"kind\":\"phone\",\"name\":\"\u{fe0f}🙂 \\u00e9\\t\"}]}"}),
                json!({"op": "load"}),
                json!({"op": "seen", "key": "U1", "now": 100000}),
            ],
        ),
        ("eviction", eviction),
    ]
}

#[test]
fn device_store_writes_what_node_writes() {
    let mut diff = Diff::default();
    for (name, ops) in device_scenarios() {
        let (node_dir, rust_dir) = (Dir::new("dev-node"), Dir::new("dev-rust"));
        let node_steps = node(
            "devices",
            &node_dir.0,
            &[&serde_json::to_string(&ops).unwrap()],
        );
        let rust_steps = rust_devices(&rust_dir, &ops);
        let node_steps = node_steps.as_array().unwrap();
        assert_eq!(node_steps.len(), rust_steps.len());
        for (i, (n, r)) in node_steps.iter().zip(&rust_steps).enumerate() {
            for field in ["result", "error", "list", "removedAt"] {
                diff.check(
                    &format!("{name} step {i} {} {field}", ops[i]["op"]),
                    numbers(n[field].clone()),
                    numbers(r[field].clone()),
                );
            }
            for file in ["devices", "legacy"] {
                diff.check(
                    &format!("{name} step {i} {} {file} bytes", ops[i]["op"]),
                    n[file].as_str(),
                    r[file].as_str(),
                );
            }
        }
        if rust_dir.0.join("devices.json").exists()
            && !fs::symlink_metadata(rust_dir.0.join("devices.json"))
                .unwrap()
                .file_type()
                .is_symlink()
        {
            diff.check(
                &format!("{name} devices.json mode"),
                mode(&node_dir.0.join("devices.json")),
                mode(&rust_dir.0.join("devices.json")),
            );
        }
        let leftovers = |d: &Dir| {
            fs::read_dir(&d.0)
                .unwrap()
                .filter(|e| {
                    e.as_ref()
                        .unwrap()
                        .file_name()
                        .to_string_lossy()
                        .ends_with(".tmp")
                })
                .count()
        };
        diff.check(
            &format!("{name} temporary files"),
            leftovers(&node_dir),
            leftovers(&rust_dir),
        );
    }
    diff.finish("device store");
}

fn identity_json(dir: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(dir.join("relay-identity.json")).unwrap()).unwrap()
}

#[test]
fn identity_files_match_node() {
    let mut diff = Diff::default();
    // Node makes the identity; Rust reads the same keys and leaves the file as it is.
    let made_by_node = Dir::new("id-node");
    let n = node("identity", &made_by_node.0, &[]);
    let before = made_by_node.read("relay-identity.json");
    let rust = read_identity(&made_by_node.0, &mut OsRng).unwrap();
    diff.check(
        "node identity host id",
        n["hostId"].as_str(),
        Some(rust.host_id()),
    );
    diff.check(
        "node identity box key",
        n["boxPublic"].as_str().map(str::to_owned),
        Some(URL_SAFE_NO_PAD.encode(rust.box_public().as_bytes())),
    );
    diff.check(
        "node identity sign key",
        n["signPublic"].as_str().map(str::to_owned),
        Some(URL_SAFE_NO_PAD.encode(rust.sign_public())),
    );
    diff.check(
        "node identity untouched",
        before,
        made_by_node.read("relay-identity.json"),
    );

    // Rust makes it; Node reads the same keys, and writing them as Node does gives Rust's bytes.
    let made_by_rust = Dir::new("id-rust");
    let rust = read_identity(&made_by_rust.0, &mut OsRng).unwrap();
    diff.check(
        "rust identity mode",
        0o600,
        mode(&made_by_rust.0.join("relay-identity.json")),
    );
    let n = node("identity", &made_by_rust.0, &[]);
    diff.check(
        "rust identity host id",
        n["hostId"].as_str(),
        Some(rust.host_id()),
    );
    diff.check(
        "rust identity bytes",
        n["rewritten"].as_str().map(str::to_owned),
        made_by_rust.read("relay-identity.json"),
    );

    // Broken files: both refuse and leave them alone.
    let good = made_by_rust.read("relay-identity.json").unwrap();
    for (label, text, file_mode) in [
        ("bad json", "{\"sign\":".to_owned(), 0o600),
        (
            "no box",
            r#"{"sign":{"publicKey":"AA","secretKey":"AA"}}"#.to_owned(),
            0o600,
        ),
        (
            "not base64url",
            good.replace("\"publicKey\": \"", "\"publicKey\": \"+"),
            0o600,
        ),
        ("null", "null".to_owned(), 0o600),
        ("not private", good.clone(), 0o644),
    ] {
        let dir = Dir::new("id-broken");
        fs::write(dir.0.join("relay-identity.json"), &text).unwrap();
        fs::set_permissions(
            dir.0.join("relay-identity.json"),
            fs::Permissions::from_mode(file_mode),
        )
        .unwrap();
        let copy = dir.copy("id-broken-rust");
        let n = node("identity", &dir.0, &[]);
        diff.check(
            &format!("{label}: refused"),
            n["ok"].as_bool(),
            Some(read_identity(&copy.0, &mut OsRng).is_ok()),
        );
        diff.check(
            &format!("{label}: node file kept"),
            dir.read("relay-identity.json"),
            Some(text.clone()),
        );
        diff.check(
            &format!("{label}: rust file kept"),
            copy.read("relay-identity.json"),
            Some(text),
        );
    }

    // Documented difference: keys of the wrong length or that don't match. Node loads them and fails later (signing,
    // opening a box); Rust refuses at load. Both leave the file alone and neither makes a new identity.
    let mut mismatched = identity_json(&made_by_rust.0);
    mismatched["box"]["publicKey"] = mismatched["sign"]["publicKey"].clone();
    let dir = Dir::new("id-mismatch");
    fs::write(dir.0.join("relay-identity.json"), mismatched.to_string()).unwrap();
    fs::set_permissions(
        dir.0.join("relay-identity.json"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    assert_eq!(node("identity", &dir.0, &[])["ok"], json!(true));
    assert!(read_identity(&dir.0, &mut OsRng).is_err());
    assert_eq!(
        dir.read("relay-identity.json"),
        Some(mismatched.to_string())
    );

    // A rotation that retires and drains writes Node's bytes for the kept keys.
    let rotated = Dir::new("rotate");
    read_identity(&rotated.0, &mut OsRng).unwrap();
    let old = identity_json(&rotated.0)["sign"].clone();
    let other = |n: u8, until: f64| json!({"sign": {"publicKey": URL_SAFE_NO_PAD.encode([n; 32]), "secretKey": URL_SAFE_NO_PAD.encode([n; 64]), "x": n}, "until": until});
    fs::write(
        rotated.0.join("relay-retired.json"),
        serde_json::to_string(&json!({"retired": [other(1, 500.0), other(2, 5000.0), {"sign": old, "until": 9000.0}, other(3, 1e21), {"sign": {"publicKey": 1}}, other(4, 6000.5)]})).unwrap(),
    )
    .unwrap();
    fs::write(
        rotated.0.join("relay-draining.json"),
        serde_json::to_string(
            &json!({"draining": [other(5, 5000.0), other(6, 100.0)], "extra": 1}),
        )
        .unwrap(),
    )
    .unwrap();
    let rust_rotated = rotated.copy("rotate-rust");
    let options = json!({"retireUntil": 20000, "drainUntil": 30000, "now": 1000});
    let n = node("rotate", &rotated.0, &[&options.to_string()]);
    let rust = rotate_identity(
        &rust_rotated.0,
        Rotation {
            retire_until: Some(20000.0),
            drain_until: Some(30000.0),
            now: 1000.0,
        },
        &mut OsRng,
    )
    .unwrap();
    diff.check(
        "rotate retired bytes",
        n["retired"].as_str().map(str::to_owned),
        rust_rotated.read("relay-retired.json"),
    );
    diff.check(
        "rotate draining bytes",
        n["draining"].as_str().map(str::to_owned),
        rust_rotated.read("relay-draining.json"),
    );
    for file in [
        "relay-retired.json",
        "relay-draining.json",
        "relay-identity.json",
    ] {
        diff.check(
            &format!("rotate {file} mode"),
            mode(&rotated.0.join(file)),
            mode(&rust_rotated.0.join(file)),
        );
    }
    let n = node("identity", &rust_rotated.0, &[]);
    diff.check(
        "rotated identity read by node",
        n["hostId"].as_str(),
        Some(rust.host_id()),
    );

    // Held keys read the same, at several times.
    for now in [0.0, 5000.0, 6000.0, 20000.0, 30000.0] {
        let n = node("held", &rust_rotated.0, &[&now.to_string()]);
        let list = |keys: Vec<node_profile::HeldKey>| {
            keys.into_iter()
                .map(|k| json!({"hostId": k.host_id, "until": k.until, "secret": URL_SAFE_NO_PAD.encode(&k.sign_secret)}))
                .collect::<Vec<_>>()
        };
        diff.check(
            &format!("retired at {now}"),
            numbers(n["retired"].clone()),
            numbers(json!(list(read_retired(&rust_rotated.0, now)))),
        );
        diff.check(
            &format!("draining at {now}"),
            numbers(n["draining"].clone()),
            numbers(json!(list(read_draining(&rust_rotated.0, now)))),
        );
    }
    let drop_dir = rust_rotated.copy("drop-node");
    let target = read_draining(&rust_rotated.0, 0.0)[0].host_id.clone();
    let n = node("drop-draining", &drop_dir.0, &[&target]);
    node_profile::drop_draining(&rust_rotated.0, &target).unwrap();
    diff.check(
        "drop draining bytes",
        n["draining"].as_str().map(str::to_owned),
        rust_rotated.read("relay-draining.json"),
    );
    diff.finish("identity");
}

#[test]
fn mobile_settings_match_node() {
    let mut diff = Diff::default();
    let token = "ab".repeat(32);
    for (label, text) in [
        ("missing", None),
        (
            "enabled",
            Some(json!({"enabled": true, "token": token, "lan": true}).to_string()),
        ),
        (
            "lan off",
            Some(json!({"enabled": true, "token": token, "lan": false}).to_string()),
        ),
        (
            "disabled with token",
            Some(json!({"enabled": false, "token": token}).to_string()),
        ),
        (
            "bad token",
            Some(json!({"enabled": true, "token": "AB".repeat(32)}).to_string()),
        ),
        (
            "number token",
            Some(r#"{"enabled":true,"token":5}"#.to_owned()),
        ),
        (
            "enabled string",
            Some(json!({"enabled": "true", "token": token}).to_string()),
        ),
        ("corrupt", Some("{".to_owned())),
        ("null", Some("null".to_owned())),
    ] {
        let dir = Dir::new("mobile");
        if let Some(text) = &text {
            fs::write(dir.0.join("mobile.json"), text).unwrap();
        }
        let rust = read_mobile(&dir.0);
        let n = node("mobile", &dir.0, &[]);
        diff.check(
            &format!("{label}: enabled"),
            n["enabled"].as_bool(),
            Some(rust.enabled),
        );
        diff.check(&format!("{label}: lan"), n["lan"].as_bool(), Some(rust.lan));
        let started_token = rust.enabled.then(|| rust.token.clone()).flatten();
        diff.check(
            &format!("{label}: token"),
            n["token"].as_str().map(str::to_owned),
            started_token,
        );
    }
    for config in [
        MobileConfig {
            enabled: true,
            token: Some(token.clone()),
            lan: true,
        },
        MobileConfig {
            enabled: false,
            token: Some(token.clone()),
            lan: true,
        },
        MobileConfig {
            enabled: false,
            token: None,
            lan: true,
        },
    ] {
        let dir = Dir::new("mobile-save");
        save_mobile(
            &dir.0,
            &MobileConfig {
                lan: false,
                ..config.clone()
            },
        )
        .unwrap();
        let node_dir = dir.copy("mobile-save-node");
        save_mobile(&dir.0, &config).unwrap();
        let n = node("mobile-rewrite", &node_dir.0, &[]);
        diff.check(
            &format!("save {config:?}"),
            n["mobile"].as_str().map(str::to_owned),
            dir.read("mobile.json"),
        );
        diff.check(
            &format!("save {config:?} mode"),
            0o600,
            mode(&dir.0.join("mobile.json")),
        );
    }
    diff.finish("mobile.json");
}

fn host_key(identity: &node_profile::Identity) -> String {
    URL_SAFE_NO_PAD.encode(identity.box_public().as_bytes())
}

/// The phone side: hello to `host` with `token`, the host authority's answer, then one message each way.
fn connect(authority: &mut TemporaryAuthority, host: &PublicKey, token: &str, now: u64) -> bool {
    let (hello, pending) = phone_hello(
        &SecretKey::from_bytes(PHONE),
        host,
        token,
        HelloOptions {
            name: Some(NAME),
            ..Default::default()
        },
        &mut OsRng,
    )
    .unwrap();
    let ticket = authority
        .begin(Source::Direct(1), &hello, now, &mut OsRng)
        .unwrap();
    let first = authority.pending_device(&ticket).unwrap().first_pairing;
    let mut session = authority.complete(ticket, || now).unwrap();
    let mut channel = pending.finish(session.reply().unwrap()).unwrap();
    let up = channel.seal_encoded(br#"{"t":"ping"}"#).unwrap();
    assert_eq!(session.open_encoded(&up).unwrap(), br#"{"t":"ping"}"#);
    authority.heard(&mut session, now);
    let down = session.seal_encoded(br#"{"t":"pong"}"#).unwrap();
    assert_eq!(channel.open_encoded(&down).unwrap(), br#"{"t":"pong"}"#);
    first
}

#[test]
fn a_phone_node_paired_connects_to_rust_and_back() {
    let mut diff = Diff::default();
    let paired_at = 1_733_000_000_000u64;
    let later = paired_at + 3_600_000;

    // Node turns phone access on and pairs the phone through its own phone-channels.
    let by_node = Dir::new("pair-node");
    let paired = node(
        "pair",
        &by_node.0,
        &[PHONE_HEX, &paired_at.to_string(), NAME],
    );
    diff.check(
        "node pairing accepted",
        paired["accepted"].as_bool(),
        Some(true),
    );
    let token = paired["token"].as_str().unwrap().to_owned();
    let node_side = by_node.copy("pair-node-accept");
    let files = |d: &Dir| ["mobile.json", "relay-identity.json"].map(|f| d.read(f));
    let before = files(&by_node);

    // Rust takes over the same files: same host, the phone is known with the window closed.
    let mut authority = TemporaryAuthority::open_node_profile(
        &by_node.0,
        DesktopAccess::Disabled,
        Limits::default(),
        &mut OsRng,
    )
    .unwrap();
    let identity = &authority.node_profile().unwrap().identity;
    diff.check(
        "host id kept",
        paired["hostId"].as_str(),
        Some(identity.host_id()),
    );
    diff.check(
        "box key kept",
        paired["boxPublic"].as_str().map(str::to_owned),
        Some(host_key(identity)),
    );
    diff.check(
        "token kept",
        Some(token.clone()),
        Some(authority.node_profile().unwrap().token.clone()),
    );
    let host = identity.box_public();
    let first = connect(&mut authority, &host, &token, later);
    diff.check("known to rust", false, first);
    drop(authority);
    diff.check(
        "identity and token untouched",
        before.clone(),
        files(&by_node),
    );

    // Node on its own copy does the same reconnect; devices.json ends byte-identical (lastSeen refresh).
    let accepted = node(
        "accept",
        &node_side.0,
        &[
            PHONE_HEX,
            paired["boxPublic"].as_str().unwrap(),
            &token,
            &later.to_string(),
            NAME,
        ],
    );
    diff.check(
        "node accepts known",
        accepted["accepted"].as_bool(),
        Some(true),
    );
    diff.check("node added nothing", accepted["added"].clone(), json!([]));
    diff.check(
        "reconnect devices.json",
        accepted["devices"].as_str().map(str::to_owned),
        by_node.read("devices.json"),
    );

    // A Node-paired phone stays unknown to nobody else: a different phone is refused with the window closed.
    let mut authority = TemporaryAuthority::open_node_profile(
        &by_node.0,
        DesktopAccess::Disabled,
        Limits::default(),
        &mut OsRng,
    )
    .unwrap();
    let (stranger, _) = phone_hello(
        &SecretKey::from_bytes([9; 32]),
        &host,
        &token,
        HelloOptions::default(),
        &mut OsRng,
    )
    .unwrap();
    diff.check(
        "stranger refused",
        true,
        authority
            .begin(Source::Direct(2), &stranger, later + 1, &mut OsRng)
            .is_err(),
    );
    drop(authority);

    // Rust turns phone access on and pairs the phone; Node then starts from those files and knows it.
    let by_rust = Dir::new("pair-rust");
    node_profile::enable_mobile(&by_rust.0, &mut OsRng).unwrap();
    let mut authority = TemporaryAuthority::open_node_profile(
        &by_rust.0,
        DesktopAccess::Disabled,
        Limits::default(),
        &mut OsRng,
    )
    .unwrap();
    authority.open_pairing(paired_at).unwrap();
    let host = authority.node_profile().unwrap().identity.box_public();
    let token = authority.node_profile().unwrap().token.clone();
    let host_id = authority
        .node_profile()
        .unwrap()
        .identity
        .host_id()
        .to_owned();
    diff.check(
        "new to rust",
        true,
        connect(&mut authority, &host, &token, paired_at),
    );
    drop(authority);
    for file in ["mobile.json", "relay-identity.json", "devices.json"] {
        diff.check(&format!("{file} mode"), 0o600, mode(&by_rust.0.join(file)));
    }
    let rust_devices = by_rust.read("devices.json");
    let node_store = Dir::new("pair-rust-store");
    let replay = json!([{"op": "add", "key": URL_SAFE_NO_PAD.encode(SecretKey::from_bytes(PHONE).public_key().as_bytes()), "kind": "phone", "name": NAME, "now": paired_at}]);
    let replayed = node("devices", &node_store.0, &[&replay.to_string()]);
    diff.check(
        "pairing devices.json",
        replayed[0]["devices"].as_str().map(str::to_owned),
        rust_devices,
    );
    let accepted = node(
        "accept",
        &by_rust.0,
        &[
            PHONE_HEX,
            &URL_SAFE_NO_PAD.encode(host.as_bytes()),
            &token,
            &later.to_string(),
            NAME,
        ],
    );
    diff.check(
        "node host id",
        accepted["hostId"].as_str(),
        Some(host_id.as_str()),
    );
    diff.check(
        "node accepts rust pairing",
        accepted["accepted"].as_bool(),
        Some(true),
    );
    diff.check("node sees it known", accepted["added"].clone(), json!([]));
    diff.finish("pairing");
}
