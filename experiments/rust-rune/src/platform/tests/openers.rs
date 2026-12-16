use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use super::TempDir;
use crate::platform::openers::{
    DetectedEditor, EditorRequest, Goto, OpenCommand, OpenError, SearchPaths, detect_editors, editor_command, open_command, resolve_inside,
    reveal_target, terminal_command,
};

fn executable(dir: &TempDir, relative: &str) -> PathBuf {
    let path = dir.file(relative, b"#!/bin/sh\n");
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    path
}

fn editor(id: &'static str, cli: Option<&Path>, app: Option<&Path>, goto: Goto) -> DetectedEditor {
    DetectedEditor { id, name: "Editor", app_path: app.map(Path::to_path_buf), cli: cli.map(Path::to_path_buf), goto }
}

fn args(command: &OpenCommand) -> Vec<&str> {
    command.args.iter().map(String::as_str).collect()
}

#[test]
fn editors_are_found_on_the_path_and_in_app_folders() {
    let dir = TempDir::new("editors");
    let bin = dir.path().join("bin");
    let apps = dir.path().join("Applications");
    executable(&dir, "bin/code");
    std::fs::create_dir_all(apps.join("Zed.app")).expect("zed app");
    executable(&dir, "Applications/Cursor.app/Contents/Resources/app/bin/cursor");
    dir.file("bin/subl", b"not executable");
    let found = detect_editors(&SearchPaths { app_dirs: vec![apps.clone()], path: vec![bin.clone()] });
    let ids: Vec<_> = found.iter().map(|e| e.id).collect();
    assert_eq!(ids, ["cursor", "vscode", "zed"]);
    assert_eq!(found[0].cli.as_deref(), Some(apps.join("Cursor.app/Contents/Resources/app/bin/cursor").as_path()));
    assert_eq!(found[1].cli.as_deref(), Some(bin.join("code").as_path()));
    assert_eq!(found[1].app_path, None);
    assert_eq!(found[2].cli, None);
}

#[test]
fn the_command_goes_to_the_line_when_it_can() {
    let file = Path::new("/w/src/main.rs");
    let flag = editor("vscode", Some(Path::new("/bin/code")), None, Goto::Flag);
    assert_eq!(args(&open_command(&flag, file, Some(12), false).expect("cmd")), ["-g", "/w/src/main.rs:12"]);
    let suffix = editor("zed", Some(Path::new("/bin/zed")), None, Goto::Suffix);
    assert_eq!(args(&open_command(&suffix, file, Some(12), false).expect("cmd")), ["/w/src/main.rs:12"]);
    assert_eq!(args(&open_command(&flag, Path::new("/w"), Some(12), true).expect("cmd")), ["/w"]);
    let app_only = editor("zed", None, Some(Path::new("/Applications/Zed.app")), Goto::Suffix);
    let command = open_command(&app_only, file, Some(3), false).expect("cmd");
    assert_eq!(command.program, Path::new("/usr/bin/open"));
    assert_eq!(args(&command), ["-a", "/Applications/Zed.app", "/w/src/main.rs"]);
    assert_eq!(open_command(&editor("x", None, None, Goto::Flag), file, None, false), None);
}

#[test]
fn paths_stay_inside_the_project() {
    let dir = TempDir::new("resolve");
    let root = dir.path().join("project");
    let file = dir.file("project/src/lib.rs", b"");
    dir.file("outside.txt", b"");
    std::os::unix::fs::symlink(dir.path().join("outside.txt"), root.join("link.txt")).expect("symlink");

    let resolved = resolve_inside(&root, Some("src/lib.rs"), &[]).expect("inside");
    assert_eq!((resolved.target, resolved.is_directory), (file.clone(), false));
    assert!(resolve_inside(&root, None, &[]).expect("root").is_directory);
    assert_eq!(resolve_inside(&root, Some("../outside.txt"), &[]), Err((OpenError::Outside, false)));
    assert_eq!(resolve_inside(&root, Some("link.txt"), &[]), Err((OpenError::Outside, false)));
    assert_eq!(resolve_inside(&root, Some("src/gone.rs"), &[]), Err((OpenError::NotFound, true)));
    assert_eq!(resolve_inside(&root, Some("../gone.rs"), &[]), Err((OpenError::Outside, false)));
    let owned = [dir.path().join("outside.txt")];
    assert!(resolve_inside(&root, Some("link.txt"), &owned).is_ok());
}

#[test]
fn a_moved_file_opens_from_its_fallback() {
    let dir = TempDir::new("fallback");
    let root = dir.path().join("project");
    let moved = dir.file("project/new/place.rs", b"");
    let code = editor("vscode", Some(Path::new("/bin/code")), None, Goto::Flag);
    let request = EditorRequest {
        root: root.clone(),
        path: Some("old/place.rs".into()),
        line: Some(4),
        editor: Some("vscode".into()),
        fallbacks: vec!["relative/skip.rs".into(), moved.to_string_lossy().into_owned()],
    };
    let command = editor_command(&request, std::slice::from_ref(&code), &[]).expect("command");
    assert_eq!(args(&command), ["-g", &format!("{}:4", moved.display())]);
    assert_eq!(editor_command(&request, &[], &[]), Err(OpenError::NoEditor));
    let outside = EditorRequest { path: Some("../x".into()), ..request };
    assert_eq!(editor_command(&outside, &[code], &[]), Err(OpenError::Outside));
}

#[test]
fn reveal_only_shows_files_inside_the_chat() {
    let dir = TempDir::new("reveal");
    let file = dir.file("notes.md", b"");
    assert_eq!(reveal_target(dir.path(), "notes.md"), Ok(file));
    assert_eq!(reveal_target(dir.path(), "missing.md"), Err(OpenError::Gone));
    assert_eq!(reveal_target(dir.path(), "../x"), Err(OpenError::NotInChat));
    assert_eq!(reveal_target(dir.path(), ""), Err(OpenError::NotInChat));
}

#[test]
fn the_terminal_falls_back_to_terminal_app() {
    let dir = TempDir::new("terminals");
    std::fs::create_dir_all(dir.path().join("Ghostty.app")).expect("ghostty");
    let paths = SearchPaths { app_dirs: vec![dir.path().to_path_buf()], path: Vec::new() };
    let ghostty = terminal_command(Path::new("/w"), Some("ghostty"), &paths);
    assert_eq!(args(&ghostty), ["-a", &dir.path().join("Ghostty.app").to_string_lossy(), "/w"]);
    let missing = terminal_command(Path::new("/w"), Some("warp"), &paths);
    assert_eq!(args(&missing), ["-a", "/System/Applications/Utilities/Terminal.app", "/w"]);
}
