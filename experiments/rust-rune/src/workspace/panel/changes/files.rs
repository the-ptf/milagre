//! The Files view (`ChangesSections`, `FlatList` and `Tree` in `DiffTree.tsx`): "Not committed" and "On this branch"
//! with their files, a flat list up to ten files and a folder tree past that, each file with its comment count, its
//! counts and its status.

use std::collections::HashMap;

use rune::{Current, El, col, el, row, text};

use super::Mode;
use super::kit::{counts, ic, notice, status_box, ui};
use crate::app::State;
use crate::icons;
use crate::logic::diff::git::{DiffFileEntry, DiffFilesResult};
use crate::logic::diff::tree::{DiffTreeNode, build_diff_tree};
use crate::theme::Look;
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12, TEXT_13};

/// `FLAT_LIST_MAX`: more files than this show as a tree.
pub const FLAT_LIST_MAX: usize = 10;

/// `fitFolder`'s fallback (`shortestFolder`): the first two folders, an ellipsis and the last one.
pub fn shortest_folder(path: &str) -> String {
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 4 { path.to_owned() } else { format!("{}/{}/\u{2026}/{}", parts[0], parts[1], parts[parts.len() - 1]) }
}

/// What a file list draws with: the key its folds and rows use, the file the diff shows, the comment counts, and what
/// a press on a file does.
pub struct Tree<'a, P> {
    pub list: &'a str,
    pub active: Option<&'a str>,
    pub comments: Option<&'a HashMap<&'a str, usize>>,
    pub press: P,
}

impl<P: Fn(&mut State, &str) + Clone + 'static> Tree<'_, P> {
    fn count_of(&self, path: &str) -> usize {
        self.comments.and_then(|counts| counts.get(path)).copied().unwrap_or(0)
    }

    fn comment_count(&self, look: Look, count: usize, width: Option<f32>) -> El {
        let t = look.t;
        let cell = row().h(18.0).gap(2.0).center_y();
        let cell = match width {
            Some(width) => cell.w(width),
            None => cell,
        };
        if count == 0 {
            return cell.a11y_hidden();
        }
        cell.label(format!("{count} comments"))
            .child(ic(&icons::COMMENT_01, 12.0, t.ink3))
            .child(text(count.to_string()).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).nowrap())
    }

    fn file_row(&self, look: Look, file: &DiffFileEntry, base: El) -> El {
        let t = look.t;
        let active = self.active == Some(file.path.as_str());
        let press = self.press.clone();
        let path = file.path.clone();
        let e = base
            .key(format!("{}/file:{}", self.list, file.path))
            .role("button")
            .label(file.path.clone())
            .w_full()
            .no_window_drag()
            .focusable(true)
            .hover(t.hover)
            .on_press(move |s: &mut State| press(s, &path));
        let e = if active { e.fill(t.hover).current(Current::True) } else { e };
        let (added, removed) = if file.binary { (0, 0) } else { (file.added, file.removed) };
        e.child(row().h(18.0).center_y().child(counts(look, added, removed, true)))
            .child(row().h(18.0).center_y().child(status_box(look, file.status)))
    }

    /// `FlatList` in the panel's width (under 440): the name over its folder, 40 high.
    pub fn flat(&self, look: Look, files: &[DiffFileEntry]) -> El {
        let t = look.t;
        let widest = files.iter().map(|file| self.count_of(&file.path)).max().unwrap_or(0);
        let comment_width = if widest == 0 { 0.0 } else { 14.0 + 7.0 * widest.to_string().len() as f32 };
        col().key(format!("{}/flat", self.list)).w_full().children(files.iter().map(|file| {
            let cut = file.path.rfind('/').filter(|cut| *cut > 0);
            let name = cut.map_or(file.path.as_str(), |cut| &file.path[cut + 1..]);
            let folder = cut.map(|cut| &file.path[..cut]);
            let words = col()
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .child(text(name.to_owned()).font(ui(look, TEXT_13, REGULAR).lh(18.0)).color(t.ink).truncate().w_full())
                .children(folder.map(|folder| {
                    text(shortest_folder(folder)).font(ui(look, TEXT_12, REGULAR).lh(16.0)).color(t.ink3).truncate().w_full()
                }));
            let base = row()
                .h(40.0)
                .py(3.0)
                .px(12.0)
                .gap(6.0)
                .items_start()
                .child(row().w(16.0).h(18.0).center_y().child(ic(&icons::FILE_01, 14.0, t.ink3)).a11y_hidden())
                .child(words)
                .child(self.comment_count(look, self.count_of(&file.path), Some(comment_width)));
            let base = if folder.is_some() { base.help(file.path.clone()) } else { base };
            self.file_row(look, file, base)
        }))
    }

    /// `Tree`: folders fold, files indent 12 a level.
    pub fn tree(&self, s: &State, look: Look, files: &[DiffFileEntry]) -> El {
        let nodes = build_diff_tree(files);
        let mut rows = Vec::new();
        self.nodes(s, look, &nodes, 0, &mut rows);
        col().key(format!("{}/tree", self.list)).w_full().children(rows)
    }

    fn nodes(&self, s: &State, look: Look, nodes: &[DiffTreeNode<DiffFileEntry>], depth: usize, rows: &mut Vec<El>) {
        let t = look.t;
        let indent = 8.0 + 12.0 * depth as f32;
        let hide_totals = depth == 0 && nodes.len() == 1;
        for node in nodes {
            match node {
                DiffTreeNode::File { name, file, .. } => {
                    let base = row()
                        .h(28.0)
                        .pl(indent)
                        .pr(12.0)
                        .gap(6.0)
                        .center_y()
                        .child(row().size(16.0, 16.0).center().child(ic(&icons::FILE_01, 14.0, t.ink3)).a11y_hidden())
                        .child(text(name.clone()).font(ui(look, TEXT_13, REGULAR)).color(t.ink).truncate().grow(1.0).w(0.0).min_w(0.0))
                        .child(self.comment_count(look, self.count_of(&file.path), None));
                    rows.push(self.file_row(look, file, base));
                }
                DiffTreeNode::Folder(folder) => {
                    let fold = format!("{}:{}", self.list, folder.path);
                    let collapsed = s.review.collapsed.contains(&fold);
                    let toggle = fold.clone();
                    rows.push(
                        row()
                            .key(format!("{}/folder:{}", self.list, folder.path))
                            .role("button")
                            .label(folder.name.clone())
                            .expanded(!collapsed)
                            .w_full()
                            .h(28.0)
                            .pl(indent)
                            .pr(12.0)
                            .gap(6.0)
                            .center_y()
                            .hover(t.hover)
                            .no_window_drag()
                            .focusable(true)
                            .on_press(move |s: &mut State| {
                                if !s.review.collapsed.remove(&toggle) {
                                    s.review.collapsed.insert(toggle.clone());
                                }
                            })
                            .child(row().size(16.0, 16.0).center().child(ic(
                                if collapsed { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 },
                                12.0,
                                t.ink3,
                            )))
                            .child(
                                text(folder.name.clone())
                                    .font(ui(look, TEXT_13, REGULAR))
                                    .color(t.ink2)
                                    .truncate_head()
                                    .grow(1.0)
                                    .w(0.0)
                                    .min_w(0.0),
                            )
                            .children((!hide_totals).then(|| counts(look, folder.added, folder.removed, true)))
                            .child(el().size(16.0, 16.0).a11y_hidden()),
                    );
                    if !collapsed {
                        self.nodes(s, look, &folder.children, depth + 1, rows);
                    }
                }
            }
        }
    }

    /// A flat list up to [`FLAT_LIST_MAX`] files, else the tree.
    pub fn list(&self, s: &State, look: Look, files: &[DiffFileEntry]) -> El {
        if files.len() <= FLAT_LIST_MAX { self.flat(look, files) } else { self.tree(s, look, files) }
    }
}

