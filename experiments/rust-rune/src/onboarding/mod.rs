//! First launch (`Onboarding.tsx`, `OnboardingIntro.tsx`): the Dawn intro on a computer that never opened a
//! Project, then the Agent and Project steps, and the first Chat's starters once a Project opens.

mod act;
mod agent;
mod intro;
mod project;
pub mod scenes;
mod sky;
pub mod starters;
#[cfg(test)]
mod tests;

use std::path::PathBuf;

use rune::{Cx, El, TextEdit, Tx};

use crate::app::State;
use crate::data::{DataSource, LOCAL, NewProject, OpenProject, Polled, poll_once};
use crate::theme::Look;
use crate::workspace::panel::changes::load::Read;

pub use agent::{AgentRow, AgentState, PROVIDERS, agent_rows};
pub use intro::key as intro_key;

/// The file that says the intro played, beside the window state (`milagre.onboardingIntroSeen`).
pub const INTRO_SEEN_FILE: &str = "onboarding-intro-seen";
/// `MILAGRE_RUNE_FIXTURE=first-launch` opens the fixture with no Project, on onboarding.
pub const FIXTURE_VAR: &str = "MILAGRE_RUNE_FIXTURE";
/// What the window says about this computer.
pub const THIS_COMPUTER: &str = if cfg!(target_os = "macos") { "this Mac" } else { "this computer" };
/// Where Start from scratch makes its folder.
pub const CODE_FOLDER: &str = if cfg!(target_os = "windows") { "~\\Code" } else { "~/Code" };

/// The step on screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Step {
    #[default]
    Agent,
    Project,
}

/// Clone a repository or Start from scratch, while its field is open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FormKind {
    Clone,
    Create,
}

#[derive(Clone, Debug)]
pub struct Form {
    pub kind: FormKind,
    pub value: TextEdit,
}

/// First launch's state.
#[derive(Debug, Default)]
pub struct Onboarding {
    /// No Project is open: the window shows onboarding instead of the workspace.
    pub active: bool,
    /// The intro is on screen.
    pub intro: bool,
    /// The steps came in behind the intro, so they rise in.
    pub intro_shown: bool,
    pub step: Step,
    pub form: Option<Form>,
    pub error: Option<String>,
    /// The agent whose install command was just copied.
    pub copied: Option<&'static str>,
    /// The agent whose Install, Update or Sign in is waiting on the host.
    pub working: Option<&'static str>,
    pub rows: Vec<AgentRow>,
    /// Where [`INTRO_SEEN_FILE`] lives; `None` keeps it in memory.
    pub seen_file: Option<PathBuf>,
    /// The Project the first Chat's starters name, until one is picked or a message goes.
    pub first_chat: Option<String>,
    /// The intro drawn where it comes to rest, without motion (snapshots and tests).
    pub still: bool,
    /// The Project the host is opening (from the folder in `Some`), cloning or making.
    pub making: Option<(Option<PathBuf>, Read<OpenProject>)>,
    /// The last `accounts:list` (or sign-in answer): which account signs in and whether it is signing in now.
    pub accounts: Option<serde_json::Value>,
}

impl Onboarding {
    /// Onboarding for `source`: on when it has no current Project, the intro too when no Project was ever opened.
    pub fn read(source: &dyn DataSource) -> Onboarding {
        let active = matches!(poll_once(source.current_project()), Polled::Ready(Ok(None)));
        if !active {
            return Onboarding::default();
        }
        let first_launch = matches!(poll_once(source.recent_projects(LOCAL.into())), Polled::Ready(Ok(projects)) if projects.is_empty());
        let usage = match poll_once(source.cached_usage(LOCAL.into())) {
            Polled::Ready(Ok(usage)) => Some(usage),
            _ => None,
        };
        Onboarding { active, intro: first_launch, intro_shown: first_launch, rows: agent_rows(usage.as_ref()), ..Onboarding::default() }
    }

    /// The window's state folder is known: an intro that already played doesn't play again.
    pub fn remember_in(&mut self, file: PathBuf) {
        if file.exists() {
            self.intro = false;
            self.intro_shown = false;
        }
        self.seen_file = Some(file);
    }

    /// The intro playing over the Agent step, as a first launch shows it.
    pub fn first_launch(rows: Vec<AgentRow>) -> Onboarding {
        Onboarding { active: true, intro: true, intro_shown: true, rows, ..Onboarding::default() }
    }

    /// The ready agent the Continue button names.
    pub fn ready(&self) -> Option<&AgentRow> {
        self.rows.iter().find(|row| row.state == AgentState::Ready)
    }
}

