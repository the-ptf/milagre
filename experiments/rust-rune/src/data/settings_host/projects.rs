//! The fixture's answers to a Project page's daemon methods (`project-git:*`, `files-to-copy:*`, `worktree-setup:*`,
//! `project-validation:*`, `project:recent`, `project:set-hidden`, `project:set-icon`, `project:forget`), kept in
//! memory per Project in the daemon's shapes, so a write shows on the next read. A Project's `main-sync:*` lives
//! with the default it follows, in [`super::worktrees`].

use std::collections::{BTreeMap, BTreeSet};

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::settings::projects::branch_policy::{self, Policy};
use crate::settings::projects::validation;

/// The git-ignored files each fixture checkout holds, which Files to copy matches.
const IGNORED: &[&str] = &[
    ".env",
    ".env.local",
    ".env.test",
    "apps/desktop/.env.local",
    "apps/mobile/.env.local",
    "apps/site/.env.production",
    "config/local.json",
    "certs/dev.pem",
    "certs/dev-key.pem",
];

/// One Project's settings.
#[derive(Clone, Debug, Default)]
struct Project {
    git_local: Map<String, Value>,
    git_repository: Map<String, Value>,
    files: Vec<String>,
    worktree_include: Option<String>,
    setup: String,
    repo_setup: Option<String>,
    setup_note: Option<String>,
    validation: Value,
    icon: Option<String>,
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

fn seed() -> BTreeMap<String, Project> {
    let ade = Project {
        git_local: object(json!({ "template": "{username}/{ticket?}-{slug}", "username": "river" })),
        files: vec![".env*".into(), "apps/*/.env.local".into()],
        setup: "npm ci".into(),
        validation: json!({ "commands": [
            { "name": "Typecheck", "command": "npm run typecheck", "cwd": "" },
            { "name": "Lint", "command": "npm run lint", "cwd": "" },
            { "name": "Tests", "command": "npm test -- --only settings", "cwd": "packages/core" },
        ], "afterTask": true }),
        ..Project::default()
    };
    let gym = Project {
        setup_note: Some("Ignored .milagre/worktree.json: \"setup\" must be text.".into()),
        validation: json!({ "commands": [], "afterTask": false }),
        ..Project::default()
    };
    let site = Project {
        git_repository: object(json!({ "dashesOnly": true, "baseBranch": "develop" })),
        worktree_include: Some(".env.local\nconfig/local.json\n".into()),
        repo_setup: Some("pnpm install --frozen-lockfile".into()),
        validation: json!({ "commands": [], "afterTask": true }),
        ..Project::default()
    };
    BTreeMap::from([
        ("/fixture/milagre-ade".to_string(), ade),
        ("/fixture/happiergym".to_string(), gym),
        ("/fixture/site".to_string(), site),
        ("/fixture/scratch".to_string(), Project { validation: json!({ "commands": [], "afterTask": true }), ..Project::default() }),
    ])
}

/// The fixture's Projects' settings, by path.
#[derive(Debug)]
pub struct Host {
    projects: BTreeMap<String, Project>,
    hidden: BTreeMap<String, bool>,
    forgotten: BTreeSet<String>,
}

impl Default for Host {
    fn default() -> Host {
        Host { projects: seed(), hidden: BTreeMap::from([("/fixture/scratch".to_string(), true)]), forgotten: BTreeSet::new() }
    }
}

fn arg(args: &Value, at: usize) -> &Value {
    args.get(at).unwrap_or(&Value::Null)
}

fn segment(pattern: &[char], name: &[char]) -> bool {
    match (pattern.first(), name.first()) {
        (None, None) => true,
        (Some('*'), _) => segment(&pattern[1..], name) || (!name.is_empty() && name[0] != '/' && segment(pattern, &name[1..])),
        (Some('?'), Some(c)) if *c != '/' => segment(&pattern[1..], &name[1..]),
        (Some(p), Some(c)) if p == c => segment(&pattern[1..], &name[1..]),
        _ => false,
    }
}

fn glob(pattern: &str, path: &str) -> bool {
    if let Some(rest) = pattern.strip_prefix("**/") {
        return path.split('/').enumerate().any(|(i, _)| glob(rest, path.splitn(i + 1, '/').last().unwrap_or_default()));
    }
    let chars: Vec<char> = pattern.chars().collect();
    segment(&chars, &path.chars().collect::<Vec<_>>())
}

/// What `patterns` (`.gitignore` syntax) pick out of [`IGNORED`].
fn matches(patterns: &[String]) -> Vec<String> {
    IGNORED
        .iter()
        .filter(|file| {
            let mut hit = false;
            for line in patterns.iter().map(|p| p.trim()).filter(|p| !p.is_empty() && !p.starts_with('#')) {
                let (negate, line) = match line.strip_prefix('!') {
                    Some(rest) => (true, rest),
                    None => (false, line),
                };
                let found = match line.trim_end_matches('/').trim_start_matches('/') {
                    anchored if line.trim_end_matches('/').contains('/') => glob(anchored, file),
                    name => glob(name, file.rsplit('/').next().unwrap_or(file)),
                };
                if found {
                    hit = !negate;
                }
            }
            hit
        })
        .map(|file| file.to_string())
        .collect()
}

fn lines(text: &str) -> Vec<String> {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).map(str::to_string).collect()
}

