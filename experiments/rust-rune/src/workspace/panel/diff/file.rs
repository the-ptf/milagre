//! One file of the diff (`DiffFile.tsx` and `diff-lines.tsx`): the sticky header with the collapse button, the name,
//! the folder, the counts and the status; then its message (binary, large, loading, too large, renamed) or its hunks
//! in the unified or split layout, with syntax colours, word changes, the comment buttons, saved comments, the
//! editor and the PR's threads under their lines.

use std::collections::HashMap;

use rune::{Color, El, Span, TextStyle, Tx, col, el, row, text};

use super::comments::{self, DiffComment, DiffSide};
use super::{Draft, is_large};
use crate::app::State;
use crate::data::review::pr::Thread;
use crate::icons;
use crate::logic::diff::git::{DiffFileEntry, DiffStatus};
use crate::logic::diff::layout::{split_rows, utf16_range_to_bytes, word_changes};
use crate::logic::diff::parse::{DiffHunk, DiffLine, LineKind};
use crate::markdown::code::{highlights, syntax_theme};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_XS, RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::panel::changes::kit::{counts, ic, status_box, ui};
use crate::workspace::panel::changes::load::Read;

/// What a file card draws from.
pub struct FileView<'a> {
    pub file: &'a DiffFileEntry,
    pub hunks: &'a [DiffHunk],
    pub split: bool,
    pub wrap: bool,
    pub collapsed: bool,
    /// The saved comments on this file, with whether each is outdated.
    pub comments: Vec<(&'a DiffComment, bool)>,
    pub draft: Option<&'a Draft>,
    /// The PR's threads on this file, in PR mode.
    pub threads: Option<Vec<&'a Thread>>,
    /// Read-only: a commit's file in the Changes panel, without comments.
    pub read_only: bool,
    /// The commit a read-only card shows a file of; its fold and "Show diff" belong to the commit's files.
    pub commit: Option<String>,
    pub key: String,
}

/// A line's colours: syntax foreground per byte range, and the changed words' ranges.
#[derive(Default, Clone)]
struct Decorated {
    tokens: Vec<(usize, usize, Color)>,
    words: Vec<(usize, usize)>,
}

fn decorate(look: Look, hunks: &[DiffHunk], path: &str) -> HashMap<(usize, usize), Decorated> {
    let theme = syntax_theme(look.t);
    let ext = comments::extension_of(path);
    let mut out: HashMap<(usize, usize), Decorated> = HashMap::new();
    for (h, hunk) in hunks.iter().enumerate() {
        for side in [LineKind::Remove, LineKind::Add] {
            let lines: Vec<(usize, &DiffLine)> =
                hunk.lines.iter().enumerate().filter(|(_, line)| line.kind == LineKind::Context || line.kind == side).collect();
            let joined = lines.iter().map(|(_, line)| line.text.as_str()).collect::<Vec<_>>().join("\n");
            let found = highlights(Some(ext), &joined, None);
            if found.is_empty() {
                continue;
            }
            let mut start = 0;
            for (index, line) in &lines {
                let end = start + line.text.len();
                let entry = out.entry((h, *index)).or_default();
                if entry.tokens.is_empty() {
                    for (range, paint) in &found {
                        let (a, b) = (range.start.max(start), range.end.min(end));
                        if a < b {
                            entry.tokens.push((a - start, b - start, theme.paint(*paint)));
                        }
                    }
                }
                start = end + 1;
            }
        }
        let index_of = |target: &DiffLine| hunk.lines.iter().position(|line| std::ptr::eq(line, target));
        for pair in split_rows(hunk) {
            let (Some(left), Some(right)) = (pair.left, pair.right) else { continue };
            if left.kind != LineKind::Remove || right.kind != LineKind::Add {
                continue;
            }
            let words = word_changes(&left.text, &right.text);
            if let Some(i) = index_of(left) {
                out.entry((h, i)).or_default().words = words.old.iter().map(|range| utf16_range_to_bytes(&left.text, *range)).collect();
            }
            if let Some(i) = index_of(right) {
                out.entry((h, i)).or_default().words = words.new.iter().map(|range| utf16_range_to_bytes(&right.text, *range)).collect();
            }
        }
    }
    out
}

