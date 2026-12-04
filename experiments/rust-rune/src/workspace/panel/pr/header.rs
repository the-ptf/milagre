//! The PR header (`Header` in `PullRequestPanel.tsx`): the repository link, the primary merge action, the ⋯ menu,
//! the title, the state pill and author, the branches and counts, the merge status line, the work not in the PR yet
//! and the last write's error; and the Summary/Files tabs with the checks bar (`Tabs`).

use rune::{Color, El, Tx, col, el, row, text};

use super::rules::{ChecksTone, StatusTone, ago, can_merge_now, checks_progress, initials, merge_status, not_in_pr_label, repo_of};
use super::{CONFIRM_SECONDS, Confirm, Tab, send};
use crate::app::State;
use crate::data::review::pr::{MergeMethod, PrWrite, PullRequestDetail, PullState};
use crate::icons;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_15};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::{Layer, Spot};
use crate::workspace::panel::changes::kit::{
    PickRow, Segment, avatar, counts, ic, menu_label, mono, outline_button, picker_popover, segmented, separator, spinner_ring, ui,
};
use crate::workspace::panel::changes::{Mode, surfaces};

pub const MORE_KEY: &str = "pr/more";

fn merge(s: &mut State, admin: bool, tx: &mut Tx) {
    let step = if admin { Confirm::Admin } else { Confirm::Merge };
    let pane = &mut s.review.pr;
    if pane.confirming != Some(step) {
        pane.confirming = Some(step);
        pane.confirm_until = tx.clock() + CONFIRM_SECONDS;
        tx.wake_at(pane.confirm_until);
        return;
    }
    pane.confirming = None;
    let Some(pr) = pane.pr() else { return };
    let method = pane.merge_method(&s.review.prefs, &pr.url);
    send(s, "merge", PrWrite::Merge { method, admin, auto: None }, false);
}

fn auto(s: &mut State, on: bool) {
    let Some(pr) = s.review.pr.pr() else { return };
    let method = s.review.pr.merge_method(&s.review.prefs, &pr.url);
    send(s, "auto", PrWrite::Merge { method, admin: false, auto: Some(on) }, false);
}

fn primary(s: &State, look: Look, pr: &PullRequestDetail) -> Option<El> {
    let t = look.t;
    let pane = &s.review.pr;
    let open = pr.state == PullState::Open;
    let busy = pane.busy.is_some();
    let conflicts = pr.merge_state_status == "DIRTY";
    if open && pr.is_draft {
        return Some(
            outline_button(look, "pr/ready", None, "Ready for review", busy)
                .on_press(|s: &mut State| send(s, "ready", PrWrite::Ready { draft: false }, false)),
        );
    }
    if open && can_merge_now(pr) {
        let label = if pane.busy == Some("merge") {
            "Merging\u{2026}"
        } else if pane.confirming == Some(Confirm::Merge) {
            "Confirm merge"
        } else {
            "Merge"
        };
        let button = if merge_status(pr).tone == StatusTone::Ready {
            Button::new("pr/merge", label)
                .variant(Variant::Primary)
                .size(Size::Sm)
                .icon(&icons::GIT_MERGE)
                .disabled(busy)
                .on_press(|s: &mut State, tx: &mut Tx| merge(s, false, tx))
                .build(look)
        } else {
            outline_button(look, "pr/merge", Some((&icons::GIT_MERGE, 14.0)), label, busy)
                .on_press_tx(|s: &mut State, tx: &mut Tx| merge(s, false, tx))
        };
        return Some(button);
    }
    if open && pr.auto_merge.is_some() {
        return Some(
            row()
                .key("pr/auto-merge")
                .h(CONTROL_SM)
                .px(4.0)
                .gap(6.0)
                .center_y()
                .child(ic(&icons::GIT_MERGE, 13.0, t.ink2))
                .child(text("Merges when ready").font(ui(look, TEXT_12, REGULAR)).color(t.ink2).nowrap()),
        );
    }
    if open && !conflicts {
        return Some(
            outline_button(look, "pr/auto", Some((&icons::GIT_MERGE, 13.0)), "Merge when ready", busy)
                .on_press(|s: &mut State| auto(s, true)),
        );
    }
    None
}