const SECTIONS: [(Mode, &str); 2] = [(Mode::Uncommitted, "Not committed"), (Mode::Committed, "On this branch")];

fn repo_of(read: &super::load::Read<DiffFilesResult>) -> Option<&crate::logic::diff::git::DiffFilesRepo> {
    match read.ok() {
        Some(DiffFilesResult::Repo(repo)) => Some(repo),
        _ => None,
    }
}

/// `ChangesSections`.
pub fn sections(s: &State, look: Look) -> El {
    let review = &s.review;
    let t = look.t;
    let lists = [&review.uncommitted, &review.committed];
    let mut out = col().key("changes/files").w_full();
    let mut shown = 0;
    for ((mode, label), read) in SECTIONS.iter().zip(lists) {
        let files = review.files(*mode);
        if files.is_empty() {
            continue;
        }
        shown += 1;
        let base = repo_of(read).and_then(|repo| repo.base.clone());
        let tip = if *mode == Mode::Uncommitted {
            "Compared with the last commit".to_string()
        } else {
            format!("Compared with {}", base.as_deref().unwrap_or("the base branch"))
        };
        let counts = review.diff.counts(*mode);
        let active = if review.shown_mode() == *mode { review.diff.active_path() } else { None };
        let section_mode = *mode;
        let tree = Tree {
            list: mode.key(),
            active,
            comments: Some(&counts),
            press: move |s: &mut State, path: &str| {
                let source = s.source.clone();
                s.review.select_file(source.as_ref(), path, section_mode);
            },
        };
        out = out.child(
            col()
                .key(format!("changes/section:{}", mode.key()))
                .role("region")
                .label(*label)
                .w_full()
                .pb(6.0)
                .child(row().h(28.0).px(12.0).center_y().child(text(*label).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).help(tip)))
                .child(tree.list(s, look, files)),
        );
    }
    let problem = lists.iter().find_map(|read| match (read.error(), read.ok()) {
        (Some(error), _) => Some(error.to_owned()),
        (_, Some(DiffFilesResult::NotRepo { message })) => Some(message.clone()),
        _ => None,
    });
    let message = lists.iter().find_map(|read| repo_of(read).and_then(|repo| repo.message.clone()));
    if let Some(problem) = &problem {
        out = out.child(notice(look, "changes/problem", problem));
    }
    if shown == 0 && problem.is_none() {
        let waiting = lists.iter().any(|read| read.ok().is_none());
        let line = if waiting { "Loading changes\u{2026}".to_string() } else { message.unwrap_or_else(|| "No changes yet.".to_string()) };
        out = out.child(notice(look, "changes/empty", &line));
    }
    out
}