/// `Content`: the line's text cut at every token and word edge.
fn content(look: Look, line: &DiffLine, decoration: Option<&Decorated>, wrap: bool) -> El {
    let t = look.t;
    let font = TextStyle { line_height: 20.0, ..look.ap.code() };
    let word_bg = if line.kind == LineKind::Add { t.diff_add_word } else { t.diff_remove_word };
    let shown = if line.text.is_empty() { "\u{200b}".to_string() } else { line.text.clone() };
    let mut spans = Vec::new();
    if let Some(decoration) = decoration.filter(|_| !line.text.is_empty()) {
        let mut cuts: Vec<usize> = vec![0, line.text.len()];
        for (a, b, _) in &decoration.tokens {
            cuts.extend([*a, *b]);
        }
        for (a, b) in &decoration.words {
            cuts.extend([*a, *b]);
        }
        cuts.retain(|at| *at <= line.text.len() && line.text.is_char_boundary(*at));
        cuts.sort_unstable();
        cuts.dedup();
        for pair in cuts.windows(2) {
            let (from, to) = (pair[0], pair[1]);
            let color = decoration.tokens.iter().find(|(a, b, _)| from >= *a && to <= *b).map(|(_, _, c)| *c);
            let changed = decoration.words.iter().any(|(a, b)| from >= *a && to <= *b);
            if color.is_some() || changed {
                spans.push(Span { color, bg: changed.then_some(word_bg), ..Span::new(from, to) });
            }
        }
    }
    let e = rune::rich(shown, spans).font(font).color(t.ink).grow(1.0).min_w(0.0).pr(12.0);
    if wrap { e.wrap() } else { e.nowrap() }
}

fn tint(look: Look, kind: LineKind) -> Option<Color> {
    match kind {
        LineKind::Add => Some(look.t.diff_add),
        LineKind::Remove => Some(look.t.diff_remove),
        LineKind::Context => None,
    }
}

fn marker(look: Look, kind: LineKind) -> El {
    let (mark, color) = match kind {
        LineKind::Add => ("+", look.t.green_ink),
        LineKind::Remove => ("\u{2212}", look.t.red_ink),
        LineKind::Context => ("", look.t.ink3),
    };
    text(mark).font(TextStyle { line_height: 20.0, ..look.ap.code() }).color(color).w(16.0).align(rune::Align::Center).a11y_hidden()
}

fn gutter(look: Look, value: Option<u32>) -> El {
    text(value.map(|n| n.to_string()).unwrap_or_default())
        .font(TextStyle { line_height: 20.0, ..look.ap.code() })
        .color(look.t.ink3)
        .w(44.0)
        .pr(8.0)
        .align(rune::Align::End)
        .a11y_hidden()
}

fn hunk_header(look: Look, key: String, hunk: &DiffHunk) -> El {
    text(hunk.header.clone())
        .key(key)
        .font(TextStyle { line_height: 24.0, ..ui(look, TEXT_11, REGULAR) })
        .color(look.t.ink3)
        .h(24.0)
        .w_full()
        .px(12.0)
        .fill(look.t.inset)
        .truncate()
}

fn add_button(look: Look, key: String, path: String, hunk: usize, line: usize, side: Option<DiffSide>) -> El {
    let t = look.t;
    row()
        .key(key)
        .role("button")
        .label("Comment on this line")
        .absolute(4.0, 2.0)
        .size(16.0, 16.0)
        .center()
        .radius(RADIUS_CHIP)
        .fill(t.ink)
        .group_opacity(0.0, 1.0)
        .no_window_drag()
        .focusable(true)
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            let extend = tx.mods().shift;
            s.review.diff.start(&path, hunk, line, side, extend);
        })
        .child(ic(&icons::ADD_01, 12.0, t.on_ink))
}

fn selected_marks(look: Look) -> [El; 2] {
    [
        el().absolute(0.0, 0.0).w_full().h_full().fill(look.t.hover2).a11y_hidden(),
        el().absolute(0.0, 0.0).w(3.0).h_full().fill(look.t.ink).a11y_hidden(),
    ]
}

/// One side of a line: the gutters, the marker and the text, tinted, with its comment button and selection.
#[allow(clippy::too_many_arguments)]
fn line_row(
    look: Look,
    view: &FileView,
    key: String,
    line: &DiffLine,
    numbers: (Option<u32>, Option<Option<u32>>),
    decoration: Option<&Decorated>,
    wrap: bool,
    at: (usize, usize, Option<DiffSide>),
) -> El {
    let (hunk, index, side) = at;
    let selected = view.draft.is_some_and(|draft| {
        let (lo, hi) = draft.range();
        draft.path == view.file.path && draft.hunk == hunk && index >= lo && index <= hi && draft.side == side
    });
    let mut e = row().key(key.clone()).w_full().min_h(20.0).hover_group();
    if let Some(fill) = tint(look, line.kind) {
        e = e.fill(fill);
    }
    if selected {
        e = e.children(selected_marks(look));
    }
    e = e.child(gutter(look, numbers.0));
    if let Some(second) = numbers.1 {
        e = e.child(gutter(look, second));
    }
    e = e.child(marker(look, line.kind)).child(content(look, line, decoration, wrap));
    if !view.read_only {
        e = e.child(add_button(look, format!("{key}/add"), view.file.path.clone(), hunk, index, side));
    }
    e
}

