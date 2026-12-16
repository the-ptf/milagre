//! Opening a Chat's files outside Milagre: in an editor (`editor:list`, `editor:open`, after
//! `packages/core/src/editors.cjs` and `apps/desktop/electron/editor-open.cjs`), in Finder (`project:reveal`,
//! `file:reveal`, `reveal.cjs`) and in a terminal app.
//!
//! Every check that touches the disk is here and testable with temporary directories; what runs is an
//! [`OpenCommand`], spawned by [`spawn`] (or skipped in background mode). The Git top-level check
//! (`requireWorktreeRoot`) is the daemon's and isn't repeated: callers pass roots the daemon gave them.

use std::path::{Component, Path, PathBuf};

/// How an editor's command line takes a line number.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Goto {
    /// `cli -g file:line`.
    Flag,
    /// `cli file:line`.
    Suffix,
}

/// One editor Milagre knows, as `EDITORS` lists them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KnownEditor {
    pub id: &'static str,
    pub name: &'static str,
    pub app: &'static str,
    pub cli: &'static str,
    /// The command line tool inside the app bundle.
    pub bundle_cli: &'static str,
    pub goto: Goto,
}

pub const EDITORS: &[KnownEditor] = &[
    KnownEditor {
        id: "cursor",
        name: "Cursor",
        app: "Cursor.app",
        cli: "cursor",
        bundle_cli: "Contents/Resources/app/bin/cursor",
        goto: Goto::Flag,
    },
    KnownEditor {
        id: "vscode",
        name: "Visual Studio Code",
        app: "Visual Studio Code.app",
        cli: "code",
        bundle_cli: "Contents/Resources/app/bin/code",
        goto: Goto::Flag,
    },
    KnownEditor { id: "zed", name: "Zed", app: "Zed.app", cli: "zed", bundle_cli: "Contents/MacOS/cli", goto: Goto::Suffix },
    KnownEditor {
        id: "windsurf",
        name: "Windsurf",
        app: "Windsurf.app",
        cli: "windsurf",
        bundle_cli: "Contents/Resources/app/bin/windsurf",
        goto: Goto::Flag,
    },
    KnownEditor {
        id: "vscodium",
        name: "VSCodium",
        app: "VSCodium.app",
        cli: "codium",
        bundle_cli: "Contents/Resources/app/bin/codium",
        goto: Goto::Flag,
    },
    KnownEditor {
        id: "sublime",
        name: "Sublime Text",
        app: "Sublime Text.app",
        cli: "subl",
        bundle_cli: "Contents/SharedSupport/bin/subl",
        goto: Goto::Suffix,
    },
];

/// An editor found on this computer: its app bundle, its command line tool, or both.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DetectedEditor {
    pub id: &'static str,
    pub name: &'static str,
    pub app_path: Option<PathBuf>,
    pub cli: Option<PathBuf>,
    pub goto: Goto,
}

/// Where to look: the application folders and the `PATH` entries, in order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SearchPaths {
    pub app_dirs: Vec<PathBuf>,
    pub path: Vec<PathBuf>,
}

impl SearchPaths {
    /// `/Applications`, `~/Applications` and this process's `PATH`.
    pub fn system() -> Self {
        let mut app_dirs = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            app_dirs.push(PathBuf::from(home).join("Applications"));
        }
        let path = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
        Self { app_dirs, path }
    }

    fn which(&self, name: &str) -> Option<PathBuf> {
        self.path.iter().map(|dir| dir.join(name)).find(|candidate| is_executable(candidate))
    }
}

fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// `detectEditors`: the known editors installed here, in [`EDITORS`]' order.
pub fn detect_editors(paths: &SearchPaths) -> Vec<DetectedEditor> {
    EDITORS
        .iter()
        .filter_map(|editor| {
            let app_path = paths.app_dirs.iter().map(|dir| dir.join(editor.app)).find(|candidate| candidate.exists());
            let cli =
                paths.which(editor.cli).or_else(|| app_path.as_ref().map(|app| app.join(editor.bundle_cli)).filter(|cli| cli.exists()));
            (app_path.is_some() || cli.is_some()).then_some(DetectedEditor {
                id: editor.id,
                name: editor.name,
                app_path,
                cli,
                goto: editor.goto,
            })
        })
        .collect()
}

/// A program and its arguments.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenCommand {
    pub program: PathBuf,
    pub args: Vec<String>,
}

impl OpenCommand {
    fn new(program: impl Into<PathBuf>, args: impl IntoIterator<Item = String>) -> Self {
        Self { program: program.into(), args: args.into_iter().collect() }
    }
}

/// `openCommand`: the command that opens `target` in `editor`, at `line` when the editor's tool can and the target
/// is a file.
pub fn open_command(editor: &DetectedEditor, target: &Path, line: Option<u32>, is_directory: bool) -> Option<OpenCommand> {
    let target = target.to_string_lossy().into_owned();
    let line = line.filter(|line| *line > 0 && !is_directory);
    if let (Some(cli), Some(line)) = (&editor.cli, line) {
        let at = format!("{target}:{line}");
        let args = match editor.goto {
            Goto::Flag => vec!["-g".to_string(), at],
            Goto::Suffix => vec![at],
        };
        return Some(OpenCommand::new(cli, args));
    }
    if let Some(app) = &editor.app_path {
        return Some(OpenCommand::new("/usr/bin/open", ["-a".to_string(), app.to_string_lossy().into_owned(), target]));
    }
    editor.cli.as_ref().map(|cli| OpenCommand::new(cli, [target]))
}

/// What a resolved request points at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Resolved {
    pub target: PathBuf,
    pub is_directory: bool,
}

