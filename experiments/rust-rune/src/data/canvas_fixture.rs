//! The canvas on the fixture: four Links among this Mac's three Projects (a Negotiation on one, a running
//! Delegation on another, one shared between two Worktrees, one between whole Projects), two named Links (Pairing,
//! which adopted the shared Link, and Checkout, a group of its own) with their Chats, and the positions the user saved.
//! Every write changes the copy in memory, as the host would, and answers what the daemon answers.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use anyhow::anyhow;

use super::fixture::{FixtureData, NOW, alternating, chat_page};
use super::review::DiffQuery;
use super::*;
use crate::logic::diff::git::{DiffFilesRepo, DiffFilesResult};

pub const NEGOTIATION_LINK: &str = "3c7e9a10-4b2d-4f8e-a1c6-5d9b0e2f7a31";
pub const SHARED_LINK: &str = "8f2b6d44-1e3a-4c9f-b7d2-0a5e9c1f3b62";
pub const PROJECTS_LINK: &str = "a9d4f2c1-7e6b-4d3a-8c5f-1b0e9a7d6c53";
pub const DELEGATION_LINK: &str = "6b0e8d3f-2c9a-4f7b-a5e1-9d4c3b2a1f05";
/// The named Link that adopted the shared Link.
pub const PAIRING: &str = "e4a1c9d7-6b2f-4a8e-9d3c-7f1b5e0a2c84";
/// A named Link of its own, drawn as a dashed membership line.
pub const CHECKOUT: &str = "2d7f1a9e-5c3b-4e8d-b6a0-4f9c2e1d7b38";

const ADE: &str = "/fixture/milagre-ade";
const FIELDNOTES: &str = "/fixture/fieldnotes";
const SITE: &str = "/fixture/site";
const MINUTE: Millis = 60_000;

/// A named Link's Chats: its Projects, its state and each Chat's Worktrees.
#[derive(Clone, Debug)]
struct LinkScope {
    projects: Vec<LinkProject>,
    state: ScopeState,
    members: BTreeMap<ChatId, Vec<WorktreeBinding>>,
}

#[derive(Debug, Default)]
struct Store {
    links: Vec<CanvasLink>,
    groups: Vec<NamedLink>,
    project_positions: BTreeMap<String, Point>,
    worktree_positions: BTreeMap<String, BTreeMap<String, Point>>,
    work: LinkedWork,
    scopes: BTreeMap<String, LinkScope>,
    next: u32,
}

/// The canvas's copy in memory; clones of a source share it.
#[derive(Debug, Default)]
pub struct CanvasFixture {
    store: Mutex<Store>,
}

/// The newest listed Chats of the Project at `path`, newest first, with their Worktree paths.
fn listed(data: &FixtureData, path: &str) -> Vec<(ChatId, Arc<str>)> {
    let Some(scope) = data.scopes.iter().find(|scope| scope.project.computer.as_ref() == LOCAL && scope.project.path.as_ref() == path)
    else {
        return Vec::new();
    };
    let state = &scope.state;
    state
        .sessions
        .values()
        .rev()
        .filter(|chat| !chat.archived && !chat.is_done() && chat.parent.is_none() && chat.is_listed(false))
        .filter_map(|chat| Some((chat.id, state.worktree_of(chat)?.path.clone())))
        .collect()
}

fn binding(project: &str, worktree: &str, branch: &str) -> WorktreeBinding {
    WorktreeBinding {
        project_id: project.into(),
        project_path: project.into(),
        worktree_path: worktree.into(),
        branch: branch.into(),
        base: "main".into(),
    }
}

fn link_chat(id: ChatId, title: &str, count: usize, ago: Millis, outcome: Option<Outcome>, unread: bool) -> Chat {
    let mut chat = Chat::new(id, 0, "main");
    chat.status = SessionStatus::Stopped;
    chat.provider_id = Some(Provider::Claude.id().into());
    chat.unread = unread;
    chat.summary = Some(ChatSummary {
        count,
        first_id: Some(id * 1000),
        last_id: Some(id * 1000 + count as u64 - 1),
        first_at: Some(NOW - (ago + 40) * MINUTE),
        last_at: Some(NOW - ago * MINUTE),
        title_line: Some(title.into()),
        last_outcome: outcome,
        ..ChatSummary::default()
    });
    chat
}

fn project(path: &str, name: &str) -> LinkProject {
    LinkProject { id: path.into(), path: path.into(), name: name.into() }
}