fn more_menu(s: &State, look: Look, pr: &PullRequestDetail, layer: &mut Layer) -> El {
    let t = look.t;
    let pane = &s.review.pr;
    let open = pr.state == PullState::Open;
    let busy = pane.busy.is_some();
    let conflicts = pr.merge_state_status == "DIRTY";
    let method = pane.merge_method(&s.review.prefs, &pr.url);
    let mut rows = col().w_full();
    if open && !pr.is_draft && !can_merge_now(pr) && !conflicts && pr.viewer_can_merge_as_admin {
        let confirming = pane.confirming == Some(Confirm::Admin);
        let row = PickRow {
            description: Some("Skips the rules that block it"),
            disabled: busy,
            ..PickRow::new("pr/more/admin", if confirming { "Confirm merge anyway" } else { "Merge anyway" })
        };
        rows = rows.child(row.build(look, false, move |s: &mut State, tx: &mut Tx| {
            if s.review.pr.confirming == Some(Confirm::Admin) {
                s.review.surfaces.close();
            }
            merge(s, true, tx);
        }));
    }
    if open && pr.auto_merge.is_some() {
        let row = PickRow { disabled: busy, ..PickRow::new("pr/more/auto-off", "Turn off auto-merge") };
        rows = rows.child(row.build(look, false, |s: &mut State, _: &mut Tx| {
            s.review.surfaces.close();
            auto(s, false);
        }));
    }
    if open && !pr.is_draft {
        rows = rows.child(menu_label(look, "Merge method"));
        for entry in MergeMethod::ALL {
            let url = pr.url.clone();
            let row = PickRow { selected: entry == method, ..PickRow::new(format!("pr/more/method:{}", entry.key()), entry.label()) };
            rows = rows.child(row.build(look, true, move |s: &mut State, _: &mut Tx| {
                s.review.pr.method = Some(entry);
                s.review.prefs.save_merge_method(&url, entry);
            }));
        }
        rows = rows.child(separator(look));
        let row = PickRow { disabled: busy, ..PickRow::new("pr/more/draft", "Convert to draft") };
        rows = rows.child(row.build(look, false, |s: &mut State, _: &mut Tx| {
            s.review.surfaces.close();
            send(s, "ready", PrWrite::Ready { draft: true }, false);
        }));
        rows = rows.child(separator(look));
    }
    let url = pr.url.clone();
    rows = rows.child(PickRow::new("pr/more/open", "Open on GitHub").build(look, false, move |s: &mut State, tx: &mut Tx| {
        s.review.surfaces.close();
        let _ = tx.open_url(&url);
    }));
    let url = pr.url.clone();
    rows = rows.child(PickRow::new("pr/more/copy", "Copy link").build(look, false, move |s: &mut State, tx: &mut Tx| {
        s.review.surfaces.close();
        tx.copy(url.clone());
    }));
    let trigger = row()
        .key("pr/more-button")
        .role("button")
        .label("More actions")
        .help("More actions")
        .size(CONTROL_SM, CONTROL_SM)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .child(ic(&icons::MORE_HORIZONTAL, 16.0, t.ink2));
    picker_popover(
        look,
        Spot::of(&s.review.surfaces, MORE_KEY, "More actions"),
        trigger,
        rows,
        220.0,
        true,
        surfaces,
        |_: &mut State, _: &mut Tx| {},
        layer,
    )
}

fn pill(look: Look, pr: &PullRequestDetail) -> Option<El> {
    let t = look.t;
    let (label, glyph, fill, ink) = match pr.state {
        PullState::Merged => ("Merged", &icons::GIT_MERGE, t.purple_tint, t.purple_ink),
        PullState::Closed => ("Closed", &icons::GIT_PULL_REQUEST_CLOSED, t.red_tint, t.red_ink),
        PullState::Open if pr.is_draft => ("Draft", &icons::GIT_PULL_REQUEST_DRAFT, t.hover, t.ink2),
        PullState::Open => return None,
    };
    Some(
        row()
            .key("pr/state-pill")
            .label(label)
            .px(8.0)
            .py(1.0)
            .gap(4.0)
            .center_y()
            .radius(999.0)
            .fill(fill)
            .child(ic(glyph, 11.0, ink))
            .child(text(label).font(ui(look, TEXT_11, SEMIBOLD)).color(ink).nowrap()),
    )
}

