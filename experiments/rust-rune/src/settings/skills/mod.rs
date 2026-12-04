//! Settings › Skills (`SkillsSettings.tsx`, `skill-catalog.ts`): the skills the window's Project and the home folder
//! offer, filtered by search, scope and source, and one skill's SKILL.md.

#[cfg(test)]
mod tests;
mod view;

use rune::{TextEdit, Tx};
use serde_json::{Value, json};

use super::nav::Section;
use crate::app::State;
use crate::data::{LOCAL, Polled, poll_once};

pub use view::page;

/// `SKILL_SCOPES`: each scope and its label.
pub const SCOPES: [(&str, &str); 3] = [("workspace", "Project"), ("user", "User"), ("bundled", "Built-in")];
/// `SKILL_PROVIDERS`.
pub const PROVIDERS: [(&str, &str); 4] = [("claude", "Claude"), ("codex", "Codex"), ("agents", "Agents"), ("gemini", "Gemini")];
pub const INTRO: &str =
    "Skills from this Project and your home folder. When two share a name, the first one found wins and the / menu offers only that one.";
pub const NO_PROJECT: &str = "Open a project to see its skills.";
pub const EMPTY: &str = "No skills found. Create one in .claude/skills/<name>/SKILL.md.";
pub const NO_EDITOR: &str = "Install Cursor, VS Code, Zed or another editor";
/// How long Copy reads "Copied", in seconds (`SkillsSettings`'s 1500 ms).
pub const COPIED_FOR: f64 = 1.5;

/// `skillProviderLabel`: "milagre" is Milagre, an unknown source keeps its id.
pub fn provider_label(provider: &str) -> String {
    if provider == "milagre" {
        return "Milagre".into();
    }
    PROVIDERS.iter().find(|(id, _)| *id == provider).map_or_else(|| provider.to_string(), |(_, label)| label.to_string())
}

pub fn scope_label(scope: &str) -> &str {
    SCOPES.iter().find(|(id, _)| *id == scope).map_or(scope, |(_, label)| label)
}

/// "Overrides 1 other", "Overrides 2 others".
pub fn others(count: usize) -> String {
    format!("Overrides {count} other{}", if count == 1 { "" } else { "s" })
}

/// `skillBody`: SKILL.md without its frontmatter.
pub fn skill_body(content: &str) -> String {
    let rest = content.strip_prefix('\u{feff}').unwrap_or(content);
    let Some(after) = rest.strip_prefix("---\n").or_else(|| rest.strip_prefix("---\r\n")) else { return content.trim().into() };
    let mut offset = 0;
    for line in after.split_inclusive('\n') {
        offset += line.len();
        if line.trim_end_matches(['\r', '\n']) == "---" {
            return after[offset..].trim().into();
        }
    }
    content.trim().into()
}