/// `firstChatStarters`: what the first Chat in `name` offers to do.
pub fn first_chat_starters(name: &str) -> [(&'static str, String, String); 3] {
    [
        (
            "explain",
            format!("Explain how {name} is put together"),
            format!("Explain how {name} is put together: its main parts, how they connect, and where to start reading."),
        ),
        ("bug", "Find a bug and fix it".into(), "Look through this project for a real bug, explain it, and fix it.".into()),
        (
            "tests",
            "Add tests for the most recent change".into(),
            "Find the most recent change in this project and add tests that cover it.".into(),
        ),
    ]
}

/// `homePath`: `/Users/name/…` as `~/…`.
pub fn home_path(folder: &str) -> String {
    for root in ["/Users/", "/home/"] {
        if let Some(rest) = folder.strip_prefix(root) {
            return match rest.find('/') {
                Some(at) => format!("~{}", &rest[at..]),
                None => "~".into(),
            };
        }
    }
    folder.to_string()
}

impl State {
    /// The splash gives way: the first snapshot landed, so onboarding decides again from what it holds (the intro's
    /// file kept), and the sidebar and the composer read the Projects that came with it.
    pub fn boot_done(&mut self) {
        self.boot.waiting = false;
        let seen = self.onboarding.seen_file.take();
        *self.onboarding = Onboarding::read(self.source.as_ref());
        if let Some(file) = seen {
            self.onboarding.remember_in(file);
        }
        self.sidebar_read_again();
        self.reload_composer();
    }

    /// Begin, Skip, Enter or Escape on the intro: it remembers it played and fades to the Agent step.
    pub fn onboarding_begin(&mut self) {
        if !self.onboarding.intro {
            return;
        }
        self.onboarding.intro = false;
        if let Some(file) = &self.onboarding.seen_file
            && let Err(error) = std::fs::write(file, "1")
        {
            eprintln!("onboarding: {error}");
        }
    }

    pub fn onboarding_step(&mut self, step: Step) {
        self.onboarding.step = step;
        self.onboarding.error = None;
        self.onboarding.form = None;
    }

    /// Skip: a Chat without a Project.
    pub fn onboarding_skip(&mut self, tx: &mut Tx) {
        self.onboarding.active = false;
        self.composer_new_chat(tx);
    }

    /// A folder chosen in Open folder: the host opens it, onboarding ends and the first Chat offers its starters.
    pub fn onboarding_open(&mut self, folder: PathBuf) {
        if self.onboarding.making.is_some() {
            return;
        }
        let path = folder.to_string_lossy().into_owned();
        let mut read = Read::default();
        read.start(self.source.open_project(LOCAL.into(), path.into()));
        self.onboarding.error = None;
        self.onboarding.making = Some((Some(folder), read));
        self.onboarding_land();
    }

    /// Clone or Create in the Project step's field.
    pub fn onboarding_submit(&mut self) {
        let Some(form) = &self.onboarding.form else { return };
        let value = form.value.text.trim().to_string();
        if value.is_empty() {
            return;
        }
        if self.onboarding.making.is_some() {
            return;
        }
        let how = match form.kind {
            FormKind::Clone => NewProject::Clone { url: value, parent: None },
            FormKind::Create => NewProject::Create { name: value },
        };
        let mut read = Read::default();
        read.start(self.source.new_project(LOCAL.into(), how));
        self.onboarding.error = None;
        self.onboarding.making = Some((None, read));
        self.onboarding_land();
    }

    /// Lands the Project the host made: onboarding ends on its first Chat, or the step says why it couldn't.
    pub fn onboarding_land(&mut self) -> bool {
        let Some((_, read)) = self.onboarding.making.as_mut() else { return false };
        read.land();
        if read.loading() {
            return false;
        }
        let Some((folder, read)) = self.onboarding.making.take() else { return false };
        match (read.ok(), read.error()) {
            (Some(opened), _) => {
                self.onboarding.active = false;
                self.onboarding.first_chat = Some(opened.project.name.to_string());
                self.host.project_folders.push(folder.unwrap_or_else(|| PathBuf::from(opened.project.path.as_ref())));
                self.composer_open_new_chat();
            }
            (None, error) if folder.is_some() => self.onboarding.error = Some(error.unwrap_or("the host didn't answer.").to_owned()),
            (None, error) => {
                let value = self.onboarding.form.as_ref().map(|form| form.value.text.trim().to_owned()).unwrap_or_default();
                self.onboarding.error = Some(format!("Couldn't open {value}: {}", error.unwrap_or("the host didn't answer.")));
            }
        }
        true
    }

    /// Copy command on an agent people install themselves.
    pub fn onboarding_copy(&mut self, provider: &'static str, command: &str, tx: &mut Tx) {
        crate::platform::clipboard::copy_rich_text(tx, command, None);
        self.onboarding.copied = Some(provider);
    }

    /// Reads the agents again (the window came back to the front, or an account changed).
    pub fn onboarding_reload(&mut self) {
        let usage = match poll_once(self.source.cached_usage(LOCAL.into())) {
            Polled::Ready(Ok(usage)) => Some(usage),
            _ => None,
        };
        let mut rows = agent_rows(usage.as_ref());
        if let Some(accounts) = &self.onboarding.accounts {
            agent::apply_accounts(&mut rows, accounts);
        }
        self.onboarding.rows = rows;
        self.onboarding_follow_sign_in();
    }
}

/// The window while onboarding is on: the steps over the faint sky, and the intro on top on a first launch.
pub fn view(s: &State, look: Look, _cx: &mut Cx<State>) -> El {
    let steps = if s.onboarding.step == Step::Agent { agent::view(s, look) } else { project::view(s, look) };
    rune::el()
        .key("onboarding")
        .role("main")
        .label("Onboarding")
        .w_full()
        .h_full()
        .fill(look.t.page)
        .child(sky::view(look, s.onboarding.step, s.window()))
        .child(sky::steps_column(s, look, steps))
        .children(s.onboarding.intro.then(|| intro::view(s.window(), s.onboarding.still)))
}
