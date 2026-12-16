use milagre_content_store::{design::DesignKits, Error};
use milagre_owner_store::{jsjson, Isolation, Policy};
use serde_json::{json, Value};
use std::{
    fs,
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
#[test]
fn project_scoped_immutable_kits_match_node_store() {
    let temp = tempfile::tempdir().unwrap();
    let isolation = Isolation::create(&temp.path().join("copy"), &Policy::system()).unwrap();
    let output = Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/kits.cjs"))
        .arg(isolation.root())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let fixture = jsjson::parse_bytes(&output.stdout).unwrap();
    let project = Arc::new(|chat: &str| match chat {
        "/one#1" | "/one#2" => Ok("/project/one".into()),
        "/two#1" => Ok("/project/two".into()),
        _ => Err(Error::new("Unknown Chat")),
    });
    let mut kits = DesignKits::open(
        isolation.clone(),
        Path::new("rust-kits"),
        project,
        Arc::new(|| Ok(())),
    )
    .unwrap();
    for (index, action) in fixture["actions"].as_array().unwrap().iter().enumerate() {
        let result = match action[0].as_str().unwrap() {
            "read" => kits.read(&action[1]),
            "history" => kits.history(&action[1]),
            "recordDecision" => kits.record_decision(&action[1], 5000).map(|_| Value::Null),
            _ => kits.save(&action[1]),
        };
        let actual = match result {
            Ok(Value::Null) if action[0] == "recordDecision" => json!({}),
            Ok(value) => json!({"result":jsjson::parse(&jsjson::to_string(&value)).unwrap()}),
            Err(error) => json!({"error":error.message}),
        };
        assert_eq!(actual, fixture["outputs"][index], "Kit mismatch at {index}");
    }
    fn visit(folder: &Path, prefix: &str, files: &mut serde_json::Map<String, Value>) {
        for entry in fs::read_dir(folder).unwrap().map(|item| item.unwrap()) {
            let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
            if entry.file_type().unwrap().is_dir() {
                visit(&entry.path(), &format!("{name}/"), files);
            } else if !prefix.is_empty() {
                files.insert(
                    name,
                    jsjson::parse_bytes(&fs::read(entry.path()).unwrap()).unwrap(),
                );
            }
        }
    }
    let mut files = serde_json::Map::new();
    visit(&isolation.root().join("rust-kits"), "", &mut files);
    assert_eq!(json!(files), fixture["files"]);
}
#[cfg(unix)]
#[test]
fn kit_snapshot_commit_checks_owner_and_refuses_symlink_storage() {
    use sha2::{Digest, Sha256};
    use std::os::unix::fs::symlink;
    let temp = tempfile::tempdir().unwrap();
    let isolation = Isolation::create(&temp.path().join("copy"), &Policy::system()).unwrap();
    let active = Arc::new(AtomicBool::new(true));
    let mut kits = DesignKits::open(
        isolation.clone(),
        Path::new("kits"),
        Arc::new(|_| Ok("/project".into())),
        {
            let active = active.clone();
            Arc::new(move || {
                if active.load(Ordering::SeqCst) {
                    Ok(())
                } else {
                    Err(Error::coded("OWNER_LOST", "Lost owner"))
                }
            })
        },
    )
    .unwrap();
    let request = json!({"chatId":"/project#1","expectedVersion":0,"kit":{"title":"Kit","colors":{},"textStyles":{},"spacing":{},"radii":{}}});
    kits.save(&request).unwrap();
    active.store(false, Ordering::SeqCst);
    let mut next = request.clone();
    next["expectedVersion"] = json!(1);
    assert_eq!(kits.save(&next).unwrap_err().code, "OWNER_LOST");
    let file = isolation
        .root()
        .join("kits")
        .join(hex::encode(Sha256::digest(b"/project")))
        .join("project.json");
    let before = fs::read(&file).unwrap();
    let outside = temp.path().join("outside");
    fs::write(&outside, &before).unwrap();
    fs::remove_file(&file).unwrap();
    symlink(&outside, &file).unwrap();
    assert!(kits.read(&json!({"chatId":"/project#1"})).is_err());
    assert_eq!(fs::read(outside).unwrap(), before);
    let bad = DesignKits::open(
        isolation,
        Path::new("../outside-kits"),
        Arc::new(|_| Ok("/project".into())),
        Arc::new(|| Ok(())),
    );
    assert!(bad.is_err());
}

#[test]
fn native_kit_reader_and_renderer_commit_a_real_design_revision() {
    use milagre_content_store::{design::render_html, ArtifactStore, SystemRuntime};
    use std::cell::RefCell;
    let temporary = tempfile::tempdir().unwrap();
    let isolation = Isolation::create(&temporary.path().join("copy"), &Policy::system()).unwrap();
    let mut kits = DesignKits::open(
        isolation.clone(),
        Path::new("kits"),
        Arc::new(|_| Ok("/project".into())),
        Arc::new(|| Ok(())),
    )
    .unwrap();
    let kit=kits.save(&json!({"chatId":"/project#1","expectedVersion":0,"kit":{"title":"Project kit","colors":{"paper":"white","ink":"#202720"},"textStyles":{"body":{"fontSize":16,"fontFamily":"Inter"}},"spacing":{"base":8},"radii":{"control":6}}})).unwrap();
    let kits = RefCell::new(kits);
    let read_kit = |request: &serde_json::Value| kits.borrow_mut().read(request);
    let mut store = ArtifactStore::open(
        isolation,
        Path::new("artifacts"),
        Arc::new(|_| Ok(())),
        Arc::new(|| Ok(())),
        Arc::new(SystemRuntime),
    )
    .unwrap();
    let prepared=store.prepare_design_show(&json!({"chatId":"/project#1","id":"welcome","title":"Welcome","document":{"schemaVersion":1,"width":390,"height":844,"background":"$paper","kit":kit,"consistency":{"mode":"strict"},"nodes":[{"id":"heading","type":"text","width":300,"height":40,"text":"Saved by Rust","textStyle":"body","fill":"$ink"}]}}),&read_kit,&render_html).unwrap();
    let saved = store
        .commit_design(prepared, &read_kit, &render_html)
        .unwrap();
    assert_eq!(saved["version"], 1);
    let read = store
        .get(&json!({"chatId":"/project#1","id":"welcome"}))
        .unwrap();
    let html = read["html"].as_str().unwrap();
    assert!(html.contains("Saved by Rust"));
    assert!(html.contains("data:font/ttf;base64,"));
    assert_eq!(read["document"]["nodes"][0]["fontSize"], 16);
    assert_eq!(read["document"]["kit"]["version"].as_f64(), Some(1.0));
}

#[test]
fn valid_json_with_invalid_stored_kit_schema_is_a_storage_fault() {
    use sha2::{Digest, Sha256};
    let temp = tempfile::tempdir().unwrap();
    let isolation = Isolation::create(&temp.path().join("copy"), &Policy::system()).unwrap();
    let mut kits = DesignKits::open(
        isolation.clone(),
        Path::new("kits"),
        Arc::new(|_| Ok("/project".into())),
        Arc::new(|| Ok(())),
    )
    .unwrap();
    let folder = isolation
        .root()
        .join("kits")
        .join(hex::encode(Sha256::digest(b"/project")));
    fs::create_dir(&folder).unwrap();
    fs::write(
        folder.join("project.json"),
        br#"[{"id":"project","version":1,"title":"Malformed"}]"#,
    )
    .unwrap();
    let error = kits.read(&json!({"chatId":"/project#1"})).unwrap_err();
    assert_eq!(error.code, "INVALID_CONTENT_STORAGE");
    assert!(error.issues.is_some());
    assert_eq!(
        kits.read(&json!({"chatId":"/project#1","version":2}))
            .unwrap_err()
            .code,
        "CONTENT_ERROR"
    );
}
