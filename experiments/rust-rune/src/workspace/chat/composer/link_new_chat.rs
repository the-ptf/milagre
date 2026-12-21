//! A Link's own new Chat (#1492): the Link workspace with no Chat picked shows the same heading, ledge and tray as a
//! Project's. The heading names the Link and moves the draft to another Project or Link; the ledge lists the Link's
//! Projects; a send starts a Chat through `link:send`.

use crate::app::State;

use super::NewChat;

impl State {
    /// The new-Chat tray for the open Link, its prompt empty.
    pub fn composer_open_link_new_chat(&mut self) {
        let Some(opened) = self.link.open.as_ref().map(|link| link.opened.clone()) else { return };
        let tray = NewChat::for_link(self.source.as_ref(), &opened);
        self.composer.new_chat = Some(tray);
        self.composer.edit.focused = true;
        self.surfaces.close();
    }

    /// A pick in the heading while a Link's tray shows: a Project or another Link, the typed text going with it.
    pub fn composer_link_heading_pick(&mut self, i: usize) {
        let Some(tray) = &self.composer.new_chat else { return };
        let Some(link) = &tray.link else { return };
        let typed = self.composer.prompt();
        let current = link.id.clone();
        if i < tray.projects.len() {
            let (computer, path) = (tray.projects[i].computer.clone(), tray.projects[i].path.clone());
            self.leave_link();
            self.composer_open_new_chat();
            if let Some(tray) = &mut self.composer.new_chat
                && let Some(at) = tray.projects.iter().position(|p| p.computer == computer && p.path == path)
            {
                tray.project = at;
                tray.read_worktrees(self.source.as_ref());
            }
        } else if let Some((id, _, _)) = link.links.get(i - tray.projects.len()).cloned()
            && id != current
        {
            self.link.fresh = true;
            self.open_link_workspace(&id, None);
        } else {
            return;
        }
        self.composer_carry_text(&typed);
    }

    fn composer_carry_text(&mut self, typed: &str) {
        if typed.is_empty() || self.composer.new_chat.is_none() {
            return;
        }
        let (edit, known) = self.composer.edit_known();
        super::prompt::replace_all(edit, typed, known);
    }
}