impl CanvasFixture {
    /// Builds the canvas over `data`, marking the shared Link's Worktrees in their Projects' state.
    pub fn build(data: &mut FixtureData) -> CanvasFixture {
        let ade = listed(data, ADE);
        let fieldnotes = listed(data, FIELDNOTES);
        let site = listed(data, SITE);
        let end = |path: &str, chats: &[(ChatId, Arc<str>)], nth: usize| LinkEnd::worktree(path, &chats[nth].1);
        let mut shared = CanvasLink::new(SHARED_LINK, end(SITE, &site, 0), end(FIELDNOTES, &fieldnotes, 1));
        shared.shared_chat = Some(SharedChat { link_id: PAIRING.into(), session_id: 1 });
        let links = vec![
            CanvasLink::new(NEGOTIATION_LINK, end(ADE, &ade, 0), end(FIELDNOTES, &fieldnotes, 0)),
            shared,
            CanvasLink::new(PROJECTS_LINK, LinkEnd::project(ADE), LinkEnd::project(SITE)),
            CanvasLink::new(DELEGATION_LINK, end(SITE, &site, 1), end(ADE, &ade, 1)),
        ];
        for (path, worktree) in [(SITE, &site[0].1), (FIELDNOTES, &fieldnotes[1].1)] {
            let scope =
                data.scopes.iter_mut().find(|scope| scope.project.computer.as_ref() == LOCAL && scope.project.path.as_ref() == path);
            if let Some(found) = scope.and_then(|scope| scope.state.worktrees.values_mut().find(|found| found.path == *worktree)) {
                found.shared_chat = Some(SharedChat { link_id: PAIRING.into(), session_id: 1 });
            }
        }
        let groups = vec![
            NamedLink {
                id: PAIRING.into(),
                name: "Pairing".into(),
                project_ids: vec![SITE.into(), FIELDNOTES.into()],
                hidden: false,
                canvas_link_id: Some(SHARED_LINK.into()),
            },
            NamedLink {
                id: CHECKOUT.into(),
                name: "Checkout".into(),
                project_ids: vec![FIELDNOTES.into(), SITE.into()],
                hidden: false,
                canvas_link_id: None,
            },
        ];
        let ade_key = ScopeKey::project(LOCAL, ADE).chat_key(ade[1].0);
        let work = LinkedWork {
            delegations: vec![Delegation {
                id: "delegation-1".into(),
                link_id: Some(DELEGATION_LINK.into()),
                to_chat: Some(ade_key),
                status: "running".into(),
            }],
            negotiations: vec![Negotiation { id: "negotiation-1".into(), link_id: Some(NEGOTIATION_LINK.into()), round: 2 }],
            receive_only: Vec::new(),
        };
        let mut scopes = BTreeMap::new();
        scopes.insert(PAIRING.to_owned(), pairing(&site[0].1, &fieldnotes[1].1));
        scopes.insert(CHECKOUT.to_owned(), checkout());
        let store = Store { links, groups, work, scopes, ..Store::default() };
        CanvasFixture { store: Mutex::new(store) }
    }

