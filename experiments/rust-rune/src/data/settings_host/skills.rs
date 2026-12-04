//! The fixture's answers to Skills' daemon methods (`skills:list`, `skills:read`), kept in memory.

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;

const HOME: &str = "/Users/you";

fn skill(name: &str, description: &str, path: &str, scope: &str, provider: &str) -> Value {
    json!({ "name": name, "description": description, "path": path, "scope": scope, "provider": provider })
}

#[derive(Debug, Default)]
pub struct Host {}

impl Host {
    fn catalog(project: &str) -> Value {
        let here = |name: &str| format!("{project}/.claude/skills/{name}/SKILL.md");
        let home = |dir: &str, name: &str| format!("{HOME}/.{dir}/skills/{name}/SKILL.md");
        let release = here("release");
        json!({
            "skills": [
                skill("verify-milagre", "Launch a dev copy of Milagre to see a change in the real app, then stop it.", &here("verify-milagre"), "workspace", "claude"),
                skill("release", "Cut a beta or stable release: version, notes, tags and the update feeds.", &release, "workspace", "claude"),
                skill("pr-screenshots", "Capture before and after screenshots and upload them to the pull request.", &format!("{project}/.codex/skills/pr-screenshots/SKILL.md"), "workspace", "codex"),
                skill("simslim", "Boot iOS simulators slim and verify them before installing or driving anything.", &home("claude", "simslim"), "user", "claude"),
                skill("humanizer", "Remove signs of machine-written text from prose before it goes out.", &home("claude", "humanizer"), "user", "claude"),
                skill("tldr", "Shorten a long reply to its main points.", &home("agents", "tldr"), "user", "agents"),
                skill("milagre", "Milagre's own tools: Designs, the Browser panel, simulators and Subchats.", "/Applications/Milagre.app/Contents/Resources/skills/milagre/SKILL.md", "bundled", "milagre"),
            ],
            "shadowed": [
                {
                    "name": "release", "description": "Release steps from your home folder.", "path": home("claude", "release"),
                    "scope": "user", "provider": "claude", "shadowedBy": release,
                },
            ],
            "warnings": [format!("{HOME}/.claude/skills/drafts/SKILL.md: no description in its frontmatter, so the / menu leaves it out.")],
        })
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let project = args.get(0).and_then(Value::as_str).unwrap_or_default();
        match method {
            "skills:list" => Some(Ok(Host::catalog(project))),
            "skills:read" => {
                let file = args.get(1).and_then(Value::as_str).unwrap_or_default();
                let catalog = Host::catalog(project);
                let all = catalog["skills"].as_array().into_iter().chain(catalog["shadowed"].as_array()).flatten();
                let Some(found) = all.into_iter().find(|s| s["path"] == file) else {
                    return Some(Err(anyhow!("ENOENT: no such file or directory, open '{file}'")));
                };
                let name = found["name"].as_str().unwrap_or_default();
                let description = found["description"].as_str().unwrap_or_default();
                Some(Ok(json!(format!(
                    "---\nname: {name}\ndescription: {description}\n---\n\n# {name}\n\n{description}\n\n## Steps\n\n1. Read the request and the files it names.\n2. Run `npm run typecheck` before you report.\n3. Say what changed and what you checked.\n"
                ))))
            }
            _ => None,
        }
    }
}
