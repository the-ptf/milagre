//! The Project page's New worktrees group (`FilesToCopy` and `SetupCommand` in `settings/ProjectSettings.tsx`,
//! `lib/files-to-copy.ts`): the ignored files each new Worktree gets and the command it runs first.

use rune::{El, TextEdit, col, text};
use serde_json::{Value, json};

use super::Model;
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::rows::{group, row_key};
use crate::settings::worktrees::parts::{Field, field};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_LG;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};

pub const FILES_LABEL: &str = "Files to copy";
pub const DEFAULT_FILES: &str = ".env*";
pub const SETUP_LABEL: &str = "Setup command";
const SETUP_HINT: &str = "Runs once in each new Worktree before the agent starts, e.g. npm ci.";
const FILES_LOCKED: &str = ".worktreeinclude in the repo wins. Edit that file to change what is copied.";
const SETUP_LOCKED: &str = ".milagre/worktree.json in the repo wins. Edit its \"setup\" to change the command.";

fn files_hint() -> String {
    format!(
        "Git-ignored files copied from the main checkout into each new worktree, such as env files. One pattern per line, .gitignore syntax. Leave empty for {DEFAULT_FILES}."
    )
}

/// `parsePatterns`: one pattern per line, trimmed, empty lines dropped.
pub fn parse_patterns(text: &str) -> Vec<String> {
    text.lines().map(str::trim).filter(|line| !line.is_empty()).map(str::to_string).collect()
}

/// `previewSentence`: the files the patterns match, the first six by name.
pub fn preview_sentence(matches: &[String]) -> String {
    const SHOWN: usize = 6;
    if matches.is_empty() {
        return "Matches no files.".into();
    }
    let names = matches.iter().take(SHOWN).cloned().collect::<Vec<_>>().join(", ");
    let more = if matches.len() > SHOWN { format!(" and {} more", matches.len() - SHOWN) } else { String::new() };
    format!("Matches {} {}: {names}{more}", matches.len(), if matches.len() == 1 { "file" } else { "files" })
}

/// Files to copy: the patterns as typed and what the host last matched.
#[derive(Clone, Debug, Default)]
pub struct Files {
    pub text: TextEdit,
    pub found: Option<Value>,
    pub load_error: Option<String>,
    pub save_error: Option<String>,
    sent: String,
}

impl Files {
    pub fn read(answer: anyhow::Result<Value>) -> Files {
        match answer {
            Ok(found) => {
                let text = found["filesToCopy"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n");
                Files { text: TextEdit::new(text.clone()), sent: text, found: Some(found), ..Files::default() }
            }
            Err(error) => Files { load_error: Some(error.to_string()), ..Files::default() },
        }
    }

    fn locked(&self) -> bool {
        self.found.as_ref().is_some_and(|f| f["source"] == "worktreeinclude")
    }
}

/// Setup command: the command as typed and the one that applies.
#[derive(Clone, Debug, Default)]
pub struct Setup {
    pub text: TextEdit,
    pub resolved: Option<Value>,
    pub error: Option<String>,
    sent: String,
}

impl Setup {
    pub fn read(answer: anyhow::Result<Value>) -> Setup {
        match answer {
            Ok(resolved) => {
                let text = resolved["setupCommand"].as_str().unwrap_or_default().to_string();
                Setup { text: TextEdit::new(text.clone()), sent: text, resolved: Some(resolved), ..Setup::default() }
            }
            Err(error) => Setup { error: Some(format!("Couldn't read the setup command: {error}")), ..Setup::default() },
        }
    }

    fn locked(&self) -> bool {
        self.resolved.as_ref().is_some_and(|r| r["source"] == "repo")
    }
}

fn page(s: &mut State) -> &mut Model {
    &mut s.settings.pages.projects
}

impl State {
    /// A keystroke in Files to copy: shows what the patterns match once typing pauses 300 ms and saves them at 600.
    pub fn files_typed(&mut self) {
        self.timers.after("settings/project/files-preview", super::PREVIEW_AFTER, State::files_preview);
        self.timers.after("settings/project/files-save", super::SAVE_AFTER, State::files_commit);
    }

    /// What the patterns as typed match, without saving them.
    pub fn files_preview(&mut self) {
        let model = page(self);
        if model.files.found.is_none() {
            return;
        }
        let path = model.path.clone();
        let patterns = parse_patterns(&model.files.text.text);
        self.files_request("files/preview", &path, "files-to-copy:preview", patterns, |files, answer| {
            if let Ok(found) = answer {
                files.found = Some(found);
            }
        });
    }

    /// Calls `method` with the Project's patterns and hands the answer to Files to copy, unless the page moved to
    /// another Project meanwhile.
    fn files_request(
        &mut self,
        slot: &str,
        path: &str,
        method: &str,
        patterns: Vec<String>,
        then: impl FnOnce(&mut Files, anyhow::Result<Value>) + 'static,
    ) {
        let shown = path.to_string();
        self.settings_request(slot, LOCAL, method, json!([path, patterns]), move |s, answer| {
            if page(s).path == shown {
                then(&mut page(s).files, answer);
            }
        });
    }

    /// A keystroke in Setup command: saves it once typing pauses.
    pub fn setup_typed(&mut self) {
        self.timers.after("settings/project/setup-save", super::SAVE_AFTER, State::setup_commit);
    }

