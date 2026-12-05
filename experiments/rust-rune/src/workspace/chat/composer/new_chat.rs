//! The new Chat (`NewChatHeading.tsx`, `ChatComposer.tsx` `NewChatHeader`): "Start building in [Project ▾]" centred
//! over the tray, and the tray: the composer and a row of trigger chips in one `inset` box at DESIGN.md's tray
//! radius of 20. The chips are Run on (the computer, when there is more than one) and Isolation (This checkout or New
//! Worktree); the provider and model are the composer's own chip. Sending starts the Chat through
//! [`crate::data::DataSource::start_chat`].

use std::sync::Arc;

use rune::{El, col, row, text};

use super::editor;
use super::menu_view::{Tray, tray};
use crate::app::State;
use crate::data::{ComputerId, DataSource, Isolation, LOCAL, ProjectKind};
use crate::icons;
use crate::theme::Look;
use crate::theme::typography::TEXT_17;
use crate::ui::chip::Chip;
use crate::ui::overlay::menu::{Choice, action, menu, select};
use crate::ui::overlay::{Access, Layer, Spot};

/// DESIGN.md "Radius": the desktop new-Chat tray is 20.
pub const TRAY_RADIUS: f32 = 20.0;
pub(super) const TRAY_PAD: f32 = 6.0;
const HEADING_GAP: f32 = 24.0;
pub const PROJECT: &str = "new-chat/project";
pub const COMPUTER: &str = "new-chat/computer";
pub const ISOLATION: &str = "new-chat/isolation";

/// A Project the new Chat can start in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewChatProject {
    pub computer: ComputerId,
    pub path: Arc<str>,
    pub name: Arc<str>,
}

/// The tray's choices.
#[derive(Clone, Debug, PartialEq)]
pub struct NewChat {
    pub projects: Vec<NewChatProject>,
    pub project: usize,
    /// Every computer with a Project: id, name and whether it is online.
    pub computers: Vec<(ComputerId, String, bool)>,
    pub isolation: Isolation,
    /// The GitHub issue Start from a GitHub issue picked, which the next send carries.
    pub issue: Option<crate::data::GithubIssueStart>,
}

pub fn isolation_label(isolation: Isolation) -> &'static str {
    match isolation {
        Isolation::Local => "This checkout",
        Isolation::Worktree => "New Worktree",
    }
}

impl NewChat {
    /// The Projects of every computer `source` reaches, the open Chat's Project chosen when it is one of them.
    pub fn load(source: &dyn DataSource, current: Option<(&str, &str)>) -> NewChat {
        let snapshot = super::ready_now(source.computers()).and_then(Result::ok).unwrap_or_default();
        let mut projects = Vec::new();
        let mut computers = Vec::new();
        for computer in snapshot.ids() {
            let found = super::ready_now(source.recent_projects(computer.clone())).and_then(Result::ok).unwrap_or_default();
            let found: Vec<NewChatProject> = found
                .into_iter()
                .filter(|project| !project.hidden && project.kind == ProjectKind::Project)
                .map(|project| NewChatProject { computer: computer.clone(), path: project.path, name: project.name })
                .collect();
            if !found.is_empty() {
                computers.push((computer.clone(), snapshot.name_of(&computer).to_string(), !snapshot.is_offline(&computer)));
            }
            projects.extend(found);
        }
        let project = current
            .and_then(|(computer, path)| projects.iter().position(|project| &*project.computer == computer && &*project.path == path))
            .unwrap_or(0);
        NewChat { projects, project, computers, isolation: Isolation::Local, issue: None }
    }

    pub fn chosen(&self) -> Option<&NewChatProject> {
        self.projects.get(self.project)
    }

    pub fn computer(&self) -> &str {
        self.chosen().map_or(LOCAL, |project| &project.computer)
    }

    /// Runs the new Chat on another computer: its first Project.
    pub fn choose_computer(&mut self, computer: &str) {
        if let Some(at) = self.projects.iter().position(|project| &*project.computer == computer) {
            self.project = at;
        }
    }

    fn computer_name(&self) -> String {
        let id = self.computer();
        self.computers.iter().find(|(known, _, _)| &**known == id).map_or_else(|| id.to_owned(), |(_, name, _)| name.clone())
    }
}

