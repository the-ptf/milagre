//! The PR Summary (`Summary` in `PullRequestPanel.tsx` and `pr/Properties.tsx`): the Reviewers and Labels rows with
//! their pickers, then the Description, Checks and Comments sections.

use rune::{El, Tx, col, el, row, text};

use super::rules::{ago, initials, open_threads};
use super::send;
use crate::app::State;
use crate::data::review::pr::{Comment, Label, Outcome, PrWrite, PullRequestDetail, PullState, RepoLabel, Reviewer, ReviewerState, Thread};
use crate::icons;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_XS, RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13};
use crate::ui::overlay::{Layer, Spot};
use crate::workspace::panel::changes::kit::{
    PickRow, avatar, hairline, ic, label_chip, mono, picker_empty, picker_popover, picker_search, ui,
};
use crate::workspace::panel::changes::surfaces;

pub const REVIEWERS_KEY: &str = "pr/reviewers-add";
pub const LABELS_KEY: &str = "pr/labels-add";

fn matches(text: &str, query: &str) -> bool {
    text.to_lowercase().contains(query.trim().to_lowercase().as_str())
}

/// `Property`: a 14 glyph, the 76-wide label, the wrapping value and the action, each on a 32 line.
fn property(look: Look, key: &str, glyph: &'static rune::Icon, label: &str, value: El, action: Option<El>) -> El {
    let t = look.t;
    row()
        .key(key)
        .label(label)
        .w_full()
        .min_h(32.0)
        .gap(8.0)
        .child(row().h(32.0).center_y().child(ic(glyph, 14.0, t.ink3)))
        .child(row().h(32.0).w(76.0).center_y().child(text(label).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).nowrap()))
        .child(row().grow(1.0).min_w(0.0).min_h(32.0).py(4.0).gap(6.0).center_y().wrap().child(value))
        .children(action.map(|action| row().h(32.0).center_y().child(action)))
}

fn add_button(look: Look, key: &str, glyph: &'static rune::Icon, label: &str, open: bool) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .help(label)
        .size(CONTROL_XS, CONTROL_XS)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag();
    let e = if open { e.fill(t.hover2) } else { e.hover(t.hover) };
    e.child(ic(glyph, 14.0, if open { t.ink } else { t.ink3 }))
}

fn badge(look: Look, state: ReviewerState) -> Option<El> {
    let t = look.t;
    let (glyph, fill, ink) = match state {
        ReviewerState::Approved => (&icons::TICK_02, t.green_ink, t.on_green),
        ReviewerState::ChangesRequested => (&icons::CANCEL_01, t.red_ink, t.on_red),
        ReviewerState::Commented => (&icons::COMMENT_01, t.field, t.ink2),
        ReviewerState::Requested => (&icons::CLOCK_01, t.field, t.ink2),
        ReviewerState::Dismissed => return None,
    };
    Some(el().key("badge").absolute(12.0, 12.0).size(18.0, 18.0).center().radius(9.0).fill(t.surface).a11y_hidden().child(
        el().size(14.0, 14.0).center().radius(7.0).fill(fill).child(rune::icon(glyph, 12.0).icon_stroke_scale(2.0 / 1.8).color(ink)),
    ))
}

fn reviewer_avatar(look: Look, reviewer: &Reviewer) -> El {
    let t = look.t;
    let face = if reviewer.team {
        el().size(20.0, 20.0).center().radius(10.0).fill(t.field).child(ic(&icons::USER_GROUP, 14.0, t.ink2))
    } else {
        avatar(look, &initials(&reviewer.login), 20.0)
    };
    el().size(20.0, 20.0).child(face).children(badge(look, reviewer.state))
}