    fn with<T>(&self, read: impl FnOnce(&mut Store) -> T) -> T {
        read(&mut self.store.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    pub fn snapshot(&self, data: &FixtureData) -> CanvasSnapshot {
        self.with(|store| {
            let projects = data
                .scopes
                .iter()
                .filter(|scope| scope.project.computer.as_ref() == LOCAL && !scope.project.hidden)
                .map(|scope| CanvasProject {
                    id: scope.project.path.to_string(),
                    path: scope.project.path.clone(),
                    name: scope.project.name.clone(),
                    position: store.project_positions.get(scope.project.path.as_ref()).copied(),
                    state: Some(scope.state.clone()),
                })
                .collect();
            CanvasSnapshot {
                projects,
                links: store.links.clone(),
                groups: store.groups.clone(),
                worktree_positions: store.worktree_positions.clone(),
            }
        })
    }

    pub fn linked_work(&self) -> LinkedWork {
        self.with(|store| store.work.clone())
    }

    pub fn named_links(&self) -> Vec<NamedLink> {
        self.with(|store| store.groups.clone())
    }

    /// Runs a write; the Link writes answer every Link after it.
    pub fn write(&self, write: CanvasWrite) -> anyhow::Result<Option<Vec<CanvasLink>>> {
        let answers = write.answers_links();
        self.with(|store| {
            match write {
                CanvasWrite::AddLink { a, b } => {
                    if a == b {
                        return Err(anyhow!("Choose two different Worktrees or Projects to link."));
                    }
                    let same = |link: &CanvasLink| (link.a == a && link.b == b) || (link.a == b && link.b == a);
                    if !store.links.iter().any(same) {
                        store.next += 1;
                        let id = format!("0b5c{:04x}-3f2e-4a1d-9c8b-7e6d5c4b3a21", store.next);
                        store.links.push(CanvasLink::new(id, a, b));
                    }
                }
                CanvasWrite::RemoveLink { id } => {
                    store.links.retain(|link| link.id != id);
                    store.work.negotiations.retain(|item| item.link_id.as_deref() != Some(id.as_str()));
                    store.work.delegations.retain(|item| item.link_id.as_deref() != Some(id.as_str()));
                }
                CanvasWrite::ChatMode { id, mode } => {
                    let link = store.links.iter_mut().find(|link| link.id == id).ok_or_else(|| anyhow!("That Link is gone."))?;
                    link.transition = None;
                    link.shared_chat = match mode {
                        ChatMode::Shared => link.shared_chat.take().or(Some(SharedChat { link_id: PAIRING.into(), session_id: 1 })),
                        ChatMode::Separate => None,
                    };
                }
                CanvasWrite::ProjectPosition { id, at } => {
                    store.project_positions.insert(id, at);
                }
                CanvasWrite::WorktreePosition { id, path, at } => {
                    store.worktree_positions.entry(id).or_default().insert(path, at);
                }
                CanvasWrite::StopNegotiation { id } => {
                    store.work.negotiations.retain(|item| item.id != id);
                }
            }
            Ok(answers.then(|| store.links.clone()))
        })
    }

    pub fn open_link(&self, id: &str) -> anyhow::Result<OpenLink> {
        self.with(|store| {
            let link = store.groups.iter().find(|group| group.id == id).cloned().ok_or_else(|| anyhow!("This Link was deleted."))?;
            let scope = store.scopes.get(id).cloned().unwrap_or_else(|| LinkScope {
                projects: Vec::new(),
                state: ScopeState::default(),
                members: BTreeMap::new(),
            });
            Ok(OpenLink { link, projects: scope.projects, state: scope.state, members: scope.members })
        })
    }

    /// A named Link's state, when `scope` is one.
    pub fn state(&self, scope: &ScopeKey) -> Option<ScopeState> {
        let id = scope.as_str().strip_prefix(crate::logic::identity::scopes::PREFIX)?;
        self.with(|store| store.scopes.get(id).map(|scope| scope.state.clone()))
    }

    pub fn messages(&self, scope: &ScopeKey, chat: ChatId, page: PageRequest) -> Option<MessagePage> {
        let state = self.state(scope)?;
        let count = state.chat(chat)?.summary.as_ref()?.count;
        Some(chat_page(alternating(chat, count), page))
    }

    /// `git:diff-files` in a Link Chat's Worktree: each member of a Link Chat changed a few files of its own.
    pub fn member_files(&self, cwd: &str, query: &DiffQuery, all: DiffFilesResult) -> Option<DiffFilesResult> {
        let member = self.with(|store| {
            store
                .scopes
                .values()
                .flat_map(|scope| scope.members.values().flatten())
                .position(|binding| binding.worktree_path.as_ref() == cwd)
        })?;
        let DiffFilesResult::Repo(repo) = all else { return Some(all) };
        let files = repo.files.into_iter().enumerate().filter(|(index, _)| index % 3 == member % 3).map(|(_, file)| file).collect();
        let base = query.base.clone().or(repo.base);
        Some(DiffFilesResult::Repo(DiffFilesRepo { files, base, ..repo }))
    }
}

fn pairing(site: &str, fieldnotes: &str) -> LinkScope {
    let mut state = ScopeState { next_id: 1, ..ScopeState::default() };
    state.sessions.insert(1, link_chat(1, "Pair on the checkout form", 6, 14, Some(Outcome::Completed), false));
    let mut members = BTreeMap::new();
    members.insert(1, vec![binding(SITE, site, "milagre/checkout-form"), binding(FIELDNOTES, fieldnotes, "milagre/checkout-form")]);
    LinkScope { projects: vec![project(SITE, "site"), project(FIELDNOTES, "fieldnotes")], state, members }
}

fn checkout() -> LinkScope {
    let mut state = ScopeState { next_id: 2, ..ScopeState::default() };
    state.sessions.insert(1, link_chat(1, "Move payment retries into one queue", 8, 35, Some(Outcome::Completed), false));
    state.sessions.insert(2, link_chat(2, "Shared receipt layout", 4, 6, Some(Outcome::Completed), true));
    let mut members = BTreeMap::new();
    members.insert(
        1,
        vec![
            binding(FIELDNOTES, "/fixture/worktrees/fieldnotes/payment-retries-1", "milagre/payment-retries"),
            binding(SITE, "/fixture/worktrees/site/payment-retries-1", "milagre/payment-retries"),
        ],
    );
    members.insert(2, vec![binding(SITE, "/fixture/worktrees/site/receipt-layout-2", "milagre/receipt-layout")]);
    LinkScope { projects: vec![project(FIELDNOTES, "fieldnotes"), project(SITE, "site")], state, members }
}
