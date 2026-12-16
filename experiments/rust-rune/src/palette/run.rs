//! What the palette's surface commands do (`app-commands.ts`' `run`s that open a page, a picker or a form, or type
//! into the Chat's prompt).

use rune::Tx;

use super::commands::Action;
use crate::app::State;
use crate::data::LOCAL;
use crate::workspace::chat::composer::{INPUT, prompt};
use crate::workspace::chat::pills::Panel;

/// `REPORT_BUG_PROMPT`.
pub const REPORT_BUG_PROMPT: &str = "Report a Milagre bug: ";
const AGENT_DRAFT: &str = "pills/agents/draft";

/// `withReportPrompt`: the bug report's opening in front of the draft, once.
pub fn with_report_prompt(draft: &str) -> String {
    if draft.starts_with(REPORT_BUG_PROMPT) {
        return draft.to_owned();
    }
    let rest = draft.trim_start();
    if draft.trim().is_empty() { REPORT_BUG_PROMPT.to_owned() } else { format!("{REPORT_BUG_PROMPT}{rest}") }
}

/// What `/btw` makes of the draft: the command in front, unless it is there.
pub fn with_side_question(draft: &str) -> String {
    if draft.trim().starts_with("/btw") { draft.to_owned() } else { format!("/btw {draft}") }
}

fn triage_build() -> String {
    let platform = if cfg!(target_os = "macos") { "MacIntel" } else { std::env::consts::OS };
    format!("Milagre desktop {} on {platform}", env!("CARGO_PKG_VERSION"))
}

fn chat_id_of(key: &str) -> String {
    let (scope, id) = key.rsplit_once('#').unwrap_or((key, ""));
    let path = scope.split_once('|').map_or(scope, |(_, path)| path);
    format!("{path}#{id}")
}

impl State {
    fn palette_show_chat(&mut self, key: &str) {
        if self.open.as_deref() != Some(key) {
            self.open_chat(key);
        }
    }

    /// The prompt holding `source`, caret at its end and focused.
    pub fn palette_type_prompt(&mut self, source: &str, tx: &mut Tx) {
        let mut edit = prompt::edit_from(source, self.composer.known());
        let end = edit.text.len();
        edit.anchor = end;
        edit.focus = end;
        edit.focused = true;
        self.composer.edit = edit;
        self.composer_changed();
        tx.focus(INPUT, true);
    }

    fn palette_triage(&mut self) {
        self.settings_request("palette/triage", LOCAL, "triage:prepare", serde_json::json!([triage_build()]), |s, answer| match answer {
            Ok(answer) => {
                let text = answer["prompt"].as_str().unwrap_or_default().to_owned();
                s.settings_effect(move |s, tx| {
                    s.composer_new_chat(tx);
                    s.composer_new_chat_computer(LOCAL);
                    s.palette_type_prompt(&text, tx);
                });
            }
            Err(error) => {
                let words = format!("Couldn't start triage: {error}");
                s.settings_effect(move |s, tx| s.notify(words, tx));
            }
        });
    }

    fn palette_validation(&mut self, key: &str) {
        let computer = crate::data::ScopeKey(key.rsplit_once('#').map_or(key, |(scope, _)| scope).into()).computer().to_owned();
        let args = serde_json::json!([{ "chatId": chat_id_of(key) }]);
        self.settings_request(format!("palette/validation/{key}"), &computer, "validation:run", args, |s, answer| {
            if let Err(error) = answer {
                let words = format!("Couldn't run validation: {error}");
                s.settings_effect(move |s, tx| s.notify(words, tx));
            }
        });
    }

    /// The surface commands; `false` for an action this file doesn't run.
    pub(super) fn palette_surface(&mut self, action: &Action, tx: &mut Tx) -> bool {
        match action {
            Action::GithubIssue => self.dialogs_github_issues(tx),
            Action::Routines => self.open_routines(),
            Action::PullRequests => self.open_pull_requests(),
            Action::Triage => self.palette_triage(),
            Action::DesignLibrary => self.designs_page_toggle(),
            Action::AgentStart(key, mode) => {
                self.palette_show_chat(key);
                let pills = &mut self.chat_column.pills;
                pills.open = Some(Panel::Agents);
                pills.start_menu = false;
                pills.start = Some(*mode);
                tx.focus(AGENT_DRAFT, true);
            }
            Action::SideQuestion(key) => {
                self.palette_show_chat(key);
                self.composer_btw_ask("");
                let draft = with_side_question(&self.composer.prompt());
                self.palette_type_prompt(&draft, tx);
            }
            Action::AttachDocument(key) => {
                self.palette_show_chat(key);
                self.documents_open(None, tx);
            }
            Action::Validation(key) => self.palette_validation(key),
            Action::LinkIssue(key) => self.dialogs_link_issue(key, tx),
            Action::UnlinkIssue(key) => self.dialogs_unlink_issue(key),
            Action::ReportBug(key) => {
                self.palette_show_chat(key);
                let draft = with_report_prompt(&self.composer.prompt());
                self.palette_type_prompt(&draft, tx);
            }
            _ => return false,
        }
        true
    }
}