    /// Saves the patterns when they changed, then shows what they match.
    pub fn files_commit(&mut self) {
        let model = page(self);
        let text = model.files.text.text.clone();
        if model.files.found.is_none() || text == model.files.sent {
            return;
        }
        let path = model.path.clone();
        let patterns = parse_patterns(&text);
        page(self).files.sent = text;
        self.files_request("files/save", &path, "files-to-copy:save", patterns.clone(), |files, answer| {
            files.save_error = answer.err().map(|e| e.to_string());
        });
        self.files_request("files/preview", &path, "files-to-copy:preview", patterns, |files, answer| {
            if let Ok(found) = answer {
                files.found = Some(found);
            }
        });
    }

    /// Saves the setup command when it changed.
    pub fn setup_commit(&mut self) {
        let model = page(self);
        let text = model.setup.text.text.clone();
        if model.setup.resolved.is_none() || text == model.setup.sent {
            return;
        }
        let path = model.path.clone();
        page(self).setup.sent = text.clone();
        self.settings_request("setup/save", LOCAL, "worktree-setup:save", json!([path.clone(), text]), move |s, answer| {
            if page(s).path != path {
                return;
            }
            let setup = &mut page(s).setup;
            match answer {
                Ok(resolved) => {
                    setup.resolved = Some(resolved);
                    setup.error = None;
                }
                Err(error) => setup.error = Some(format!("Couldn't save: {error}")),
            }
        });
    }
}

fn label(look: Look, title: &str, hint: &str) -> El {
    let t = look.t;
    col()
        .w_full()
        .gap(2.0)
        .child(text(title.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(text(hint.to_string()).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap())
}

fn line(look: Look, key: &str, words: String, red: bool, ink2: bool) -> El {
    let t = look.t;
    let color = if red {
        t.red_ink
    } else if ink2 {
        t.ink2
    } else {
        t.ink3
    };
    let line = text(words).key(key.to_string()).font(look.ui(TEXT_12)).color(color).w_full().wrap();
    if red { line.role("alert") } else { line }
}

fn files_view(look: Look, files: &Files) -> El {
    let locked = files.locked();
    let shown = match (&files.found, locked) {
        (Some(found), true) => TextEdit::new(found["worktreeInclude"].as_str().unwrap_or_default()),
        _ => files.text.clone(),
    };
    let spec = Field {
        key: "settings/project/files",
        label: FILES_LABEL,
        placeholder: DEFAULT_FILES,
        mono: true,
        rows: Some(5),
        locked: locked || files.found.is_none(),
        line: Some(19.5),
        plain: true,
        on_type: Some(State::files_typed),
        ..Field::default()
    };
    let mut block = col()
        .key(row_key(FILES_LABEL))
        .role("group")
        .label(FILES_LABEL)
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(8.0)
        .child(label(look, FILES_LABEL, &files_hint()))
        .child(field(look, spec, &shown, |s: &mut State| &mut s.settings.pages.projects.files.text, State::files_commit));
    if locked {
        block = block.child(line(look, "settings/project/files-locked", FILES_LOCKED.into(), false, true));
    }
    block = block.child(match (&files.load_error, &files.found) {
        (Some(error), _) => line(look, "settings/project/files-error", format!("Couldn't read this project's files: {error}"), true, false),
        (None, Some(found)) => {
            let matches: Vec<String> =
                found["matches"].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(str::to_string)).collect();
            line(look, "settings/project/files-preview", preview_sentence(&matches), false, false).role("status")
        }
        (None, None) => line(look, "settings/project/files-preview", "Checking…".into(), false, false).role("status"),
    });
    if let Some(error) = &files.save_error {
        block = block.child(line(look, "settings/project/files-save-error", format!("Couldn't save: {error}"), true, false));
    }
    block
}

fn setup_view(look: Look, setup: &Setup) -> El {
    let locked = setup.locked();
    let shown = match (&setup.resolved, locked) {
        (Some(resolved), true) => TextEdit::new(resolved["command"].as_str().unwrap_or_default()),
        _ => setup.text.clone(),
    };
    let spec = Field {
        key: "settings/project/setup",
        label: SETUP_LABEL,
        placeholder: if locked { "Nothing runs" } else { "npm ci" },
        mono: true,
        locked: locked || (setup.resolved.is_none() && setup.error.is_none()),
        height: Some(CONTROL_LG),
        plain: true,
        on_type: Some(State::setup_typed),
        ..Field::default()
    };
    let mut block = col()
        .key(row_key(SETUP_LABEL))
        .role("group")
        .label(SETUP_LABEL)
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(8.0)
        .child(label(look, SETUP_LABEL, SETUP_HINT))
        .child(field(look, spec, &shown, |s: &mut State| &mut s.settings.pages.projects.setup.text, State::setup_commit));
    if locked {
        block = block.child(line(look, "settings/project/setup-locked", SETUP_LOCKED.into(), false, true));
    }
    if let Some(note) = setup.resolved.as_ref().and_then(|r| r["note"].as_str()) {
        block = block.child(line(look, "settings/project/setup-note", note.to_string(), true, false));
    }
    if let Some(error) = &setup.error {
        block = block.child(line(look, "settings/project/setup-error", error.clone(), true, false));
    }
    block
}

/// The New worktrees group.
pub fn view(look: Look, s: &State) -> El {
    let model = &s.settings.pages.projects;
    group(look, s, Some("New worktrees"), None, vec![files_view(look, &model.files), setup_view(look, &model.setup)])
}