/// `shortenHome`: `/Users/<name>` or `/home/<name>` at a word's start reads `~`.
pub fn shorten_home(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while !rest.is_empty() {
        let at_start = out.is_empty() || out.ends_with(char::is_whitespace);
        let home = ["/Users/", "/home/"].iter().find(|p| rest.starts_with(**p));
        if let (true, Some(prefix)) = (at_start, home) {
            let after = &rest[prefix.len()..];
            let end = after.find(|c: char| c == '/' || c.is_whitespace()).unwrap_or(after.len());
            if end > 0 {
                out.push('~');
                rest = &after[end..];
                continue;
            }
        }
        let c = rest.chars().next().unwrap_or_default();
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// One skill (`SkillOption`); a shadowed one names the path that wins over it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub path: String,
    pub scope: String,
    pub provider: String,
    pub shadowed_by: Option<String>,
}

impl Skill {
    fn of(value: &Value) -> Option<Skill> {
        let field = |k: &str| value.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        Some(Skill {
            name: value.get("name")?.as_str()?.to_string(),
            description: field("description"),
            path: field("path"),
            scope: field("scope"),
            provider: field("provider"),
            shadowed_by: value.get("shadowedBy").and_then(Value::as_str).map(str::to_string),
        })
    }
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// The window's Project: its computer and path.
    pub project: Option<(String, String)>,
    pub skills: Vec<Skill>,
    pub shadowed: Vec<Skill>,
    pub warnings: Vec<String>,
    pub query: TextEdit,
    /// The scope filter: 0 for all, else `SCOPES[n - 1]`.
    pub scope: usize,
    /// The source filter: 0 for all, else `PROVIDERS[n - 1]`.
    pub provider: usize,
    /// The skill open in detail, by path.
    pub selected: Option<String>,
    /// The open skill's SKILL.md, or why it couldn't be read.
    pub content: Option<Result<String, String>>,
    pub copied: bool,
    /// Why opening or showing the file failed (main's notice).
    pub notice: Option<String>,
}

impl Model {
    /// `filterSkills` then `groupSkills`: each scope with its matching skills, empty scopes left out.
    pub fn groups(&self) -> Vec<(&'static str, &'static str, Vec<&Skill>)> {
        let needle = self.query.text.trim().to_lowercase();
        let scope = self.scope.checked_sub(1).and_then(|i| SCOPES.get(i)).map(|(id, _)| *id);
        let provider = self.provider.checked_sub(1).and_then(|i| PROVIDERS.get(i)).map(|(id, _)| *id);
        let matching: Vec<&Skill> = self
            .skills
            .iter()
            .filter(|s| scope.is_none_or(|scope| s.scope == scope))
            .filter(|s| provider.is_none_or(|p| s.provider == p))
            .filter(|s| format!("{} {}", s.name, s.description).to_lowercase().contains(&needle))
            .collect();
        SCOPES
            .iter()
            .map(|(id, label)| (*id, *label, matching.iter().copied().filter(|s| s.scope == *id).collect::<Vec<_>>()))
            .filter(|(_, _, skills)| !skills.is_empty())
            .collect()
    }

    /// `shadowedBy`: the skills `skill` wins over.
    pub fn hidden_by(&self, skill: &Skill) -> Vec<&Skill> {
        self.shadowed.iter().filter(|s| s.shadowed_by.as_deref() == Some(skill.path.as_str())).collect()
    }

    pub fn selected(&self) -> Option<&Skill> {
        self.selected.as_ref().and_then(|path| self.skills.iter().find(|s| &s.path == path))
    }
}

fn list_of(answer: &Value, key: &str) -> Vec<Skill> {
    answer.get(key).and_then(Value::as_array).map(|list| list.iter().filter_map(Skill::of).collect()).unwrap_or_default()
}

/// Reads the page's data into the window's settings: the window's Project, its skills and the open skill's file.
pub fn load(s: &mut State) {
    let project = match poll_once(s.source.current_project()) {
        Polled::Ready(Ok(Some(open))) => Some((open.project.computer.to_string(), open.project.path.to_string())),
        _ => None,
    };
    let model = &mut s.settings.pages.skills;
    if model.project != project {
        *model = Model { project: project.clone(), ..Model::default() };
    }
    let Some((computer, path)) = project else { return };
    s.settings_request(LIST, &computer.clone(), "skills:list", json!([path.clone()]), move |s, answer| {
        let model = &mut s.settings.pages.skills;
        if model.project.as_ref() != Some(&(computer, path)) {
            return;
        }
        let answer = answer.unwrap_or(Value::Null);
        model.skills = list_of(&answer, "skills");
        model.shadowed = list_of(&answer, "shadowed");
        model.warnings = answer
            .get("warnings")
            .and_then(Value::as_array)
            .map(|w| w.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        if model.selected().is_none() {
            model.selected = None;
        }
        s.skills_read();
    });
}

/// The slot of the skills read, which reads "Reloading…" while it runs.
pub const LIST: &str = "skills/list";

impl State {
    /// Opens one skill's detail and reads its SKILL.md (`skills:read`).
    pub fn skills_open(&mut self, path: &str) {
        let model = &mut self.settings.pages.skills;
        model.selected = Some(path.to_string());
        model.copied = false;
        model.notice = None;
        self.skills_read();
    }

    /// Back to every skill.
    pub fn skills_back(&mut self) {
        let model = &mut self.settings.pages.skills;
        model.selected = None;
        model.content = None;
    }

    fn skills_read(&mut self) {
        let model = &self.settings.pages.skills;
        let (Some((computer, project)), Some(file)) = (model.project.clone(), model.selected.clone()) else {
            self.settings.pages.skills.content = None;
            return;
        };
        self.settings.pages.skills.content = None;
        let args = json!([project, file.clone()]);
        self.settings_request("skills/read", &computer, "skills:read", args, move |s, answer| {
            let model = &mut s.settings.pages.skills;
            if model.selected.as_deref() != Some(file.as_str()) {
                return;
            }
            model.content = Some(match answer {
                Ok(value) => Ok(value.as_str().unwrap_or_default().to_string()),
                Err(error) => Err(error.to_string()),
            });
        });
    }

    /// `checkSkillFile`: reads the Project's skills again and runs `then` when `file` is still one of them, else says
    /// it's gone.
    fn skills_still_there(&mut self, file: String, then: impl FnOnce(&mut State, String) + 'static) {
        let Some((computer, project)) = self.settings.pages.skills.project.clone() else { return };
        self.settings_request("skills/check", &computer, "skills:list", json!([project]), move |s, answer| {
            let answer = answer.unwrap_or(Value::Null);
            let there = list_of(&answer, "skills").iter().chain(list_of(&answer, "shadowed").iter()).any(|s| s.path == file);
            if there {
                then(s, file);
            } else {
                s.settings.pages.skills.notice = Some("That skill is no longer there. Reload the list.".into());
            }
        });
    }

    /// Opens the skill's file in the chosen editor (`skills:open`), on this computer.
    pub fn skills_open_in_editor(&mut self, file: &str) {
        self.skills_still_there(file.to_string(), |s, file| {
            use crate::platform::openers::{SearchPaths, detect_editors, open_command, spawn};
            let editors = detect_editors(&SearchPaths::system());
            let chosen = editors.iter().find(|e| *e.id == *s.settings.store.editor).or_else(|| editors.first());
            let path = std::path::Path::new(&file);
            let opened = chosen.and_then(|editor| open_command(editor, path, None, false)).is_some_and(|command| spawn(&command));
            if !opened {
                s.settings.pages.skills.notice = Some("Couldn't open the skill in an editor.".into());
            }
        });
    }

    /// Shows the skill's file in Finder (`skills:reveal`), on this computer.
    pub fn skills_reveal(&mut self, file: &str) {
        self.skills_still_there(file.to_string(), |s, file| {
            s.settings_effect(move |s, tx| {
                if let Err(error) = tx.reveal_path(&file) {
                    s.settings.pages.skills.notice = Some(error.to_string());
                }
            });
        });
    }

    /// Copies `/name` and reads "Copied" for a moment.
    pub fn skills_copy(&mut self, name: &str, tx: &mut Tx) {
        tx.copy(format!("/{name}"));
        self.settings.pages.skills.copied = true;
        self.timers.after("settings/skills/copied", COPIED_FOR, |s| s.settings.pages.skills.copied = false);
    }
}

/// Whether the window's Project is on this computer, where Open and Show in Finder work.
pub fn local(model: &Model) -> bool {
    model.project.as_ref().is_some_and(|(computer, _)| computer == LOCAL)
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::Skills));
    s.settings.query.focused = false;
}

/// One skill open, as its snapshot scene shows it.
pub fn scene_detail(s: &mut State) {
    scene(s);
    if let Some(path) = s.settings.pages.skills.skills.get(1).map(|skill| skill.path.clone()) {
        s.skills_open(&path);
    }
}
