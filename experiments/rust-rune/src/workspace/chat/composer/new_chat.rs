//! The new Chat (`NewChatHeading.tsx`, `NewChatHeader.tsx`): "Start building in [Project ⌄]" centred over the
//! composer, and a row of trigger chips on the ledge tucked behind the composer's top ([`super::ledge`]). The chips
//! are the computer, Isolation (This checkout or New Worktree) and the branch (the checkout, or the branch a new
//! Worktree starts from); the provider and model are the composer's own chip. The block sits in the middle of the
//! window as main's does, the strip over it not counted. Sending starts the Chat through
//! [`crate::data::DataSource::start_chat`].

use std::sync::Arc;

use rune::{El, Tx, col, row, text};

use super::editor;
use super::menu_view::{Tray, tray};
use crate::app::State;
use crate::data::{ComputerId, DataSource, Isolation, LOCAL, ProjectKind, ScopeKey, WorktreeId};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_17, weight};
use crate::ui::chip::Chip;
use crate::ui::overlay::menu::{Choice, action, icon_action, menu, select_with};
use crate::ui::overlay::{Access, Layer, Spot};

/// The composer wrap's `p-1.5` under the composer.
const WRAP_PAD: f32 = 6.0;
/// The chips row: `px-2.5`, `gap-1` and `mb-1`.
const CHIPS_INSET: f32 = 10.0;
const CHIPS_GAP: f32 = 4.0;
/// The heading's `pb-6` and the composer wrap's `p-1.5` between it and the ledge.
const HEADING_GAP: f32 = 30.0;
/// The heading's `pb-10` instead of `pb-6` while the update notice shows, which keeps its pill clear of the heading.
const UPDATE_PILL_ROOM: f32 = 16.0;
/// The heading's `gap-1.5`, the Project button's `h-8 px-2 gap-1` and its name's `max-w-[300px]`.
const HEADING_ITEMS: f32 = 6.0;
const PROJECT_HEIGHT: f32 = 32.0;
const PROJECT_NAME_MAX: f32 = 300.0;
/// The Project picker's `w-[300px]`.
const PROJECT_MENU_WIDTH: f32 = 300.0;
/// The window's foot the block centres against: the pane's `pb-3`.
const PANE_BOTTOM: f32 = 12.0;
pub const PROJECT: &str = "new-chat/project";
pub const COMPUTER: &str = "new-chat/computer";
pub const ISOLATION: &str = "new-chat/isolation";
pub const BRANCH: &str = "new-chat/branch";

/// A Project the new Chat can start in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewChatProject {
    pub computer: ComputerId,
    pub path: Arc<str>,
    pub name: Arc<str>,
}

/// The Link a new Chat starts in: its name, its Projects' names and the named Links the heading offers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewChatLink {
    pub id: String,
    pub name: String,
    pub projects: Vec<String>,
    pub links: Vec<(String, String, usize)>,
}

/// The tray's choices.
#[derive(Clone, Debug, PartialEq)]
pub struct NewChat {
    /// Set when the Chat starts in a Link: the heading names it and the tray lists its Projects.
    pub link: Option<NewChatLink>,
    pub projects: Vec<NewChatProject>,
    pub project: usize,
    /// Every computer with a Project: id, name and whether it is online.
    pub computers: Vec<(ComputerId, String, bool)>,
    pub isolation: Isolation,
    /// The GitHub issue Start from a GitHub issue picked, which the next send carries.
    pub issue: Option<crate::data::GithubIssueStart>,
    /// The chosen Project's checkouts: id and branch, its own folder's first.
    pub worktrees: Vec<(WorktreeId, String)>,
    /// The checkout This checkout works in.
    pub worktree: Option<WorktreeId>,
}

pub fn isolation_label(isolation: Isolation) -> &'static str {
    match isolation {
        Isolation::Local => "This checkout",
        Isolation::Worktree => "New Worktree",
    }
}