fn heading(s: &State, tray: &NewChat, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let names: Vec<String> = tray
        .projects
        .iter()
        .map(|project| {
            let computer = tray.computers.iter().find(|(id, _, _)| *id == project.computer).map_or("", |(_, name, _)| name.as_str());
            format!("{}\u{1f}{computer}", project.name)
        })
        .collect();
    let choices: Vec<Choice> = names
        .iter()
        .map(|name| {
            let (label, group) = name.split_once('\u{1f}').unwrap_or((name, ""));
            Choice { group: (tray.computers.len() > 1).then_some(group), label }
        })
        .collect();
    let spot = Spot::of(&s.surfaces, PROJECT, "Project");
    let picker = select(
        look,
        spot,
        &choices,
        tray.project,
        |s: &mut State| &mut s.surfaces,
        |s: &mut State, i, _| s.composer_new_chat_project(i),
        layer,
    );
    row().key("new-chat/heading").gap(10.0).center_y().child(text("Start building in").font(look.ui(TEXT_17)).color(t.ink)).child(picker)
}

fn chips(s: &State, tray: &NewChat, look: Look, layer: &mut Layer) -> El {
    let access: Access<State> = |s: &mut State| &mut s.surfaces;
    let computer = (tray.computers.len() > 1).then(|| {
        let spot = Spot::of(&s.surfaces, COMPUTER, "Run on");
        let trigger = Chip::new(format!("{COMPUTER}-chip"), format!("Run on {}", tray.computer_name()))
            .icon(&icons::COMPUTER)
            .menu(spot.open)
            .build(look);
        let computers = tray.computers.clone();
        let current = tray.computer().to_owned();
        menu(
            look,
            spot,
            trigger,
            move |m| {
                computers.iter().fold(m, |m, (id, name, online)| {
                    let on = **id == *current;
                    let id = id.clone();
                    let item = action(name, access, move |s: &mut State, _| s.composer_new_chat_computer(&id))
                        .checked(on)
                        .description(if *online { "Online" } else { "Offline" });
                    m.item(item)
                })
            },
            access,
            layer,
        )
    });
    let spot = Spot::of(&s.surfaces, ISOLATION, "Isolation");
    let isolation = tray.isolation;
    let trigger = Chip::new(format!("{ISOLATION}-chip"), isolation_label(isolation)).icon(&icons::FOLDER_GIT).menu(spot.open).build(look);
    let isolation = menu(
        look,
        spot,
        trigger,
        move |m| {
            [Isolation::Local, Isolation::Worktree].into_iter().fold(m, |m, choice| {
                let item = action(isolation_label(choice), access, move |s: &mut State, _| {
                    if let Some(tray) = &mut s.composer.new_chat {
                        tray.isolation = choice;
                    }
                })
                .checked(choice == isolation)
                .description(match choice {
                    Isolation::Local => "Work in the selected checkout",
                    Isolation::Worktree => "Start a new branch in its own Worktree",
                });
                m.item(item)
            })
        },
        access,
        layer,
    );
    row().key("new-chat/chips").gap(4.0).px(4.0).children(computer).child(isolation)
}

/// The heading and tray, centred in the card.
pub fn view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    let t = look.t;
    let Some(new_chat) = &s.composer.new_chat else { return col() };
    col()
        .key("new-chat")
        .grow(1.0)
        .w_full()
        .items_center()
        .justify_center()
        .gap(HEADING_GAP)
        .px(24.0)
        .child(heading(s, new_chat, look, layer))
        .children(crate::onboarding::starters::view(s, look).map(|starters| starters.max_w(column)))
        .child(
            col().w_full().max_w(column).children(tray(s, look, Tray::Centered)).child(
                col()
                    .key("new-chat/tray")
                    .role("group")
                    .label("New Chat")
                    .w_full()
                    .padding(TRAY_PAD)
                    .gap(6.0)
                    .radius(TRAY_RADIUS)
                    .border(1.0, t.line)
                    .fill(t.inset)
                    .child(editor::card(s, look, layer))
                    .child(chips(s, new_chat, look, layer)),
            ),
        )
}