fn status_line(look: Look, pr: &PullRequestDetail) -> Option<El> {
    let t = look.t;
    let status = merge_status(pr);
    let (glyph, ink, title) = match status.tone {
        StatusTone::Blocked => (&icons::ALERT_CIRCLE, t.red_ink, t.red_ink),
        StatusTone::Draft => (&icons::GIT_PULL_REQUEST_DRAFT, t.ink3, t.ink),
        StatusTone::Merged => (&icons::GIT_MERGE, t.purple_ink, t.purple_ink),
        StatusTone::Closed => (&icons::GIT_PULL_REQUEST_CLOSED, t.red_ink, t.red_ink),
        StatusTone::Ready | StatusTone::Pending => return None,
    };
    let lead = pr.state == PullState::Open && !pr.is_draft;
    let prefix = if lead { format!("{} \u{b7} ", status.title) } else { String::new() };
    let content = format!("{prefix}{}", status.detail);
    let font = rune::TextStyle { line_height: 16.0, ..ui(look, TEXT_12, REGULAR) };
    let mut spans = Vec::new();
    if lead {
        spans.push(rune::Span { color: Some(title), weight: Some(SEMIBOLD), ..rune::Span::new(0, prefix.len()) });
    }
    Some(
        row()
            .key("pr/status")
            .label(status.title)
            .w_full()
            .gap(6.0)
            .child(row().h(16.0).center_y().child(ic(glyph, 13.0, ink)))
            .child(rune::rich(content, spans).font(font).color(t.ink2).max_lines(2).grow(1.0).min_w(0.0)),
    )
}

/// `Header`.
pub fn view(s: &State, look: Look, pr: &PullRequestDetail, layer: &mut Layer) -> El {
    let t = look.t;
    let review = &s.review;
    let pane = &review.pr;
    let open = pr.state == PullState::Open;
    let repo = repo_of(&pr.url).unwrap_or_else(|| review.target.project.clone());
    let url = pr.url.clone();
    let link = row()
        .key("pr/link")
        .role("link")
        .label(format!("{repo} #{}", pr.number))
        .min_w(0.0)
        .gap(4.0)
        .center_y()
        .no_window_drag()
        .focusable(true)
        .on_press_tx(move |_: &mut State, tx: &mut Tx| {
            let _ = tx.open_url(&url);
        })
        .child(text(repo).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).truncate().min_w(0.0))
        .child(text(format!("#{}", pr.number)).font(ui(look, TEXT_12, REGULAR)).color(t.accent_ink).nowrap())
        .child(ic(&icons::LINK_SQUARE_02, 11.0, t.accent_ink));
    let top = row()
        .w_full()
        .min_w(0.0)
        .gap(8.0)
        .center_y()
        .child(link)
        .child(el().grow(1.0))
        .children(primary(s, look, pr))
        .child(more_menu(s, look, pr, layer));
    let title = text(pr.title.clone()).key("pr/title").role("heading").font(ui(look, TEXT_15, SEMIBOLD)).color(t.ink).w_full().wrap();
    let now = pane.now_ms();
    let meta = row()
        .key("pr/meta")
        .w_full()
        .min_w(0.0)
        .gap(6.0)
        .center_y()
        .children(pill(look, pr))
        .child(avatar(look, &initials(&pr.author), 20.0))
        .child(text(pr.author.clone()).font(ui(look, TEXT_12, SEMIBOLD)).color(t.ink).nowrap())
        .child(
            text(format!("\u{b7} updated {}", ago(pr.updated_at, now)))
                .font(ui(look, TEXT_12, REGULAR))
                .color(t.ink3)
                .truncate()
                .min_w(0.0),
        );
    let branch = rune::rich(
        format!("{} \u{2190} {}", pr.base_ref_name, pr.head_ref_name),
        vec![rune::Span { color: Some(t.ink2), ..rune::Span::new(0, pr.base_ref_name.len()) }],
    )
    .font(mono(look, 11.0))
    .color(t.ink3)
    .help(format!("{} \u{2190} {}", pr.base_ref_name, pr.head_ref_name))
    .truncate()
    .min_w(0.0);
    let files = format!("{} file{}", pr.changed_files, if pr.changed_files == 1 { "" } else { "s" });
    let branches = row()
        .key("pr/branches")
        .w_full()
        .min_w(0.0)
        .gap(6.0)
        .center_y()
        .child(branch)
        .child(el().grow(1.0))
        .child(text(files).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).nowrap())
        .child(counts(look, pr.additions, pr.deletions, false));
    let not_in_pr = if open { not_in_pr_label(review.files(Mode::Uncommitted).len(), pr.local_commits as usize) } else { String::new() };
    let local = (!not_in_pr.is_empty()).then(|| {
        let words = format!("{} not in the PR yet", not_in_pr.replace(" \u{b7} ", " and "));
        row()
            .key("pr/local")
            .role("button")
            .label(words.clone())
            .min_w(0.0)
            .mx(-4.0)
            .px(4.0)
            .gap(6.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .hover(t.hover)
            .no_window_drag()
            .focusable(true)
            .on_press(|s: &mut State| {
                let source = s.source.clone();
                s.review.choose_tab(source.as_ref(), None);
            })
            .child(ic(&icons::CLOUD_UPLOAD, 13.0, t.ink3))
            .child(text(words).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).truncate().min_w(0.0))
            .child(ic(&icons::ARROW_RIGHT_01, 12.0, t.ink3))
    });
    let error = pane.write_error.as_ref().map(|error| {
        text(error.clone())
            .key("pr/write-error")
            .font(rune::TextStyle { line_height: 16.0, ..ui(look, TEXT_12, REGULAR) })
            .color(t.red_ink)
            .w_full()
            .wrap()
    });
    col()
        .key("pr/identity")
        .w_full()
        .px(12.0)
        .py(12.0)
        .gap(8.0)
        .child(top)
        .child(title)
        .child(meta)
        .child(branches)
        .children(status_line(look, pr))
        .children(local.map(|local| row().child(local)))
        .children(error)
}