fn isolation_icon(isolation: Isolation) -> &'static rune::Icon {
    match isolation {
        Isolation::Local => &icons::FOLDER_01,
        Isolation::Worktree => &icons::GIT_FORK,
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
        let mut tray = NewChat {
            link: None,
            projects,
            project,
            computers,
            isolation: Isolation::Local,
            issue: None,
            worktrees: Vec::new(),
            worktree: None,
        };
        tray.read_worktrees(source);
        tray
    }

    /// The tray for the Link `opened`: the Link's name in the heading, its Projects on the ledge.
    pub fn for_link(source: &dyn DataSource, opened: &crate::data::OpenLink) -> NewChat {
        let mut tray = NewChat::load(source, None);
        let links = super::ready_now(source.named_links()).and_then(Result::ok).unwrap_or_default();
        tray.link = Some(NewChatLink {
            id: opened.link.id.clone(),
            name: opened.link.name.clone(),
            projects: opened.projects.iter().map(|project| project.name.to_string()).collect(),
            links: links
                .into_iter()
                .filter(|link| !link.hidden)
                .map(|link| {
                    let count = link.project_ids.len();
                    (link.id, link.name, count)
                })
                .collect(),
        });
        tray
    }

    /// The chosen Project's checkouts, its own folder's chosen.
    pub fn read_worktrees(&mut self, source: &dyn DataSource) {
        let Some(project) = self.chosen() else {
            self.worktrees.clear();
            self.worktree = None;
            return;
        };
        let path = project.path.clone();
        let scope = ScopeKey::project(&project.computer, &project.path);
        let state = super::ready_now(source.read_state(scope)).and_then(Result::ok).map(|read| read.state);
        let mut found: Vec<(WorktreeId, String, bool)> = state
            .iter()
            .flat_map(|state| state.worktrees.values())
            .map(|worktree| (worktree.id, worktree.name.to_string(), worktree.path == path))
            .collect();
        found.sort_by_key(|(_, _, own)| !own);
        self.worktree = found.first().map(|(id, _, _)| *id);
        self.worktrees = found.into_iter().map(|(id, name, _)| (id, name)).collect();
    }

    /// The branch chip's words: the checkout's branch, or for a new Worktree the branch it starts from (the
    /// Project's own folder's).
    pub fn branch(&self) -> Option<&str> {
        let own = self.worktrees.first().map(|(_, name)| name.as_str());
        match self.isolation {
            Isolation::Local => self.worktrees.iter().find(|(id, _)| Some(*id) == self.worktree).map(|(_, name)| name.as_str()).or(own),
            Isolation::Worktree => own,
        }
    }

    /// The checkout the send names: the picked one, for This checkout.
    pub fn checkout(&self) -> Option<WorktreeId> {
        self.worktree.filter(|_| self.isolation == Isolation::Local)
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
    let link = tray.link.as_ref();
    let names: Vec<String> = tray
        .projects
        .iter()
        .map(|project| {
            let computer = tray.computers.iter().find(|(id, _, _)| *id == project.computer).map_or("", |(_, name, _)| name.as_str());
            format!("{}\u{1f}{computer}", project.name)
        })
        .collect();
    let counted: Vec<String> = link
        .into_iter()
        .flat_map(|link| link.links.iter())
        .map(|(_, name, count)| format!("{name} \u{b7} {count} Project{}", if *count == 1 { "" } else { "s" }))
        .collect();
    let choices: Vec<Choice> = names
        .iter()
        .map(|name| {
            let (label, group) = name.split_once('\u{1f}').unwrap_or((name, ""));
            Choice { group: (tray.computers.len() > 1).then_some(group), label }
        })
        .chain(counted.iter().map(|label| Choice { group: Some("Links"), label }))
        .collect();
    let picked =
        link.and_then(|link| link.links.iter().position(|(id, _, _)| *id == link.id)).map_or(tray.project, |at| tray.projects.len() + at);
    let font = look.ui(weight(TEXT_17, MEDIUM));
    let spot = Spot::of(&s.surfaces, PROJECT, "Project");
    let name = link.map_or_else(|| tray.chosen().map_or("", |project| &project.name), |link| &link.name);
    let trigger = row()
        .key(format!("{PROJECT}-value"))
        .role("button")
        .label(format!("{}: {name}", if link.is_some() { "Link" } else { "Project" }))
        .h(PROJECT_HEIGHT)
        .px(8.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .children(link.map(|_| icons::glyph(&icons::LINK_04, IconSize::S14, t.ink3)))
        .child(text(name.to_owned()).font(font).color(t.ink).nowrap().truncate().max_w(PROJECT_NAME_MAX))
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    let trigger = if spot.open { trigger.fill(t.hover2) } else { trigger.fill(t.field).hover_fill(t.hover2) };
    let picker = select_with(
        look,
        spot,
        trigger,
        &choices,
        picked,
        PROJECT_MENU_WIDTH,
        |s: &mut State| &mut s.surfaces,
        |s: &mut State, i, _| s.composer_new_chat_project(i),
        layer,
    );
    row().key("new-chat/heading").gap(HEADING_ITEMS).center_y().child(text("Start building in").font(font).color(t.ink)).child(picker)
}

fn chips(s: &State, tray: &NewChat, look: Look, layer: &mut Layer) -> El {
    let access: Access<State> = |s: &mut State| &mut s.surfaces;
    if let Some(link) = &tray.link {
        let projects = link.projects.join(", ");
        return row().key("new-chat/chips").w_full().min_w(0.0).gap(CHIPS_GAP).px(CHIPS_INSET).mb(4.0).items_center().child(
            row()
                .key("new-chat/link-projects")
                .h(28.0)
                .min_w(0.0)
                .px(10.0)
                .gap(6.0)
                .items_center()
                .child(icons::glyph(&icons::LINK_04, IconSize::S14, look.t.ink2))
                .child(text(projects).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2).nowrap().truncate()),
        );
    }
    let computer = (!tray.computers.is_empty()).then(|| {
        let spot = Spot::of(&s.surfaces, COMPUTER, "Run on");
        let trigger = Chip::new(format!("{COMPUTER}-chip"), tray.computer_name()).icon(&icons::COMPUTER).menu(spot.open).build(look);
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
    let trigger =
        Chip::new(format!("{ISOLATION}-chip"), isolation_label(isolation)).icon(isolation_icon(isolation)).menu(spot.open).build(look);
    let isolation = menu(
        look,
        spot,
        trigger,
        move |m| {
            [Isolation::Local, Isolation::Worktree].into_iter().fold(m, |m, choice| {
                let item = icon_action(look, isolation_label(choice), isolation_icon(choice), access, move |s: &mut State, _| {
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
    row()
        .key("new-chat/chips")
        .w_full()
        .min_w(0.0)
        .gap(CHIPS_GAP)
        .px(CHIPS_INSET)
        .mb(4.0)
        .items_center()
        .children(computer)
        .child(isolation)
        .children(branch(s, tray, look, layer))
}

/// The branch chip: the checkout This checkout works in, which its menu picks; for a new Worktree, the branch it
/// starts from.
fn branch(s: &State, tray: &NewChat, look: Look, layer: &mut Layer) -> Option<El> {
    let access: Access<State> = |s: &mut State| &mut s.surfaces;
    let label = tray.branch()?.to_owned();
    let spot = Spot::of(&s.surfaces, BRANCH, "Branch");
    let trigger = Chip::new(format!("{BRANCH}-chip"), label).icon(&icons::GIT_BRANCH).menu(spot.open).build(look);
    let local = tray.isolation == Isolation::Local;
    let rows: Vec<(WorktreeId, String)> = if local { tray.worktrees.clone() } else { tray.worktrees.iter().take(1).cloned().collect() };
    let current = if local { tray.worktree } else { rows.first().map(|(id, _)| *id) };
    Some(menu(
        look,
        spot,
        trigger,
        move |m| {
            rows.iter().fold(m, |m, (id, name)| {
                let id = *id;
                let item = action(name, access, move |s: &mut State, _: &mut Tx| {
                    if let Some(tray) = &mut s.composer.new_chat
                        && tray.isolation == Isolation::Local
                    {
                        tray.worktree = Some(id);
                    }
                })
                .checked(current == Some(id));
                m.item(item)
            })
        },
        access,
        layer,
    ))
}

/// The heading and the composer with the pickers on its ledge, centred in the window under the strip as main's are:
/// the card starts under the strip, so its foot pads by the strip's height and the pane's `pb-3`.
pub fn view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    let Some(new_chat) = &s.composer.new_chat else { return col() };
    col()
        .key("new-chat")
        .grow(1.0)
        .w_full()
        .items_center()
        .justify_center()
        .gap(if s.notices.shown(s.host.updates.state()) { HEADING_GAP + UPDATE_PILL_ROOM } else { HEADING_GAP })
        .px(24.0)
        .pb(crate::workspace::CHROME_HEIGHT + PANE_BOTTOM)
        .children(s.composer.open_menu().map(|_| {
            rune::el()
                .key("new-chat/dismiss")
                .role("none")
                .absolute(0.0, 0.0)
                .w_full()
                .h_full()
                .on_press(|s: &mut State| s.composer_dismiss_menu())
        }))
        .child(heading(s, new_chat, look, layer))
        .children(crate::onboarding::starters::view(s, look).map(|starters| starters.max_w(column)))
        .child(
            col()
                .key("new-chat/tray")
                .role("group")
                .label("New Chat")
                .w_full()
                .max_w(column)
                .pb(WRAP_PAD)
                .children(super::provider_setup::card(s, look))
                .child(super::ledge::with_top(look, "new-chat/ledge", super::ledge::TOP_NEW_CHAT, [chips(s, new_chat, look, layer)]))
                .child(col().w_full().h(0.0).mt(-super::ledge::OVERLAP).children(tray(s, look, Tray::Centered)))
                .child(editor::card(s, look, layer)),
        )
}
