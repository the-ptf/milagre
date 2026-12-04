//! The checkpoint matchers against Node itself: `path.matchesGlob` for `.milagre/checkpoint-ignore`, and the
//! `ARTIFACT`, `SECRET_NAME` and `secretContent` patterns read out of checkpoint-files.cjs.
use milagre_profile_owner::checkpoints::{glob, secrets};
use serde_json::{json, Value};
use std::{io::Write, path::Path, process::Command};

fn node(script: &str, input: &Value) -> Value {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut child = Command::new("node")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .current_dir(&root)
        .args(["-e", script])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("node");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn ignore_globs_match_node_path_matches_glob() {
    let names = [
        "a",
        "a/b",
        "a/b/c",
        "A/b",
        "a/B.txt",
        "x/y/",
        "x/y/z",
        ".env",
        "a/.hidden",
        ".a/b",
        "",
        "a/",
        "😀",
        "é",
        "DIR/A.txt",
        "dir/a.txt",
        "a//b",
        "src/1.js",
        "src/12.js",
        "logs/app.log",
        "logs/deep/app.LOG",
        "b.c",
        "[x]",
        "a-b",
        "a]b",
        "ab",
        "abc",
    ];
    let patterns = [
        "a",
        "a/**",
        "**",
        "*",
        "?",
        "a/*",
        "**/b",
        "x/y/**",
        "*.txt",
        "D*/a.txt",
        "d*/A.txt",
        "a//b",
        "src/{1..3}.js",
        "src/{1,12}.js",
        "x{a}",
        "{a,b}/**",
        "**/*.log",
        "logs/**/*.log",
        "[a-c]",
        "[!a]",
        "[^a]b",
        "a[",
        "[]]",
        "a\\b",
        "*/",
        ".*",
        "**/.hidden",
        "a/**/c",
        "+(a|b)",
        "@(a)",
        "a{,b}c",
        "{a,{b,c}}",
        "[A-C]b",
        "?b",
        "*b*",
        "a?",
        "**/",
        "{a..c}",
        "{1..10..3}",
        "ẞ",
        "É",
    ];
    let pairs: Vec<Value> = names
        .iter()
        .flat_map(|name| patterns.iter().map(move |pattern| json!([name, pattern])))
        .collect();
    let expected = node(
        "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const p=require('node:path');\
         process.stdout.write(JSON.stringify(JSON.parse(s).map(([n,g])=>p.matchesGlob(n,g))))})",
        &json!(pairs),
    );
    let mut differ = Vec::new();
    for (pair, want) in pairs.iter().zip(expected.as_array().unwrap()) {
        let got = glob::matches(pair[0].as_str().unwrap(), pair[1].as_str().unwrap());
        if json!(got) != *want {
            differ.push(format!("{pair} node={want} rust={got}"));
        }
    }
    assert!(
        differ.is_empty(),
        "{} of {} differ:\n{}",
        differ.len(),
        pairs.len(),
        differ.join("\n")
    );
}

#[test]
fn secret_and_artifact_patterns_match_checkpoint_files() {
    let names = [
        ".env",
        ".ENV.local",
        "a/.env.local/x",
        "a/.envy",
        "credentials",
        "x/Credentials.json",
        "secret",
        "secrets",
        "secretly",
        "id_rsa",
        "id_rsa.pub",
        "id_rsax",
        "k/id_ED25519",
        "a.pem",
        ".pem",
        "x/y.KEY",
        "a.pem/b",
        ".npmrc",
        "a/.git-credentials",
        "node_modules/x",
        "a/build/x",
        "builder/x",
        ".milagre-restore-1/x",
        ".milagre-restore-/x",
        "a/.milagre/x",
        "dist",
        "src/dist.js",
        "secrets/x",
        ".SSH/x",
        "a\\b",
        "x.p12",
        "y.keystore",
    ];
    let contents = [
        format!("token=ghp_{}", "a".repeat(20)),
        format!("ghp_{}", "a".repeat(19)),
        format!("xghp_{}", "a".repeat(30)),
        format!("gho_{}!", "Z9_".repeat(7)),
        format!("github_pat_{}", "b".repeat(22)),
        "AKIAABCDEFGHIJKLMNOP done".into(),
        "AKIAABCDEFGHIJKLMNOPQ".into(),
        format!("sk-{}-", "a".repeat(20)),
        format!("sk-{}", "-".repeat(30)),
        format!("sk-ant-{}", "x".repeat(25)),
        format!("é sk-proj-{}", "Q".repeat(20)),
        "-----BEGIN RSA PRIVATE KEY-----".into(),
        "-----BEGIN OPENSSH PRIVATE KEY-----".into(),
        "-----BEGIN PUBLIC KEY-----".into(),
        "-----BEGIN  PRIVATE KEY-----".into(),
        "-----BEGIN rsa PRIVATE KEY-----".into(),
        "plain text".into(),
    ];
    let expected = node(
        "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const src=require('node:fs').readFileSync('packages/core/src/checkpoint-files.cjs','utf8');\
         const grab=(n)=>eval(src.match(new RegExp('const '+n+' =\\\\s*(/[^\\\\n]*/[a-z]*)'))[1]);\
         const S=grab('SECRET_NAME'),A=grab('ARTIFACT');const C=eval(src.match(/=>\\s*(\\/-----BEGIN[^\\n]*\\/)\\.test/)[1]);\
         const i=JSON.parse(s);process.stdout.write(JSON.stringify({names:i.names.map(n=>[S.test(n),A.test(n)]),contents:i.contents.map(c=>C.test(c))}))})",
        &json!({ "names": names, "contents": contents }),
    );
    for (name, want) in names.iter().zip(expected["names"].as_array().unwrap()) {
        assert_eq!(
            json!([secrets::secret_name(name), secrets::artifact(name)]),
            *want,
            "{name}"
        );
    }
    for (content, want) in contents
        .iter()
        .zip(expected["contents"].as_array().unwrap())
    {
        assert_eq!(
            json!(secrets::secret_content(content.as_bytes())),
            *want,
            "{content}"
        );
    }
}
