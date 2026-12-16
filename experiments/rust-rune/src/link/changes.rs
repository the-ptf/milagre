//! `LinkChangesPanel`: in the Link workspace the Changes panel lists each member Project of the shown Chat, its
//! branch and its counts over its own "Not committed" and "On this branch" files; a file opens in the diff with the
//! Review reading that member's Worktree. A Link Project the Chat hasn't changed yet says so.

use rune::{El, ScrollSpec, col, row, text};

use super::{LinkWorkspace, MemberLists};
use crate::app::State;
use crate::data::WorktreeBinding;
use crate::icons::{self, IconSize};
use crate::logic::diff::git::{DiffFileEntry, DiffFilesResult};
use crate::logic::identity::project_list::project_initial;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12};
use crate::workspace::panel::changes::Mode;
use crate::workspace::panel::changes::files::Tree;
use crate::workspace::panel::changes::kit::{counts, notice, ui};

/// `LINK_PENDING_WORKTREE_TEXT`.
pub const PENDING: &str = "No Worktree yet. The Chat creates one when it changes this Project.";

fn files(read: &crate::workspace::panel::changes::load::Read<DiffFilesResult>) -> &[DiffFileEntry] {
    match read.ok() {
        Some(DiffFilesResult::Repo(repo)) => &repo.files,
        _ => &[],
    }
}

/// The Changes tab's count in the Link workspace: every member's files.
pub fn file_count(s: &State) -> Option<usize> {
    let link = s.link.open.as_ref().filter(|_| s.link_shown())?;
    Some(link.lists.values().map(|lists| files(&lists.uncommitted).len() + files(&lists.committed).len()).sum())
}

fn header(look: Look, member: &WorktreeBinding, name: &str, collapsed: bool, lists: Option<&MemberLists>) -> El {
    let t = look.t;
    let all = lists.map(|lists| [files(&lists.uncommitted), files(&lists.committed)].concat()).unwrap_or_default();
    let (added, removed) = all.iter().fold((0, 0), |(a, r), file| (a + file.added, r + file.removed));
    let project = member.project_id.clone();
    row()
        .key(format!("link/changes/{}/header", member.project_id))
        .role("button")
        .label(format!("{} {name} changes", if collapsed { "Expand" } else { "Collapse" }))
        .expanded(!collapsed)
        .mx(8.0)
        .mt(4.0)
        .py(4.0)
        .pl(4.0)
        .pr(4.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CHIP)
        .hover(t.hover)
        .no_window_drag()
        .focusable(true)
        .on_press(move |s: &mut State| s.link_toggle_member(&project))
        .child(icons::glyph(if collapsed { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink3))
        .child(crate::ui::project_tile(look, &project_initial(name), None, 24.0))
        .child(
            col()
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(name.to_owned()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).truncate().w_full())
                .child(
                    row().gap(4.0).items_center().child(icons::glyph(&icons::GIT_BRANCH, IconSize::S12, t.ink3)).child(
                        text(member.branch.to_string())
                            .font(ui(look, TEXT_11, REGULAR))
                            .color(t.ink3)
                            .truncate()
                            .help(member.branch.to_string()),
                    ),
                ),
        )
        .child(row().self_start().pt(2.0).child(counts(look, added, removed, false)))
}

fn sections(s: &State, look: Look, link: &LinkWorkspace, member: &WorktreeBinding, lists: Option<&MemberLists>) -> El {
    let t = look.t;
    let chosen = link.chosen().is_some_and(|chosen| chosen.project_id == member.project_id);
    let mut out = col().key(format!("link/changes/{}/files", member.project_id)).w_full().pl(20.0);
    let Some(lists) = lists else {
        return out.child(notice(look, &format!("link/changes/{}/empty", member.project_id), "Loading changes\u{2026}"));
    };
    let mut shown = 0;
    for (mode, label, read) in
        [(Mode::Uncommitted, "Not committed", &lists.uncommitted), (Mode::Committed, "On this branch", &lists.committed)]
    {
        let entries = files(read);
        if entries.is_empty() {
            continue;
        }
        shown += 1;
        let key = format!("link/{}/{}", member.project_id, mode.key());
        let active = (chosen && s.review.shown_mode() == mode).then(|| s.review.diff.active_path()).flatten();
        let project = member.project_id.clone();
        let tree = Tree {
            list: &key,
            active,
            comments: None,
            press: move |s: &mut State, path: &str| {
                s.link_choose_member(&project);
                let source = s.source.clone();
                s.review.select_file(source.as_ref(), path, mode);
            },
        };
        out = out.child(
            col()
                .key(format!("link/changes/{}/{}", member.project_id, mode.key()))
                .role("region")
                .label(label)
                .w_full()
                .pb(6.0)
                .child(row().h(28.0).px(12.0).items_center().child(text(label).font(ui(look, TEXT_12, REGULAR)).color(t.ink3)))
                .child(tree.list(s, look, entries)),
        );
    }
    if shown == 0 {
        let waiting = lists.uncommitted.ok().is_none() || lists.committed.ok().is_none();
        let line = if waiting { "Loading changes\u{2026}" } else { "No changes yet." };
        out = out.child(notice(look, &format!("link/changes/{}/empty", member.project_id), line));
    }
    out
}

fn pending(look: Look, id: &str, name: &str) -> El {
    let t = look.t;
    row()
        .key(format!("link/changes/{id}/pending"))
        .role("region")
        .label(name.to_owned())
        .mx(8.0)
        .mt(4.0)
        .py(4.0)
        .pl(16.0)
        .gap(6.0)
        .items_start()
        .child(crate::ui::project_tile(look, &project_initial(name), None, 24.0))
        .child(
            col()
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(name.to_owned()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).truncate().w_full())
                .child(text(PENDING).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).w_full().wrap()),
        )
}

/// The panel's body in the Link workspace, under the tabs row.
pub fn panel(s: &State, look: Look) -> Option<El> {
    if !s.link_shown() {
        return None;
    }
    let link = s.link.open.as_ref()?;
    if s.review.shown_mode() == Mode::Pr {
        return None;
    }
    let members = link.members();
    let mut list = col().key("link/changes/scroll").grow(1.0).w_full().py(6.0).scroll(ScrollSpec::default());
    for member in members {
        let name = link.opened.project(&member.project_id).map_or_else(|| member.project_id.clone(), |project| project.name.to_string());
        let collapsed = link.collapsed.contains(&member.project_id);
        let lists = link.lists.get(&member.project_id);
        let mut section = col()
            .key(format!("link/changes/{}", member.project_id))
            .role("region")
            .label(name.clone())
            .w_full()
            .pb(8.0)
            .child(header(look, member, &name, collapsed, lists));
        if !collapsed {
            section = section.child(sections(s, look, link, member, lists));
        }
        list = list.child(section);
    }
    for project in link.opened.projects.iter().filter(|project| !members.iter().any(|member| member.project_id == project.id)) {
        list = list.child(pending(look, &project.id, &project.name));
    }
    Some(col().key("changes").role("region").label("Changes").w_full().h_full().child(list))
}