/// `CommentSlot`: the cards and editor under a line, on `surface`, 12 sans.
fn slot(look: Look, children: Vec<El>) -> El {
    col().w_full().gap(8.0).px(12.0).py(8.0).fill(look.t.surface).children(children)
}

/// `CommentCard`.
pub fn comment_card(look: Look, comment: &DiffComment, outdated: bool, editable: bool) -> El {
    let t = look.t;
    let id = comment.id.clone();
    let edit_id = comment.id.clone();
    let head =
        row()
            .gap(8.0)
            .center_y()
            .child(
                text(comments::label_for(comment.start, comment.end))
                    .font(crate::workspace::panel::changes::kit::mono(look, 11.0))
                    .color(t.ink3),
            )
            .children(outdated.then(|| {
                text("Outdated").key(format!("diff/comment:{}/outdated", comment.id)).font(ui(look, TEXT_11, REGULAR)).color(t.ink3)
            }));
    let body = text(comment.body.clone())
        .font(ui(look, TEXT_12, REGULAR))
        .color(if outdated { t.ink3 } else { t.ink })
        .w_full()
        .wrap()
        .max_lines(3)
        .mt(2.0);
    let mut actions = row().gap(2.0).center_y();
    if editable && !outdated {
        actions = actions.child(
            icon_button(look, format!("diff/comment:{}/edit", comment.id), &icons::PENCIL_EDIT_02, "Edit comment", false).on_press(
                move |s: &mut State| {
                    let Some(comment) = s.review.diff.comments.iter().find(|c| c.id == edit_id).cloned() else { return };
                    let hunks = s.review.diff.hunks(&comment.path);
                    if let Some((hunk, lines)) = comments::locate(&comment, &hunks) {
                        let side = s.review.prefs.split().then_some(comment.side);
                        s.review.diff.edit(&comment, hunk, &lines, side);
                    }
                },
            ),
        );
    }
    actions = actions.child(
        icon_button(look, format!("diff/comment:{}/delete", comment.id), &icons::DELETE_02, "Delete comment", true).on_press(
            move |s: &mut State| {
                let review = &mut *s.review;
                review.diff.remove(&mut review.prefs, std::slice::from_ref(&id));
                review.diff.draft = None;
            },
        ),
    );
    row()
        .key(format!("diff/comment:{}", comment.id))
        .w_full()
        .gap(8.0)
        .py(6.0)
        .pl(10.0)
        .pr(6.0)
        .radius(RADIUS_CONTROL)
        .fill(t.inset)
        .border(1.0, t.line)
        .child(col().grow(1.0).min_w(0.0).child(head).child(body))
        .child(actions)
}

/// A 24 `IconButton`, ghost or `danger-ghost`.
pub fn icon_button(look: Look, key: String, glyph: &'static rune::Icon, label: &str, danger: bool) -> El {
    let t = look.t;
    row()
        .key(key)
        .role("button")
        .label(label)
        .help(label)
        .size(CONTROL_XS, CONTROL_XS)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(if danger { t.red_tint } else { t.hover })
        .no_window_drag()
        .focusable(true)
        .child(ic(glyph, 14.0, if danger { t.red_ink } else { t.ink2 }))
}

