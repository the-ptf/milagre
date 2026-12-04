//! The diff in place of the Chat (`DiffView` and `DiffBar` in `ChangesChrome.tsx`, `DiffToolbar` in
//! `DiffPrefs.tsx`): Back to the Chat and "Send N comments" on the left, Unified, Split, Wrap and Refresh on the
//! right, then the comments whose file left the list and every file's card; the review bar floats over it in PR
//! mode.

use rune::{El, ScrollSpec, Tx, col, el, row, text};

use super::file::{self, FileView, comment_card};
use crate::app::{PanelTab, State};
use crate::icons;
use crate::logic::diff::git::DiffFilesResult;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_13};
use crate::ui::button::{Button, DISABLED_OPACITY};
use crate::ui::overlay::Layer;
use crate::workspace::panel::changes::Mode;
use crate::workspace::panel::changes::kit::{ic, mono, spinner_ring, ui};
use crate::workspace::{CARD_BORDER, CARD_RADIUS};

fn tool(look: Look, key: &str, glyph: &'static rune::Icon, label: &str, active: bool, disabled: bool) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .help(label)
        .checked(active)
        .size(CONTROL_SM, CONTROL_SM)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(ic(glyph, 16.0, if active { t.ink } else { t.ink2 }));
    let e = if active { e.fill(t.hover2) } else { e };
    if disabled { e.disabled(true).opacity(DISABLED_OPACITY) } else { e.hover(t.hover).focusable(true) }
}

/// `DiffToolbar`.
fn toolbar(s: &State, look: Look) -> El {
    let prefs = &s.review.prefs;
    let split = prefs.split();
    row()
        .key("diff/toolbar")
        .gap(2.0)
        .center_y()
        .child(tool(look, "diff/layout:unified", &icons::LAYOUT_TOP, "Unified", !split, false).on_press(|s: &mut State| {
            s.review.prefs.set_split(false);
            s.review.diff.draft = None;
        }))
        .child(tool(look, "diff/layout:split", &icons::LAYOUT_2_COLUMN, "Split", split, false).on_press(|s: &mut State| {
            s.review.prefs.set_split(true);
            s.review.diff.draft = None;
        }))
        .child(el().mx(4.0).h(16.0).w(1.0).fill(look.t.line).a11y_hidden())
        .child(
            tool(
                look,
                "diff/wrap",
                &icons::TEXT_WRAP,
                if split { "Split view always wraps" } else { "Wrap lines" },
                split || prefs.wrap(),
                split,
            )
            .on_press(|s: &mut State| {
                let wrap = s.review.prefs.wrap();
                s.review.prefs.set_wrap(!wrap);
            }),
        )
        .child(tool(look, "diff/refresh", &icons::REFRESH, "Refresh", false, false).on_press(|s: &mut State| {
            let source = s.source.clone();
            s.review.refresh(source.as_ref());
            s.review.load_diff(source.as_ref());
        }))
}

/// `DiffBar`.
fn bar(s: &State, look: Look) -> El {
    let t = look.t;
    let chat = s.model.chat.title.clone();
    let label = if chat.is_empty() { "Back".to_string() } else { chat };
    let tip = if label == "Back" { label.clone() } else { format!("Back to {label}") };
    let back = row()
        .key("diff/back")
        .role("button")
        .label(tip.clone())
        .help(tip)
        .h(CONTROL_SM)
        .max_w(480.0)
        .min_w(0.0)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .focusable(true)
        .on_press(|s: &mut State| s.review.close_diff())
        .child(ic(&icons::ARROW_LEFT_02, 14.0, t.ink3))
        .child(text(label).font(ui(look, TEXT_13, MEDIUM)).color(t.ink).truncate().min_w(0.0));
    let mode = s.review.shown_mode();
    let count = s.review.diff.sendable(mode, &s.review.diff_files()).len();
    let send = (count > 0).then(|| {
        Button::new("diff/send", if count == 1 { "Send 1 comment".to_string() } else { format!("Send {count} comments") })
            .on_press(|s: &mut State, _: &mut Tx| super::send_comments(s))
            .build(look)
    });
    row()
        .key("diff/bar")
        .w_full()
        .h(32.0)
        .px(12.0)
        .mt(7.0)
        .justify_between()
        .center_y()
        .child(row().min_w(0.0).gap(8.0).center_y().child(back).children(send))
        .child(toolbar(s, look))
}

