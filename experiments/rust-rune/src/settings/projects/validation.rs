//! The Project page's Validation group (`settings/ProjectValidationSettings.tsx`, `packages/shared/src/validation.mjs`):
//! the commands Milagre runs to prove a task's code, and whether they run after each task.

use rune::{El, TextEdit, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::Model;
use crate::app::State;
use crate::data::LOCAL;
use crate::icons;
use crate::settings::rows::{check, group};
use crate::settings::worktrees::parts::{Field, field};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_XS;
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};

pub const TITLE: &str = "Validation";
pub const COMMANDS_LABEL: &str = "Commands";
pub const COMMANDS_HINT: &str = "Milagre runs these in the Chat's Worktree, one after another, and records each exit code and log. They are saved on this computer, outside the repository, so an agent can't change what checks its work.";
pub const AFTER_TASK_LABEL: &str = "Run after each task that changes files";
pub const AFTER_TASK_HINT: &str = "Follows the Chat's permission mode: Full and Auto run at once, Ask waits until you press Run.";
pub const ADD: &str = "Add command";

/// `VALIDATION_LIMITS`.
pub const MAX_COMMANDS: usize = 12;
const MAX_NAME: usize = 60;
const MAX_COMMAND: usize = 2000;
const MAX_CWD: usize = 300;

fn clip(value: &Value, max: usize) -> String {
    value.as_str().map(|s| s.trim().chars().take(max).collect()).unwrap_or_default()
}

fn folder(value: &Value) -> Result<String, String> {
    let raw = clip(value, MAX_CWD).replace('\\', "/");
    let mut folder = raw.as_str();
    while let Some(rest) = folder.strip_prefix("./") {
        folder = rest;
    }
    let folder = folder.trim_end_matches('/');
    if folder.is_empty() || folder == "." {
        return Ok(String::new());
    }
    let drive = folder.as_bytes().get(1) == Some(&b':') && folder.as_bytes()[0].is_ascii_alphabetic();
    if folder.starts_with('/') || drive || folder.split('/').any(|part| part == "..") {
        return Err("A folder must be inside the Worktree, like packages/core.".into());
    }
    Ok(folder.to_string())
}

/// `normalizeValidationSettings`: commands with text, trimmed and capped, each named after its first word when
/// unnamed.
pub fn normalize(value: &Value) -> Result<Value, String> {
    let mut commands = Vec::new();
    for item in value["commands"].as_array().into_iter().flatten() {
        let command = clip(&item["command"], MAX_COMMAND);
        let cwd = folder(&item["cwd"])?;
        if command.is_empty() {
            continue;
        }
        let mut name = clip(&item["name"], MAX_NAME);
        if name.is_empty() {
            name = command.split_whitespace().next().unwrap_or_default().to_string();
        }
        commands.push(json!({ "name": name, "command": command, "cwd": cwd }));
    }
    commands.truncate(MAX_COMMANDS);
    Ok(json!({ "commands": commands, "afterTask": value["afterTask"] != false }))
}

/// One command's three fields.
#[derive(Clone, Debug, Default)]
pub struct Command {
    pub name: TextEdit,
    pub command: TextEdit,
    pub cwd: TextEdit,
}

impl Command {
    fn of(value: &Value) -> Command {
        let text = |field: &str| TextEdit::new(value[field].as_str().unwrap_or_default());
        Command { name: text("name"), command: text("command"), cwd: text("cwd") }
    }
}

/// What the group shows: the draft, once read.
#[derive(Clone, Debug, Default)]
pub struct Validation {
    pub loaded: bool,
    pub commands: Vec<Command>,
    pub after_task: bool,
    pub error: String,
    /// The value last sent, so leaving a field unchanged sends nothing.
    pub sent: Value,
    /// What typing lands in when its row went away.
    pub spare: TextEdit,
}

impl Validation {
    pub fn read(answer: anyhow::Result<Value>) -> Validation {
        match answer {
            Ok(value) => {
                let mut commands: Vec<Command> = value["commands"].as_array().into_iter().flatten().map(Command::of).collect();
                if commands.is_empty() {
                    commands.push(Command::default());
                }
                let mut read = Validation { loaded: true, commands, after_task: value["afterTask"] != false, ..Validation::default() };
                read.sent = read.value();
                read
            }
            Err(error) => Validation { error: format!("Couldn't read validation commands: {error}"), ..Validation::default() },
        }
    }

    /// The draft as the host saves it.
    pub fn value(&self) -> Value {
        let commands: Vec<Value> =
            self.commands.iter().map(|c| json!({ "name": c.name.text, "command": c.command.text, "cwd": c.cwd.text })).collect();
        json!({ "commands": commands, "afterTask": self.after_task })
    }
}

#[derive(Clone, Copy)]
enum Part {
    Name,
    Command,
    Cwd,
}

fn page(s: &mut State) -> &mut Model {
    &mut s.settings.pages.projects
}