/// `CommentEditor`.
fn editor(look: Look, view: &FileView, draft: &Draft, review: bool) -> El {
    let t = look.t;
    let empty = draft.text.text.trim().is_empty();
    let input = rune::text_input(&draft.text, ui(look, TEXT_12, REGULAR))
        .key("diff/comment-input")
        .label("Comment")
        .placeholder("Leave a comment", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .on_edit(|s: &mut State| &mut s.review.diff.draft.get_or_insert_with(Draft::default).text)
        .on_escape(|s: &mut State, _: &mut Tx| s.review.diff.draft = None)
        .w_full();
    let field = col().w_full().min_h(64.0).px(10.0).py(8.0).radius(RADIUS_CONTROL).fill(t.field).border(1.0, t.line_strong).child(input);
    let path = view.file.path.clone();
    let path_review = view.file.path.clone();
    let add_review = review && draft.editing.is_none();
    let save_label = if add_review { "Add to review" } else { "Comment" };
    let mut buttons = row().w_full().justify_end().gap(8.0).child(
        Button::new("diff/comment-cancel", "Cancel")
            .variant(Variant::Ghost)
            .size(Size::Sm)
            .on_press(|s: &mut State, _: &mut Tx| s.review.diff.draft = None)
            .build(look),
    );
    if add_review {
        let path = path.clone();
        buttons = buttons.child(
            Button::new("diff/comment-chat", "Send to Chat")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .disabled(empty)
                .on_press(move |s: &mut State, _: &mut Tx| save(s, &path))
                .build(look),
        );
    }
    buttons = buttons.child(
        Button::new("diff/comment-save", format!("{save_label} \u{2318}\u{21b5}"))
            .size(Size::Sm)
            .disabled(empty)
            .on_press(
                move |s: &mut State, _: &mut Tx| if add_review { super::review::add_to_review(s, &path_review) } else { save(s, &path) },
            )
            .build(look),
    );
    let submit_path = view.file.path.clone();
    col()
        .key("diff/comment-editor")
        .w_full()
        .gap(8.0)
        .on_key(move |s: &mut State, key: &rune::KeyEvent, _: &mut Tx| {
            if key.key == rune::Key::Enter && (key.mods.cmd || key.mods.ctrl) {
                if s.review.diff.draft.as_ref().is_some_and(|d| !d.text.text.trim().is_empty()) {
                    if add_review { super::review::add_to_review(s, &submit_path) } else { save(s, &submit_path) }
                }
                return true;
            }
            false
        })
        .child(field)
        .child(buttons)
}

/// `save`: the editor's text as a new comment, or the edited comment's new body.
pub fn save(s: &mut State, path: &str) {
    let Some(draft) = s.review.diff.draft.take() else { return };
    let body = draft.text.text.trim().to_string();
    if body.is_empty() {
        return;
    }
    let mode = s.review.shown_mode();
    let review = &mut *s.review;
    if let Some(id) = &draft.editing {
        review.diff.update(&mut review.prefs, id, body);
        return;
    }
    let hunks = review.diff.hunks(path);
    let Some(hunk) = hunks.get(draft.hunk) else { return };
    if let Some(selection) = comments::selection_from_rows(hunk, draft.anchor, draft.head, draft.side) {
        review.diff.add(&mut review.prefs, mode, path, selection, body);
    }
}

fn message(look: Look, words: &str, action: Option<El>) -> El {
    row()
        .w_full()
        .px(16.0)
        .py(24.0)
        .gap(12.0)
        .center()
        .child(text(words.to_string()).font(ui(look, TEXT_12, REGULAR)).color(look.t.ink3))
        .children(action)
}

/// The editor's row: the last row of the draft's range on its side, once the draft is placed.
fn editor_at(view: &FileView) -> Option<(usize, usize)> {
    let draft = view.draft.filter(|draft| draft.path == view.file.path)?;
    let hunk = view.hunks.get(draft.hunk)?;
    let (lo, hi) = draft.range();
    (lo..=hi)
        .rev()
        .find(|index| hunk.lines.get(*index).is_some_and(|line| draft.side.is_none_or(|side| comments::on_side(line, side))))
        .map(|index| (draft.hunk, index))
}

fn under_line(
    look: Look,
    view: &FileView,
    s: &State,
    placed: &HashMap<(usize, usize), Vec<(&DiffComment, bool)>>,
    editor_spot: Option<(usize, usize)>,
    hunk: usize,
    index: usize,
) -> Option<El> {
    let editing = view.draft.and_then(|draft| draft.editing.clone());
    let cards: Vec<El> = placed
        .get(&(hunk, index))
        .into_iter()
        .flatten()
        .filter(|(comment, _)| Some(&comment.id) != editing.as_ref())
        .map(|(comment, outdated)| comment_card(look, comment, *outdated, true))
        .collect();
    let edit =
        (editor_spot == Some((hunk, index))).then(|| view.draft.map(|draft| editor(look, view, draft, view.threads.is_some()))).flatten();
    let _ = s;
    (!cards.is_empty() || edit.is_some()).then(|| slot(look, cards.into_iter().chain(edit).collect()))
}

fn threads_under(s: &State, look: Look, view: &FileView, line: &DiffLine) -> Option<El> {
    let threads = view.threads.as_ref()?;
    let found = comments::threads_on_line(threads, line);
    (!found.is_empty()).then(|| slot(look, found.into_iter().map(|thread| super::review::thread_card(s, look, thread)).collect()))
}

fn unified(
    s: &State,
    look: Look,
    view: &FileView,
    decorations: &HashMap<(usize, usize), Decorated>,
    placed: &HashMap<(usize, usize), Vec<(&DiffComment, bool)>>,
) -> El {
    let spot = editor_at(view);
    let mut body = col().w_full();
    let mut run: Vec<El> = Vec::new();
    let mut runs = 0;
    let mut flush = |body: El, run: &mut Vec<El>| -> El {
        if run.is_empty() {
            return body;
        }
        let rows = std::mem::take(run);
        runs += 1;
        if view.wrap {
            body.children(rows)
        } else {
            body.child(row().key(format!("{}/lines:{runs}", view.key)).w_full().scroll_x().child(col().grow(1.0).children(rows)))
        }
    };
    for (h, hunk) in view.hunks.iter().enumerate() {
        body = flush(body, &mut run);
        body = body.child(hunk_header(look, format!("{}/hunk:{h}", view.key), hunk));
        for (i, line) in hunk.lines.iter().enumerate() {
            let key = format!("{}/row:{h}:{i}", view.key);
            run.push(line_row(
                look,
                view,
                key,
                line,
                (line.old_number, Some(line.new_number)),
                decorations.get(&(h, i)),
                view.wrap,
                (h, i, None),
            ));
            let mut below: Vec<El> = threads_under(s, look, view, line).into_iter().collect();
            if !view.read_only {
                below.extend(under_line(look, view, s, placed, spot, h, i));
            }
            if !below.is_empty() {
                body = flush(body, &mut run);
                body = body.children(below);
            }
        }
    }
    flush(body, &mut run)
}

fn split(
    s: &State,
    look: Look,
    view: &FileView,
    decorations: &HashMap<(usize, usize), Decorated>,
    placed: &HashMap<(usize, usize), Vec<(&DiffComment, bool)>>,
) -> El {
    let t = look.t;
    let spot = editor_at(view);
    let mut body = col().w_full();
    for (h, hunk) in view.hunks.iter().enumerate() {
        body = body.child(hunk_header(look, format!("{}/hunk:{h}", view.key), hunk));
        let index_of = |target: &DiffLine| hunk.lines.iter().position(|line| std::ptr::eq(line, target));
        for (r, pair) in split_rows(hunk).into_iter().enumerate() {
            let half = |line: Option<&DiffLine>, left: bool| -> El {
                let cell = match line {
                    None => el().key(format!("{}/filler:{h}:{r}:{left}", view.key)).w_full().min_h(20.0).h_full().fill(t.inset),
                    Some(line) => {
                        let index = index_of(line).unwrap_or(0);
                        let side = if left { DiffSide::Old } else { DiffSide::New };
                        let number = if left { line.old_number } else { line.new_number };
                        line_row(
                            look,
                            view,
                            format!("{}/cell:{h}:{r}:{}", view.key, if left { "left" } else { "right" }),
                            line,
                            (number, None),
                            decorations.get(&(h, index)),
                            true,
                            (h, index, Some(side)),
                        )
                    }
                };
                let cell = row().w(0.0).grow(1.0).min_w(0.0).child(cell);
                if left { cell.border_sides([0.0, 1.0, 0.0, 0.0], t.line) } else { cell }
            };
            body = body.child(row().w_full().child(half(pair.left, true)).child(half(pair.right, false)));
            let lines = [pair.left, pair.right.filter(|right| !pair.left.is_some_and(|left| std::ptr::eq(left, *right)))];
            for line in lines.into_iter().flatten() {
                body = body.children(threads_under(s, look, view, line));
            }
            if !view.read_only {
                let left = pair.left.and_then(index_of);
                let right = pair.right.and_then(index_of).filter(|right| Some(*right) != left);
                for index in [left, right].into_iter().flatten() {
                    body = body.children(under_line(look, view, s, placed, spot, h, index));
                }
            }
        }
    }
    body
}

/// The card's header.
fn header(look: Look, view: &FileView) -> El {
    let t = look.t;
    let file = view.file;
    let (folder, name) = match file.path.rfind('/') {
        Some(slash) => (&file.path[..slash], &file.path[slash + 1..]),
        None => ("", file.path.as_str()),
    };
    let path = file.path.clone();
    let key = view.key.clone();
    let commit = view.commit.clone();
    let collapse = row()
        .key(format!("{key}/collapse"))
        .role("button")
        .label(if view.collapsed { "Expand file" } else { "Collapse file" })
        .expanded(!view.collapsed)
        .size(CONTROL_XS, CONTROL_XS)
        .ml(-4.0)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .focusable(true)
        .on_press(move |s: &mut State| {
            let (folds, fold) = match &commit {
                Some(sha) => (&mut s.review.comparison.folded, format!("{sha}:{path}")),
                None => (&mut s.review.diff.collapsed, path.clone()),
            };
            if !folds.remove(&fold) {
                folds.insert(fold);
            }
        })
        .child(ic(if view.collapsed { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 }, 14.0, t.ink3));
    let corners = if view.collapsed { [RADIUS_CARD; 4] } else { [RADIUS_CARD, RADIUS_CARD, 0.0, 0.0] };
    row()
        .key(format!("{key}/header"))
        .w_full()
        .h(36.0)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .fill(t.surface)
        .corners(corners)
        .border_sides([0.0, 0.0, if view.collapsed { 0.0 } else { 1.0 }, 0.0], t.line)
        .child(collapse)
        .child(text(name.to_string()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).nowrap())
        .child(text(folder.to_string()).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).truncate_head().grow(1.0).min_w(0.0))
        .children((!file.binary).then(|| counts(look, file.added, file.removed, false)))
        .child(status_box(look, file.status))
}