/// Why a path can't be opened, in the desktop's words.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpenError {
    NotFound,
    Outside,
    NoEditor,
    Gone,
    NotInChat,
    Failed(String),
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => f.write_str("File not found"),
            Self::Outside => f.write_str("That path is outside the project"),
            Self::NoEditor => f.write_str("No editor found"),
            Self::Gone => f.write_str("That file is no longer there."),
            Self::NotInChat => f.write_str("That file isn't in this Chat's folders."),
            Self::Failed(name) => write!(f, "Couldn't open {name}"),
        }
    }
}

fn within(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root).is_ok_and(|rest| rest.components().all(|c| matches!(c, Component::Normal(_))))
}

/// `resolveInside`: `requested` (relative to `root`, or absolute) after following links, when it stays inside `root`
/// or one of `owned` (a Link's other roots). No path is the root itself.
pub fn resolve_inside(root: &Path, requested: Option<&str>, owned: &[PathBuf]) -> Result<Resolved, (OpenError, bool)> {
    let real_root = std::fs::canonicalize(root).map_err(|_| (OpenError::NotFound, false))?;
    let Some(requested) = requested.filter(|r| !r.is_empty()) else {
        return Ok(Resolved { target: real_root, is_directory: true });
    };
    if requested.contains('\0') {
        return Err((OpenError::NotFound, false));
    }
    let lexical = lexical_join(&real_root, Path::new(requested));
    let real = match std::fs::canonicalize(&lexical) {
        Ok(real) => real,
        Err(_) if !within(&real_root, &lexical) && lexical != real_root => return Err((OpenError::Outside, false)),
        Err(_) => return Err((OpenError::NotFound, true)),
    };
    if real != real_root && !within(&real_root, &real) {
        let permitted =
            owned.iter().filter_map(|owned| std::fs::canonicalize(owned).ok()).any(|owned| real == owned || within(&owned, &real));
        if !permitted {
            return Err((OpenError::Outside, false));
        }
    }
    let is_directory = std::fs::metadata(&real).map(|m| m.is_dir()).unwrap_or(false);
    Ok(Resolved { target: real, is_directory })
}

/// `path.resolve(root, requested)`: joined and `.`/`..` folded without touching the disk.
fn lexical_join(root: &Path, requested: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in root.join(requested).components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

/// A request to open a file in an editor (`EditorRequest`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EditorRequest {
    pub root: PathBuf,
    pub path: Option<String>,
    pub line: Option<u32>,
    pub editor: Option<String>,
    /// Absolute paths to try, in order, when `path` is gone (a file the agent moved).
    pub fallbacks: Vec<String>,
}

const MAX_FALLBACKS: usize = 20;

/// `openInEditor` up to the command: the editor asked for (else the first found), the target, the command.
pub fn editor_command(request: &EditorRequest, editors: &[DetectedEditor], owned: &[PathBuf]) -> Result<OpenCommand, OpenError> {
    let editor =
        request.editor.as_deref().and_then(|id| editors.iter().find(|e| e.id == id)).or(editors.first()).ok_or(OpenError::NoEditor)?;
    let resolved = match resolve_inside(&request.root, request.path.as_deref(), owned) {
        Ok(resolved) => resolved,
        Err((error, missing)) => {
            let fallback = missing
                .then(|| {
                    request
                        .fallbacks
                        .iter()
                        .take(MAX_FALLBACKS)
                        .filter(|f| Path::new(f).is_absolute())
                        .find_map(|f| resolve_inside(&request.root, Some(f), owned).ok())
                })
                .flatten();
            fallback.ok_or(error)?
        }
    };
    open_command(editor, &resolved.target, request.line, resolved.is_directory).ok_or_else(|| OpenError::Failed(editor.name.to_string()))
}

/// `revealFile` up to the target: the file inside `root` to select in Finder.
pub fn reveal_target(root: &Path, file: &str) -> Result<PathBuf, OpenError> {
    let target = lexical_join(root, Path::new(file));
    if target == lexical_join(root, Path::new("")) || !within(&lexical_join(root, Path::new("")), &target) {
        return Err(OpenError::NotInChat);
    }
    if !target.exists() {
        return Err(OpenError::Gone);
    }
    Ok(target)
}

/// The terminal apps Milagre offers for "Open in Terminal", first found wins: the system's Terminal is always there.
pub const TERMINALS: &[(&str, &str)] =
    &[("ghostty", "Ghostty.app"), ("iterm", "iTerm.app"), ("warp", "Warp.app"), ("terminal", "Utilities/Terminal.app")];

/// The command that opens a terminal app in `folder`: `app` by id from [`TERMINALS`] when it is installed, else
/// Terminal.
pub fn terminal_command(folder: &Path, app: Option<&str>, paths: &SearchPaths) -> OpenCommand {
    let installed = |bundle: &str| {
        let system = Path::new("/System/Applications").join(bundle);
        paths.app_dirs.iter().map(|dir| dir.join(bundle)).chain([system]).find(|candidate| candidate.exists())
    };
    let chosen = app
        .and_then(|id| TERMINALS.iter().find(|(tid, _)| *tid == id))
        .and_then(|(_, bundle)| installed(bundle))
        .unwrap_or_else(|| PathBuf::from("/System/Applications/Utilities/Terminal.app"));
    OpenCommand::new("/usr/bin/open", ["-a".to_string(), chosen.to_string_lossy().into_owned(), folder.to_string_lossy().into_owned()])
}

/// Runs `command` detached; its exit is not waited on. In background mode nothing runs and `false` comes back.
pub fn spawn(command: &OpenCommand) -> bool {
    if super::background() {
        eprintln!("MILAGRE_BACKGROUND: skipped {} {}", command.program.display(), command.args.join(" "));
        return false;
    }
    std::process::Command::new(&command.program)
        .args(&command.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .is_ok()
}
