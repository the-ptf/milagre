//! The PR's Files tab (`Files` in `PullRequestPanel.tsx`): the PR's files as a tree, with each file's open threads
//! and counts; a file opens its diff over the Chat.

use std::collections::HashMap;

use rune::{El, col, row, text};

use super::rules::open_threads;
use crate::app::State;
use crate::data::review::pr::{PrFile, PullRequestDetail};
use crate::icons;
use crate::logic::diff::tree::{DiffTreeNode, build_diff_tree};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_SM;
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12};
use crate::workspace::panel::changes::Mode;
use crate::workspace::panel::changes::kit::{counts, ic, ui};

fn rows(s: &State, look: Look, nodes: &[DiffTreeNode<PrFile>], depth: usize, threads: &HashMap<&str, usize>, out: &mut Vec<El>) {
    let t = look.t;
    let pane = &s.review.pr;
    let active = s.review.diff.active_path();
    for node in nodes {
        let indent = 12.0 + depth as f32 * 12.0;
        match node {
            DiffTreeNode::Folder(folder) => {
                let folded = pane.folded.contains(&folder.path);
                let path = folder.path.clone();
                out.push(
                    row()
                        .key(format!("pr/folder:{}", folder.path))
                        .role("button")
                        .label(folder.name.clone())
                        .expanded(!folded)
                        .w_full()
                        .h(CONTROL_SM)
                        .pl(indent)
                        .pr(12.0)
                        .gap(6.0)
                        .center_y()
                        .hover(t.hover)
                        .no_window_drag()
                        .focusable(true)
                        .on_press(move |s: &mut State| {
                            let folded = &mut s.review.pr.folded;
                            if !folded.remove(&path) {
                                folded.insert(path.clone());
                            }
                        })
                        .child(row().size(16.0, 16.0).center().child(ic(
                            if folded { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 },
                            13.0,
                            t.ink3,
                        )))
                        .child(
                            text(folder.name.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).truncate_head().grow(1.0).min_w(0.0),
                        ),
                );
                if !folded {
                    rows(s, look, &folder.children, depth + 1, threads, out);
                }
            }
            DiffTreeNode::File { name, file, .. } => {
                let on = active == Some(file.path.as_str()) && s.review.shown_mode() == Mode::Pr;
                let count = threads.get(file.path.as_str()).copied().unwrap_or(0);
                let path = file.path.clone();
                let e = row()
                    .key(format!("pr/file:{}", file.path))
                    .role("button")
                    .label(file.path.clone())
                    .checked(on)
                    .w_full()
                    .h(CONTROL_SM)
                    .pl(indent)
                    .pr(12.0)
                    .gap(6.0)
                    .center_y()
                    .hover(t.hover)
                    .no_window_drag()
                    .focusable(true)
                    .on_press(move |s: &mut State| {
                        let source = s.source.clone();
                        s.review.select_file(source.as_ref(), &path, Mode::Pr);
                    })
                    .child(row().size(16.0, 16.0).center().child(ic(&icons::FILE_01, 14.0, t.ink3)))
                    .child(text(name.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink).truncate().grow(1.0).min_w(0.0))
                    .children((count > 0).then(|| {
                        row()
                            .key(format!("pr/file-threads:{}", file.path))
                            .label(format!("{count} open threads"))
                            .gap(2.0)
                            .center_y()
                            .child(ic(&icons::COMMENT_01, 12.0, t.orange_ink))
                            .child(text(count.to_string()).font(ui(look, TEXT_11, REGULAR)).color(t.orange_ink).nowrap())
                    }))
                    .child(counts(look, file.additions, file.deletions, false));
                out.push(if on { e.fill(t.hover) } else { e });
            }
        }
    }
}

/// `Files`.
pub fn view(s: &State, look: Look, pr: &PullRequestDetail) -> El {
    let tree = build_diff_tree(&pr.files);
    let mut threads: HashMap<&str, usize> = HashMap::new();
    for thread in open_threads(pr) {
        *threads.entry(thread.path.as_str()).or_default() += 1;
    }
    let mut out = Vec::new();
    rows(s, look, &tree, 0, &threads, &mut out);
    col().key("pr/files").role("list").label("Files").w_full().pt(6.0).children(out)
}
