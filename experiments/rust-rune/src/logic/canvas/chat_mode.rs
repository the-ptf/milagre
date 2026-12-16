//! The Chat mode of a Link between two Worktrees (`packages/shared/src/chat-links.mjs`): whether it may share one
//! Chat, the dialog's words and the switches it offers.

use crate::data::{CanvasLink, CanvasProject, ChatMode, LinkEnd};

pub const SHARED: &str = "Shared Chat";
pub const SEPARATE: &str = "Separate Chats";
pub const SHARE_DETAIL: &str = "One agent will edit both existing Worktrees, with one permission setting starting in Ask. Their branches and files stay in place. Existing Chats become read-only. All Chats must be idle. End their Heartbeats, including Babysit PR, first.";
pub const SEPARATE_DETAIL: &str = "Keep the shared conversation read-only and start new separate Chats in the same Worktrees. Each Chat has its own permissions. Files and branches stay in place.";
pub const UNFINISHED: &str = "This switch is unfinished. Finish switching before sending another message.";

/// `sharedChatEligibility`: why the Link can't share one Chat, or `None` when it can.
pub fn shared_chat_eligibility(link: &CanvasLink, projects: &[CanvasProject]) -> Option<&'static str> {
    let (Some(_), Some(_)) = (&link.a.worktree_path, &link.b.worktree_path) else {
        return Some("Choose a Link between two Worktrees.");
    };
    if link.a.project_id == link.b.project_id {
        return Some("Shared Chat needs Worktrees from different Projects.");
    }
    for end in [&link.a, &link.b] {
        let Some(project) = projects.iter().find(|project| project.id == end.project_id) else {
            return Some("A linked Project is unavailable.");
        };
        if end.worktree_path.as_deref() == Some(project.path.as_ref()) {
            return Some("Create isolated Worktrees first. Main checkouts keep separate Chats.");
        }
    }
    None
}

/// `chatModeLabel`.
pub fn chat_mode_label(link: &CanvasLink) -> &'static str {
    match link.transition {
        Some(ChatMode::Shared) => "Switching to shared Chat",
        Some(ChatMode::Separate) => "Switching to separate Chats",
        None if link.shared_chat.is_some() => SHARED,
        None => SEPARATE,
    }
}

/// `chatModeActions`: the dialog's switches, each a mode and its button's words.
pub fn chat_mode_actions(link: &CanvasLink, projects: &[CanvasProject]) -> Vec<(ChatMode, &'static str)> {
    if let Some(mode) = link.transition {
        let mut actions = vec![(mode, "Finish switching")];
        if mode == ChatMode::Shared {
            actions.push((ChatMode::Separate, "Return to separate Chats"));
        }
        return actions;
    }
    if link.shared_chat.is_some() {
        return vec![(ChatMode::Separate, "Use separate Chats")];
    }
    if shared_chat_eligibility(link, projects).is_some() { Vec::new() } else { vec![(ChatMode::Shared, "Use shared Chat")] }
}

/// `chatModeEndLabel`: "Project / branch".
pub fn chat_mode_end_label(end: &LinkEnd, projects: &[CanvasProject], branch: Option<&str>) -> String {
    let project =
        projects.iter().find(|project| project.id == end.project_id).map_or("Unavailable Project", |project| project.name.as_ref());
    let folder = end.worktree_path.as_deref().and_then(|path| path.rsplit(['/', '\\']).next()).filter(|name| !name.is_empty());
    format!("{project} / {}", branch.filter(|branch| !branch.is_empty()).or(folder).unwrap_or("Worktree"))
}
