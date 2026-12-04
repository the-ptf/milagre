//! The pages whose data this window does not read yet (Models, Accounts, Usage, Skills, Connectors, Secrets,
//! Browser, Worktrees, Phone & sharing, This Mac, a computer, a Project): the title, a line saying so, and the rows
//! search knows on that page, so a hit lands somewhere.

use rune::{El, col};

use super::Target;
use super::nav::Section;
use super::rows::{group, note, page_title, setting, value};
use super::search::rows_of;
use crate::app::State;
use crate::theme::Look;

fn what(section: Section) -> &'static str {
    match section {
        Section::Models => "Each provider's models, effort and context.",
        Section::Accounts => "The accounts each provider signs in with.",
        Section::Usage => "Plan limits and token use per provider.",
        Section::Skills => "Skills each Project and agent can use.",
        Section::Mcp => "Connectors agents reach through MCP.",
        Section::Secrets => "Secrets and logins agents may use.",
        Section::Browser => "The browser agents drive and its sign-ins.",
        Section::Worktrees => "Where Worktrees live and what gets copied into them.",
        Section::Devices => "Your phone, pairing and sharing.",
        Section::ThisMac => "This Mac's name, resources and what Milagre uses.",
        Section::Computer => "A paired computer's name, state and resources.",
        Section::Project => "A Project's setup command, instructions and branches.",
        _ => "",
    }
}

fn title(s: &State, section: Section) -> String {
    match (&s.settings.target, section) {
        (Target::Computer(id), Section::Computer) => {
            s.settings_computers().into_iter().find(|(c, _, _)| c == id).map_or_else(|| "Computer".to_string(), |(_, name, _)| name)
        }
        (Target::Project(path), Section::Project) => {
            s.settings_projects().into_iter().find(|p| &*p.path == path).map_or_else(|| "Project".to_string(), |p| p.name.to_string())
        }
        _ => section.title().to_string(),
    }
}

pub fn page(s: &State, look: Look, section: Section) -> El {
    let rows: Vec<El> = rows_of(section)
        .filter(|entry| entry.group.is_some())
        .map(|entry| setting(look, s, &entry.title, entry.description.as_deref(), value(look, "—")))
        .collect();
    let mut page = col()
        .w_full()
        .child(page_title(look, &title(s, section)))
        .child(note(look, &format!("{} This page is not in this window yet.", what(section))).mt(8.0).key("settings/stub"));
    if !rows.is_empty() {
        page = page.child(group(look, s, None, None, rows));
    }
    page
}