fn reviewers(s: &State, look: Look, pr: &PullRequestDetail, layer: &mut Layer) -> El {
    let t = look.t;
    let pane = &s.review.pr;
    let value = if pr.reviewers.is_empty() {
        text("None yet").font(ui(look, TEXT_12, REGULAR)).color(t.ink3)
    } else {
        let mut faces = row().pl(2.0).gap(12.0).center_y();
        for reviewer in &pr.reviewers {
            let face = row()
                .key(format!("pr/reviewer:{}", reviewer.login))
                .label(format!("{} \u{b7} {}", reviewer.login, reviewer.state.label()))
                .help(format!("{} \u{b7} {}", reviewer.login, reviewer.state.label()))
                .opacity(if reviewer.stale { 0.6 } else { 1.0 })
                .child(reviewer_avatar(look, reviewer));
            faces = faces.child(face);
        }
        faces
    };
    let action = (pr.state == PullState::Open).then(|| {
        let spot = Spot::of(&s.review.surfaces, REVIEWERS_KEY, "Request reviewers");
        let trigger = add_button(look, "pr/reviewers-add-button", &icons::USER_ADD_01, "Request reviewers", spot.open);
        let query = pane.query.text.clone();
        let mut logins: Vec<String> = pr.reviewers.iter().map(|r| r.login.clone()).collect();
        for login in pane.candidates.ok().into_iter().flatten() {
            if !logins.contains(login) {
                logins.push(login.clone());
            }
        }
        logins.retain(|login| *login != pr.author && matches(login, &query));
        let mut panel = col()
            .w_full()
            .child(picker_search(look, "pr/reviewers-search", &pane.query, "Search people", |s: &mut State| &mut s.review.pr.query));
        if logins.is_empty() {
            let empty = pane
                .candidates
                .error()
                .map(str::to_owned)
                .unwrap_or_else(|| if pane.candidates.loading() { "Loading\u{2026}".into() } else { "No one found".into() });
            panel = panel.child(picker_empty(look, &empty));
        }
        for login in logins {
            let current = pr.reviewers.iter().find(|r| r.login == login);
            let reviewed = current.is_some_and(|r| r.state != ReviewerState::Requested);
            let face = match current {
                Some(r) if r.team => el().size(18.0, 18.0).center().radius(9.0).fill(t.field).child(ic(&icons::USER_GROUP, 12.0, t.ink2)),
                _ => avatar(look, &initials(&login), 18.0),
            };
            let pick = PickRow {
                lead: Some(face),
                description: reviewed.then(|| current.map(|r| r.state.label())).flatten(),
                selected: current.is_some(),
                disabled: reviewed,
                ..PickRow::new(format!("pr/reviewer-option:{login}"), &login)
            };
            let add = current.is_none();
            let who = login.clone();
            panel = panel.child(pick.build(look, true, move |s: &mut State, _: &mut Tx| {
                let write = if add {
                    PrWrite::Reviewers { add: vec![who.clone()], remove: vec![] }
                } else {
                    PrWrite::Reviewers { add: vec![], remove: vec![who.clone()] }
                };
                send(s, "reviewers", write, true);
            }));
        }
        picker_popover(look, spot, trigger, panel, 256.0, false, surfaces, open_reviewers, layer)
    });
    property(look, "pr/reviewers", &icons::USER_GROUP, "Reviewers", value, action)
}

fn open_reviewers(s: &mut State, _: &mut Tx) {
    s.review.pr.query = rune::TextEdit::default();
    let pane = &mut s.review.pr;
    if pane.candidates.ok().is_some() || pane.candidates.loading() {
        return;
    }
    if let Some(cwd) = pane.cwd.clone() {
        let source = s.source.clone();
        s.review.pr.candidates.start(source.pr_reviewer_candidates(cwd));
    }
}

fn open_labels(s: &mut State, _: &mut Tx) {
    s.review.pr.query = rune::TextEdit::default();
    let pane = &mut s.review.pr;
    if pane.labels.ok().is_some() || pane.labels.loading() {
        return;
    }
    if let Some(cwd) = pane.cwd.clone() {
        let source = s.source.clone();
        s.review.pr.labels.start(source.pr_labels(cwd));
    }
}

fn labels(s: &State, look: Look, pr: &PullRequestDetail, layer: &mut Layer) -> El {
    let t = look.t;
    let pane = &s.review.pr;
    let value = if pr.labels.is_empty() {
        text("None yet").font(ui(look, TEXT_12, REGULAR)).color(t.ink3)
    } else {
        row()
            .gap(6.0)
            .wrap()
            .children(pr.labels.iter().map(|label| label_chip(look, format!("pr/label:{}", label.name), &label.name, &label.color)))
    };
    let action = (pr.state == PullState::Open).then(|| {
        let spot = Spot::of(&s.review.surfaces, LABELS_KEY, "Edit labels");
        let trigger = add_button(look, "pr/labels-add-button", &icons::PLUS_SIGN, "Edit labels", spot.open);
        let query = pane.query.text.clone();
        let all: Vec<RepoLabel> = pane.labels.ok().cloned().unwrap_or_else(|| {
            pr.labels
                .iter()
                .map(|label| RepoLabel { name: label.name.clone(), color: label.color.clone(), description: String::new() })
                .collect()
        });
        let shown: Vec<&RepoLabel> = all.iter().filter(|label| matches(&label.name, &query)).collect();
        let mut panel = col()
            .w_full()
            .child(picker_search(look, "pr/labels-search", &pane.query, "Search labels", |s: &mut State| &mut s.review.pr.query));
        if shown.is_empty() {
            let empty = pane
                .labels
                .error()
                .map(str::to_owned)
                .unwrap_or_else(|| if pane.labels.loading() { "Loading\u{2026}".into() } else { "No labels".into() });
            panel = panel.child(picker_empty(look, &empty));
        }
        for label in shown {
            let selected = pr.labels.iter().any(|entry| entry.name == label.name);
            let dot = el().size(8.0, 8.0).radius(4.0).fill(rune::color::hex(&format!("#{}", label.color)).unwrap_or(t.ink3));
            let pick = PickRow {
                lead: Some(dot),
                description: Some(label.description.as_str()).filter(|d| !d.is_empty()),
                selected,
                ..PickRow::new(format!("pr/label-option:{}", label.name), &label.name)
            };
            let entry = Label { name: label.name.clone(), color: label.color.clone() };
            panel = panel.child(pick.build(look, true, move |s: &mut State, _: &mut Tx| {
                let write = if selected {
                    PrWrite::Labels { add: vec![], remove: vec![entry.name.clone()] }
                } else {
                    PrWrite::Labels { add: vec![entry.clone()], remove: vec![] }
                };
                send(s, "labels", write, true);
            }));
        }
        picker_popover(look, spot, trigger, panel, 256.0, false, surfaces, open_labels, layer)
    });
    property(look, "pr/labels", &icons::TAG_01, "Labels", value, action)
}