fn list_ready(s: &State) -> bool {
    match s.review.shown_mode() {
        Mode::Pr => s.review.pr.detail.ok().is_some(),
        Mode::Uncommitted => matches!(s.review.uncommitted.ok(), Some(DiffFilesResult::Repo(_))),
        Mode::Committed => matches!(s.review.committed.ok(), Some(DiffFilesResult::Repo(_))),
    }
}

/// The diff, in a card where the Chat's card goes, while it shows for the open Chat with the Changes panel open.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let _ = layer;
    let review = &s.review;
    if !review.diff.open || !s.panel_open || s.panel_tab != PanelTab::PullRequest {
        return None;
    }
    let t = look.t;
    let mode = review.shown_mode();
    let files = review.diff_files();
    let split = review.prefs.split();
    let wrap = split || review.prefs.wrap();
    let pr = (mode == Mode::Pr).then(|| review.pr.pr()).flatten();
    let shown = review.diff.shown(mode);
    let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
    let orphans: Vec<El> = if list_ready(s) {
        shown
            .iter()
            .filter(|comment| !paths.contains(&comment.path.as_str()))
            .map(|comment| {
                col()
                    .w_full()
                    .gap(4.0)
                    .child(text(comment.path.clone()).font(mono(look, 11.0)).color(t.ink3).truncate_head().w_full())
                    .child(comment_card(look, comment, true, false))
            })
            .collect()
    } else {
        Vec::new()
    };
    let mut content = col().w_full().gap(12.0);
    if files.is_empty() {
        content = content.child(if list_ready(s) {
            text("No changes to show")
                .key("diff/empty")
                .font(ui(look, TEXT_13, MEDIUM))
                .color(t.ink2)
                .w_full()
                .align(rune::Align::Center)
                .py(64.0)
        } else {
            row()
                .key("diff/loading")
                .role("status")
                .w_full()
                .py(64.0)
                .gap(8.0)
                .center()
                .child(spinner_ring(look, 12.0, t.ink3))
                .child(text("Loading changes\u{2026}").font(ui(look, TEXT_13, REGULAR)).color(t.ink3))
        });
    }
    if !orphans.is_empty() {
        content = content.child(
            col()
                .key("diff/orphans")
                .w_full()
                .radius(RADIUS_CARD)
                .fill(t.surface)
                .border(1.0, t.line)
                .clip_rounded(RADIUS_CARD)
                .child(col().w_full().gap(8.0).px(12.0).py(8.0).children(orphans)),
        );
    }
    for entry in &files {
        let hunks = review.diff.hunks(&entry.path);
        let comments = shown
            .iter()
            .filter(|comment| comment.path == entry.path)
            .map(|comment| (*comment, review.diff.outdated(comment, &files)))
            .collect();
        let threads = pr.as_ref().map(|pr| pr.threads.iter().filter(|thread| thread.path == entry.path).collect::<Vec<_>>());
        let view = FileView {
            file: entry,
            hunks: &hunks,
            split,
            wrap,
            collapsed: review.diff.collapsed.contains(&entry.path),
            comments,
            draft: review.diff.draft.as_ref().filter(|draft| draft.path == entry.path),
            threads,
            read_only: false,
            commit: None,
            key: format!("diff/file:{}", entry.path),
        };
        content = content.child(file::card(s, look, view, review.diff.patches.get(&entry.path)));
    }
    let review_bar = pr.as_ref().and_then(|_| super::review::review_bar(s, look));
    let scroll = col()
        .key("diff/scroll")
        .role("region")
        .label("Diff")
        .grow(1.0)
        .w_full()
        .min_h(0.0)
        .px(12.0)
        .pb(16.0)
        .scroll(ScrollSpec::default())
        .child(content)
        .children(review_bar.is_some().then(|| el().h(80.0).a11y_hidden()));
    let body = col().grow(1.0).w_full().min_h(0.0).child(bar(s, look)).child(scroll.mt(8.0));
    let floating =
        review_bar.map(|surface| row().absolute(0.0, 0.0).w_full().h_full().justify_center().items_end().pb(16.0).child(surface));
    Some(
        col()
            .key("diff-card")
            .grow(1.0)
            .w(0.0)
            .min_w(0.0)
            .h_full()
            .fill(t.page)
            .corners([CARD_RADIUS, CARD_RADIUS, 0.0, 0.0])
            .border_sides([CARD_BORDER, CARD_BORDER, 0.0, CARD_BORDER], t.line)
            .clip_corners([CARD_RADIUS, CARD_RADIUS, 0.0, 0.0])
            .child(body)
            .children(floating),
    )
}

/// The label "Files" the tests read on hunk headers' font size.
pub const HUNK_TEXT: rune::TextStyle = TEXT_11;