/// `DiffFile`: the card for `view.file`, with its patch read as `patch`.
pub fn card(s: &State, look: Look, view: FileView, patch: Option<&Read<crate::logic::diff::git::DiffFileResult>>) -> El {
    let t = look.t;
    let file = view.file;
    let body = if view.collapsed {
        None
    } else {
        let path = file.path.clone();
        let commit = view.commit.clone();
        Some(if file.binary {
            message(look, "Binary file", None)
        } else if patch.is_none() && is_large(file) {
            let show = Button::new(format!("{}/show", view.key), "Show diff")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    if let Some(sha) = &commit {
                        crate::workspace::panel::changes::history::show_large(s, sha, &path);
                        return;
                    }
                    s.review.diff.shown_large.insert(path.clone());
                    let source = s.source.clone();
                    s.review.load_diff(source.as_ref());
                })
                .build(look);
            message(look, "This diff is large", Some(show))
        } else {
            match patch {
                None => message(look, "Loading\u{2026}", None),
                Some(read) if read.unread() => message(look, "Loading\u{2026}", None),
                Some(read) => match (read.ok(), read.error()) {
                    (_, Some(error)) => message(look, error, None),
                    (Some(result), _) if result.binary => message(look, "Binary file", None),
                    (Some(result), _) if result.too_large => message(look, "This file's diff is too large to show", None),
                    _ if view.hunks.is_empty() => {
                        let words = if file.status == DiffStatus::Renamed {
                            format!("Renamed from {}", file.old_path.clone().unwrap_or_default())
                        } else {
                            "No content changes".to_string()
                        };
                        message(look, &words, None)
                    }
                    _ => {
                        let decorations = decorate(look, view.hunks, &file.path);
                        let mut placed: HashMap<(usize, usize), Vec<(&DiffComment, bool)>> = HashMap::new();
                        let mut stale = Vec::new();
                        for (comment, outdated) in &view.comments {
                            match (!outdated).then(|| comments::locate(comment, view.hunks)).flatten() {
                                Some((hunk, lines)) => {
                                    placed.entry((hunk, *lines.last().unwrap_or(&0))).or_default().push((comment, false))
                                }
                                None => stale.push(comment_card(look, comment, true, false)),
                            }
                        }
                        let rows = if view.split {
                            split(s, look, &view, &decorations, &placed)
                        } else {
                            unified(s, look, &view, &decorations, &placed)
                        };
                        let loose =
                            view.threads.as_ref().map(|threads| comments::unplaced_threads(threads, view.hunks)).unwrap_or_default();
                        col().w_full().child(rows).children((!stale.is_empty()).then(|| slot(look, stale))).children(
                            (!loose.is_empty())
                                .then(|| slot(look, loose.into_iter().map(|thread| super::review::thread_card(s, look, thread)).collect())),
                        )
                    }
                },
            }
        })
    };
    col()
        .key(view.key.clone())
        .role("group")
        .label(file.path.clone())
        .w_full()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line)
        .clip_rounded(RADIUS_CARD)
        .child(header(look, &view))
        .children(body)
}