impl Project {
    fn git(&self) -> Value {
        let mut effective = Policy::default().json();
        for (field, value) in self.git_local.iter().chain(&self.git_repository) {
            effective[field] = value.clone();
        }
        json!({ "effective": effective, "local": self.git_local, "repository": self.git_repository })
    }

    fn save_git(&mut self, value: &Value) -> anyhow::Result<Value> {
        let Some(fields) = value.as_object() else { return Err(anyhow!("Git branch settings must be an object.")) };
        let mut local = Map::new();
        for (field, value) in fields {
            let fallback = &Policy::default().json()[field.as_str()];
            match (fallback, value) {
                (Value::String(_), Value::String(text)) => local.insert(field.clone(), Value::String(text.trim().into())),
                (Value::Bool(_), Value::Bool(_)) => local.insert(field.clone(), value.clone()),
                (Value::Null, _) => continue,
                (Value::Bool(_), _) => return Err(anyhow!("Git branch setting {field} must be true or false.")),
                _ => return Err(anyhow!("Git branch setting {field} must be text.")),
            };
        }
        let mut effective = Policy::default().json();
        for (field, value) in local.iter().chain(&self.git_repository) {
            effective[field] = value.clone();
        }
        branch_policy::validate_branch_policy(&Policy::of(&effective)).map_err(|e| anyhow!(e))?;
        local.retain(|field, _| !self.git_repository.contains_key(field));
        self.git_local = local;
        Ok(self.git())
    }

    fn files(&self, patterns: &[String]) -> Value {
        let (source, chosen) = match &self.worktree_include {
            Some(text) => ("worktreeinclude", lines(text)),
            None if patterns.is_empty() => ("default", vec![".env*".to_string()]),
            None => ("setting", patterns.to_vec()),
        };
        json!({ "filesToCopy": self.files, "source": source, "worktreeInclude": self.worktree_include, "matches": matches(&chosen) })
    }

    fn setup(&self) -> Value {
        let (source, command) = match (&self.repo_setup, self.setup.is_empty()) {
            (Some(command), _) => ("repo", Value::String(command.clone())),
            (None, false) => ("setting", Value::String(self.setup.clone())),
            (None, true) => ("none", Value::Null),
        };
        let mut answer = json!({ "setupCommand": self.setup, "source": source, "command": command });
        if let Some(note) = &self.setup_note {
            answer["note"] = Value::String(note.clone());
        }
        answer
    }
}

fn texts(value: &Value) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(|v| v.as_str().map(str::to_string)).collect()
}