fn cell(s: &mut State, at: usize, part: Part) -> &mut TextEdit {
    let validation = &mut page(s).validation;
    match validation.commands.get_mut(at) {
        Some(command) => match part {
            Part::Name => &mut command.name,
            Part::Command => &mut command.command,
            Part::Cwd => &mut command.cwd,
        },
        None => &mut validation.spare,
    }
}

impl State {
    /// A keystroke in a command's name, command or folder: saved once typing pauses.
    pub fn validation_typed(&mut self) {
        self.timers.after("settings/project/validation-save", super::SAVE_AFTER, State::validation_commit);
    }

    /// Saves the draft when it changed since the last save.
    pub fn validation_commit(&mut self) {
        let model = page(self);
        if !model.validation.loaded {
            return;
        }
        let value = model.validation.value();
        if value == model.validation.sent {
            return;
        }
        let path = model.path.clone();
        page(self).validation.sent = value.clone();
        let shown = path.clone();
        self.settings_request("project/validation-save", LOCAL, "project-validation:save", json!([path, value]), move |s, answer| {
            if page(s).path == shown {
                page(s).validation.error = match answer {
                    Ok(_) => String::new(),
                    Err(error) => format!("Couldn't save: {error}"),
                };
            }
        });
    }

    pub fn validation_add(&mut self) {
        let validation = &mut page(self).validation;
        if validation.commands.len() < MAX_COMMANDS {
            validation.commands.push(Command::default());
        }
        self.validation_commit();
    }

    pub fn validation_remove(&mut self, at: usize) {
        let validation = &mut page(self).validation;
        if at < validation.commands.len() {
            validation.commands.remove(at);
        }
        if validation.commands.is_empty() {
            validation.commands.push(Command::default());
        }
        self.validation_commit();
    }

    pub fn validation_after_task(&mut self, on: bool) {
        page(self).validation.after_task = on;
        self.validation_commit();
    }
}

const NAME_W: f32 = 132.0;
const CWD_W: f32 = 120.0;

fn columns(name: El, command: El, cwd: El, last: El) -> El {
    row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(name.w(NAME_W))
        .child(command.grow(1.0).min_w(0.0))
        .child(cwd.w(CWD_W))
        .child(last.w(CONTROL_XS))
}

fn command_row(look: Look, at: usize, command: &Command) -> El {
    let key = |part: &str| format!("settings/project/validation/{part}/{at}");
    let input = |part: Part, name: &str, label: &str, placeholder: &str, mono: bool, max: usize, edit: &TextEdit| {
        let key = key(name);
        let spec =
            Field { key: &key, label, placeholder, mono, max_len: Some(max), on_type: Some(State::validation_typed), ..Field::default() };
        field(look, spec, edit, move |s: &mut State| cell(s, at, part), State::validation_commit)
    };
    let remove = crate::ui::icon_button(look, &key("remove"), &icons::CANCEL_01, "Remove command", CONTROL_XS)
        .on_press(move |s: &mut State| s.validation_remove(at));
    columns(
        input(Part::Name, "name", &format!("Name {}", at + 1), "Tests", false, MAX_NAME, &command.name),
        input(Part::Command, "command", &format!("Command {}", at + 1), "npm test", true, MAX_COMMAND, &command.command),
        input(Part::Cwd, "cwd", &format!("Folder {}", at + 1), ".", true, MAX_CWD, &command.cwd),
        remove,
    )
}

/// The Validation group.
pub fn view(look: Look, s: &State) -> El {
    let t = look.t;
    let validation = &s.settings.pages.projects.validation;
    let mut commands = col()
        .key(crate::settings::rows::row_key(COMMANDS_LABEL))
        .role("group")
        .label(COMMANDS_LABEL)
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(8.0)
        .child(
            col()
                .w_full()
                .gap(2.0)
                .child(text(COMMANDS_LABEL).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(COMMANDS_HINT).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
        );
    if validation.loaded {
        let head = |words: &str| text(words.to_string()).font(look.ui(TEXT_11)).color(t.ink3);
        commands = commands.child(columns(head("Name"), head("Command"), head("Folder"), el()));
        for (at, command) in validation.commands.iter().enumerate() {
            commands = commands.child(command_row(look, at, command));
        }
        if validation.commands.len() < MAX_COMMANDS {
            let add = Button::new("settings/project/validation/add", ADD)
                .variant(Variant::Quiet)
                .size(Size::Sm)
                .icon(&icons::ADD_01)
                .on_press(|s: &mut State, _: &mut Tx| s.validation_add())
                .build(look);
            commands = commands.child(row().ml(-8.0).child(add));
        }
    }
    if !validation.error.is_empty() {
        commands = commands.child(text(validation.error.clone()).font(look.ui(TEXT_12)).color(t.red_ink).role("alert").w_full().wrap());
    }
    let after = check(look, s, AFTER_TASK_LABEL, Some(AFTER_TASK_HINT), !validation.loaded || validation.after_task, |s, on| {
        if s.settings.pages.projects.validation.loaded {
            s.validation_after_task(on);
        }
    });
    group(look, s, Some(TITLE), None, vec![commands, after])
}