fn segment_color(t: &crate::theme::Theme, key: usize) -> Color {
    match key {
        0 => t.green,
        1 => t.ink3.alpha(t.ink3.a * 0.4),
        2 => t.red,
        _ => t.orange.alpha(t.orange.a * 0.4),
    }
}

/// `Tabs`: Summary | Files, the checks' words and their split bar.
pub fn tabs(look: Look, pr: &PullRequestDetail, tab: Tab) -> El {
    let t = look.t;
    let progress = checks_progress(&pr.checks);
    let selected = if tab == Tab::Files { 1 } else { 0 };
    let options = [Segment { label: "Summary", count: None }, Segment { label: "Files", count: Some(pr.changed_files as usize) }];
    let segmented = segmented(look, "pr/tab", "Pull request view", &options, selected, |s: &mut State, i: usize, _: &mut Tx| {
        s.review.pr.tab = if i == 1 { Tab::Files } else { Tab::Summary };
    });
    let status = (!progress.label.is_empty()).then(|| {
        let color = match progress.tone {
            ChecksTone::Fail => t.red_ink,
            ChecksTone::Pass => t.green_ink,
            _ => t.ink2,
        };
        let lead = match progress.tone {
            ChecksTone::Running => spinner_ring(look, 13.0, t.orange),
            ChecksTone::Fail => ic(&icons::CANCEL_CIRCLE, 13.0, color),
            _ => ic(&icons::CHECKMARK_CIRCLE_02, 13.0, color),
        };
        row()
            .key("pr/checks-status")
            .label(progress.label.clone())
            .pt(4.0)
            .gap(6.0)
            .center_y()
            .child(lead)
            .child(text(progress.label.clone()).font(ui(look, TEXT_12, REGULAR)).color(color).nowrap())
    });
    let bar = (progress.total > 0).then(|| {
        let parts = [progress.passed, progress.skipped, progress.failed, progress.running];
        let mut bar = row().key("pr/checks-bar").a11y_hidden().w_full().h(4.0).gap(2.0);
        for (i, n) in parts.into_iter().enumerate() {
            if n > 0 {
                bar = bar
                    .child(el().key(format!("pr/checks-segment:{i}")).w(0.0).grow(n as f32).h_full().radius(2.0).fill(segment_color(t, i)));
            }
        }
        bar
    });
    col().key("pr/tabs").w_full().px(12.0).pt(12.0).pb(4.0).gap(8.0).child(segmented).children(status).children(bar)
}