impl Host {
    fn project(&mut self, args: &Value) -> anyhow::Result<&mut Project> {
        let path = arg(args, 0).as_str().unwrap_or_default();
        if self.forgotten.contains(path) {
            return Err(anyhow!("This computer has no Project at {path}."));
        }
        self.projects.get_mut(path).ok_or_else(|| anyhow!("This computer has no Project at {path}."))
    }

    fn recent(&self) -> Value {
        let list: Vec<Value> = self
            .projects
            .keys()
            .filter(|path| !self.forgotten.contains(*path))
            .map(|path| json!({ "path": path, "hidden": self.hidden.get(path).copied().unwrap_or(false) }))
            .collect();
        Value::Array(list)
    }

    fn answer(&mut self, method: &str, args: &Value) -> anyhow::Result<Value> {
        match method {
            "project:recent" => Ok(self.recent()),
            "project:set-hidden" => {
                self.project(args)?;
                let path = arg(args, 0).as_str().unwrap_or_default().to_string();
                self.hidden.insert(path, arg(args, 1).as_bool().unwrap_or(false));
                Ok(self.recent())
            }
            "project:forget" => {
                self.project(args)?;
                self.forgotten.insert(arg(args, 0).as_str().unwrap_or_default().to_string());
                Ok(Value::Null)
            }
            "project:set-icon" => {
                let project = self.project(args)?;
                project.icon = arg(args, 1).as_str().map(str::to_string);
                Ok(project.icon.clone().map_or(Value::Null, Value::String))
            }
            "project-git:read" => Ok(self.project(args)?.git()),
            "project-git:save" => self.project(args)?.save_git(arg(args, 1)),
            "files-to-copy:read" => {
                let project = self.project(args)?;
                let saved = project.files.clone();
                Ok(project.files(&saved))
            }
            "files-to-copy:preview" => {
                let patterns = texts(arg(args, 1));
                Ok(self.project(args)?.files(&patterns))
            }
            "files-to-copy:save" => {
                let patterns = texts(arg(args, 1));
                let project = self.project(args)?;
                project.files = patterns.clone();
                Ok(project.files(&patterns))
            }
            "worktree-setup:read" => Ok(self.project(args)?.setup()),
            "worktree-setup:save" => {
                let command = arg(args, 1).as_str().unwrap_or_default().trim().to_string();
                let project = self.project(args)?;
                project.setup = command;
                Ok(project.setup())
            }
            "project-validation:read" => Ok(self.project(args)?.validation.clone()),
            "project-validation:save" => {
                let value = validation::normalize(arg(args, 1)).map_err(|e| anyhow!(e))?;
                let project = self.project(args)?;
                project.validation = value.clone();
                Ok(value)
            }
            _ => unreachable!(),
        }
    }
}

const METHODS: &[&str] = &[
    "project:recent",
    "project:set-hidden",
    "project:forget",
    "project:set-icon",
    "project-git:read",
    "project-git:save",
    "files-to-copy:read",
    "files-to-copy:preview",
    "files-to-copy:save",
    "worktree-setup:read",
    "worktree-setup:save",
    "project-validation:read",
    "project-validation:save",
];

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        METHODS.contains(&method).then(|| self.answer(method, args))
    }
}

#[cfg(test)]
mod tests {
    use super::matches;

    #[test]
    fn files_to_copy_matches_as_gitignore_does() {
        let found = matches(&[".env*".into()]);
        assert_eq!(found.len(), 6, "{found:?}");
        assert_eq!(matches(&["apps/*/.env.local".into()]), vec!["apps/desktop/.env.local", "apps/mobile/.env.local"]);
        assert_eq!(matches(&["*.pem".into(), "!dev-key.pem".into()]), vec!["certs/dev.pem"]);
        assert_eq!(matches(&["/config/local.json".into()]), vec!["config/local.json"]);
        assert!(matches(&["# nothing".into()]).is_empty());
    }
}