/// `Section`: a disclosure header (12 chevron, 13 medium label, 12 `ink-3` meta) with an action, and its content.
fn section(
    look: Look,
    key: &str,
    (label, meta): (&str, Option<String>),
    open: bool,
    toggle: fn(&mut State),
    action: Option<El>,
    content: El,
) -> El {
    let t = look.t;
    let head = row()
        .key(format!("{key}/toggle"))
        .role("button")
        .label(label)
        .expanded(open)
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(6.0)
        .center_y()
        .no_window_drag()
        .focusable(true)
        .on_press(move |s: &mut State| toggle(s))
        .child(ic(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, 12.0, t.ink3))
        .child(text(label).font(ui(look, TEXT_13, MEDIUM)).color(t.ink2).nowrap())
        .children(meta.map(|meta| text(meta).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).truncate().min_w(0.0)));
    col()
        .key(key)
        .w_full()
        .child(row().h(32.0).px(4.0).gap(8.0).center_y().child(head).children(if open { action } else { None }))
        .children(open.then(|| col().w_full().px(4.0).pb(12.0).child(content)))
}

fn check_icon(look: Look, outcome: Outcome) -> El {
    let t = look.t;
    match outcome {
        Outcome::Pass => ic(&icons::CHECKMARK_CIRCLE_02, 13.0, t.green_ink),
        Outcome::Fail => ic(&icons::CANCEL_CIRCLE, 13.0, t.red_ink),
        Outcome::Running => ic(&icons::LOADING_03, 13.0, t.orange_ink),
        Outcome::Skipped => ic(&icons::MINUS_SIGN_CIRCLE, 13.0, t.ink3),
        Outcome::Neutral => ic(&icons::CIRCLE, 13.0, t.ink3),
    }
}

fn checks(look: Look, pr: &PullRequestDetail) -> El {
    let t = look.t;
    let mut sorted = pr.checks.clone();
    sorted.sort_by_key(|check| check.outcome.order());
    col().w_full().gap(2.0).children(sorted.into_iter().enumerate().map(|(i, check)| {
        let name = match &check.workflow {
            Some(workflow) => rune::rich(
                format!("{workflow} / {}", check.name),
                vec![rune::Span { color: Some(t.ink3), ..rune::Span::new(0, workflow.len() + 3) }],
            ),
            None => text(check.name.clone()),
        };
        let url = check.url.clone();
        let line = row()
            .key(format!("pr/check:{i}"))
            .role("link")
            .label(check.name.clone())
            .w_full()
            .h(CONTROL_XS)
            .px(4.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .hover(t.hover)
            .no_window_drag()
            .child(check_icon(look, check.outcome))
            .child(name.font(ui(look, TEXT_12, REGULAR)).color(t.ink2).truncate().grow(1.0).min_w(0.0))
            .children(check.url.as_ref().map(|_| ic(&icons::LINK_SQUARE_02, 11.0, t.ink3)));
        match url {
            Some(url) => line.focusable(true).on_press_tx(move |_: &mut State, tx: &mut Tx| {
                let _ = tx.open_url(&url);
            }),
            None => line,
        }
    }))
}

/// A comment card's items: open threads (their comments that are not pending) and the PR's own comments, by the
/// time of their last comment.
pub fn comment_items(pr: &PullRequestDetail, newest: bool) -> Vec<(Option<&Thread>, Vec<&Comment>)> {
    let mut items: Vec<(Option<&Thread>, Vec<&Comment>)> =
        open_threads(pr).into_iter().map(|thread| (Some(thread), thread.comments.iter().filter(|c| !c.pending).collect())).collect();
    items.extend(pr.comments.iter().filter(|c| !c.pending).map(|comment| (None, vec![comment])));
    let at = |item: &(Option<&Thread>, Vec<&Comment>)| item.1.last().map_or(0, |c| c.created_at);
    items.sort_by(|a, b| if newest { at(b).cmp(&at(a)) } else { at(a).cmp(&at(b)) });
    items
}

fn comment_card(s: &State, look: Look, thread: Option<&Thread>, comments: &[&Comment]) -> El {
    let t = look.t;
    let now = s.review.pr.now_ms();
    let key = match thread {
        Some(thread) => format!("pr/open-thread:{}", thread.id),
        None => format!("pr/comment:{}", comments.first().map_or("", |c| c.id.as_str())),
    };
    let mut card = col().key(key.clone()).w_full().gap(8.0).padding(12.0).radius(RADIUS_CARD).fill(t.inset).border(1.0, t.line);
    for (index, comment) in comments.iter().enumerate() {
        let head = row()
            .w_full()
            .min_w(0.0)
            .gap(6.0)
            .center_y()
            .child(avatar(look, &initials(&comment.author), 20.0))
            .child(text(comment.author.clone()).font(ui(look, TEXT_12, SEMIBOLD)).color(t.ink).truncate().min_w(0.0))
            .child(text(ago(comment.created_at, now)).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).nowrap());
        let path = (index == 0).then_some(thread).flatten().map(|thread| {
            let place = match thread.line {
                Some(line) => format!("{}:{line}", thread.path),
                None => thread.path.clone(),
            };
            let file = thread.path.clone();
            text(place)
                .key(format!("{key}/path"))
                .role("button")
                .font(mono(look, 11.0))
                .color(t.ink3)
                .truncate_head()
                .w_full()
                .no_window_drag()
                .focusable(true)
                .on_press(move |s: &mut State| {
                    let source = s.source.clone();
                    s.review.open_file(source.as_ref(), &file);
                })
        });
        let body = crate::markdown::pull_request_text(s, look, &format!("{key}/body:{index}"), &comment.body);
        let mut item = col().w_full().gap(6.0).child(head).children(path).child(body);
        if index > 0 {
            item = item.pt(8.0).border_sides([1.0, 0.0, 0.0, 0.0], t.line);
        }
        card = card.child(item);
    }
    card
}

fn comments(s: &State, look: Look, items: &[(Option<&Thread>, Vec<&Comment>)]) -> El {
    if items.is_empty() {
        return text("No comments yet.").key("pr/comments-empty").font(ui(look, TEXT_12, REGULAR)).color(look.t.ink3).px(4.0);
    }
    col().w_full().gap(8.0).children(items.iter().map(|(thread, comments)| comment_card(s, look, *thread, comments)))
}

/// `Summary`.
pub fn view(s: &State, look: Look, pr: &PullRequestDetail, layer: &mut Layer) -> El {
    let t = look.t;
    let pane = &s.review.pr;
    let description = if pr.body.trim().is_empty() {
        text("No description.").font(ui(look, TEXT_12, REGULAR)).color(t.ink3)
    } else {
        crate::markdown::pull_request_text(s, look, "pr/description-body", &pr.body)
    };
    let items = comment_items(pr, pane.newest);
    let sort = (items.len() > 1).then(|| {
        let newest = pane.newest;
        row()
            .key("pr/comments-sort")
            .role("button")
            .label(if newest { "Newest first" } else { "Oldest first" })
            .h(CONTROL_XS)
            .px(4.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .hover(t.hover)
            .no_window_drag()
            .focusable(true)
            .on_press(|s: &mut State| s.review.pr.newest = !s.review.pr.newest)
            .child(ic(&icons::ARROW_UP_DOWN, 12.0, t.ink2))
            .child(text(if newest { "Newest first" } else { "Oldest first" }).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).nowrap())
    });
    let sections = col()
        .w_full()
        .px(8.0)
        .pt(6.0)
        .child(section(
            look,
            "pr/description",
            ("Description", None),
            pane.description_open,
            |s| s.review.pr.description_open = !s.review.pr.description_open,
            None,
            col().w_full().child(description),
        ))
        .child(section(
            look,
            "pr/checks",
            ("Checks", pr.checks.is_empty().then(|| "None".to_string())),
            pane.checks_open,
            |s| s.review.pr.checks_open = !s.review.pr.checks_open,
            None,
            checks(look, pr),
        ))
        .child(section(
            look,
            "pr/comments",
            ("Comments", Some(items.len().to_string())),
            pane.comments_open,
            |s| s.review.pr.comments_open = !s.review.pr.comments_open,
            sort,
            comments(s, look, &items),
        ));
    col()
        .key("pr/summary")
        .w_full()
        .child(col().w_full().px(12.0).py(8.0).child(reviewers(s, look, pr, layer)).child(labels(s, look, pr, layer)))
        .child(hairline(look))
        .child(sections)
}
