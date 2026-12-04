//! The PR review in the diff (`PullRequestReview.tsx` and `usePrReviewActions.ts`): a thread card under its line
//! (author, age, state; the comments; Reply, Resolve, Fix in Chat; deleting a pending comment), adding a line comment
//! to the viewer's pending review, and the review bar that submits it with a verdict.

use rune::{El, Tx, col, el, row, text};

use super::comments;
use super::file::icon_button;
use crate::app::State;
use crate::data::review::pr::{PrWrite, ReviewEvent, Side, Thread};
use crate::icons;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::panel::changes::kit::ui;
use crate::workspace::panel::pr::rules::{ThreadState, age, thread_fix_message, thread_state};
use crate::workspace::panel::pr::send;

/// `addToReview`: the draft as a comment in the viewer's pending review on GitHub.
pub fn add_to_review(s: &mut State, path: &str) {
    let Some(draft) = s.review.diff.draft.take() else { return };
    let body = draft.text.text.trim().to_string();
    let hunks = s.review.diff.hunks(path);
    let Some(selection) = hunks.get(draft.hunk).and_then(|hunk| comments::selection_from_rows(hunk, draft.anchor, draft.head, draft.side))
    else {
        return;
    };
    if body.is_empty() {
        return;
    }
    let write = PrWrite::Comment {
        path: path.to_owned(),
        side: if selection.side == comments::DiffSide::Old { Side::Left } else { Side::Right },
        line: selection.end,
        start_line: (selection.start < selection.end).then_some(selection.start),
        body,
    };
    send(s, "comment", write, false);
}

fn tone(look: Look, state: ThreadState) -> rune::Color {
    match state {
        ThreadState::Open => look.t.orange_ink,
        ThreadState::Resolved | ThreadState::Outdated => look.t.ink3,
        ThreadState::Pending => look.t.accent_ink,
    }
}

/// `ThreadCard`.
pub fn thread_card(s: &State, look: Look, thread: &Thread) -> El {
    let t = look.t;
    let pane = &s.review.diff;
    let state = thread_state(thread);
    let collapsed = !pane.threads_open.get(&thread.id).copied().unwrap_or(!matches!(state, ThreadState::Resolved | ThreadState::Outdated));
    let now = s.review.pr.now_ms();
    let first = thread.comments.first();
    let id = thread.id.clone();
    let head = row()
        .key(format!("diff/thread:{}/toggle", thread.id))
        .role("button")
        .label(state.label())
        .expanded(!collapsed)
        .w_full()
        .gap(8.0)
        .center_y()
        .no_window_drag()
        .focusable(true)
        .on_press(move |s: &mut State| {
            let open = s.review.diff.threads_open.entry(id.clone()).or_insert(collapsed);
            *open = collapsed;
        })
        .children(first.map(|c| {
            el().size(20.0, 20.0).center().radius(10.0).fill(t.hover).a11y_hidden().child(
                text(c.author.chars().next().map(|ch| ch.to_uppercase().to_string()).unwrap_or_default())
                    .font(ui(look, TEXT_10, SEMIBOLD))
                    .color(t.ink2),
            )
        }))
        .children(first.map(|c| text(c.author.clone()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).nowrap()))
        .children(first.map(|c| text(age(c.created_at, now).unwrap_or_default()).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).nowrap()))
        .children(
            (thread.comments.len() > 1).then(|| {
                text(format!("\u{b7} {} comments", thread.comments.len())).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).nowrap()
            }),
        )
        .child(el().grow(1.0))
        .child(
            text(state.label())
                .key(format!("diff/thread:{}/label", thread.id))
                .font(ui(look, TEXT_12, MEDIUM))
                .color(tone(look, state))
                .nowrap(),
        );
    let mut card = col()
        .key(format!("diff/thread:{}", thread.id))
        .w_full()
        .gap(8.0)
        .padding(12.0)
        .radius(RADIUS_CONTROL)
        .fill(t.inset)
        .border(1.0, t.line)
        .child(head);
    if collapsed {
        return card;
    }
    for (index, comment) in thread.comments.iter().enumerate() {
        let meta = (index > 0).then(|| {
            row()
                .mb(2.0)
                .gap(8.0)
                .center_y()
                .child(text(comment.author.clone()).font(ui(look, TEXT_11, MEDIUM)).color(t.ink2))
                .child(text(age(comment.created_at, now).unwrap_or_default()).font(ui(look, TEXT_11, REGULAR)).color(t.ink3))
                .children(comment.pending.then(|| text("Pending").font(ui(look, TEXT_11, REGULAR)).color(t.accent_ink)))
        });
        let comment_id = comment.id.clone();
        card = card.child(
            row()
                .key(format!("diff/thread-comment:{}", comment.id))
                .w_full()
                .gap(8.0)
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .children(meta)
                        .child(text(comment.body.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink).w_full().wrap()),
                )
                .children(comment.pending.then(|| {
                    icon_button(
                        look,
                        format!("diff/thread-comment:{}/delete", comment.id),
                        &icons::DELETE_02,
                        "Delete pending comment",
                        false,
                    )
                    .on_press(move |s: &mut State| send(s, "delete", PrWrite::DeleteComment { id: comment_id.clone() }, true))
                })),
        );
    }
    let replying = pane.replying.as_deref() == Some(thread.id.as_str());
    if replying {
        let input = rune::text_input(&pane.reply, ui(look, TEXT_13, REGULAR))
            .key("diff/reply-input")
            .label("Reply")
            .placeholder("Reply", t.ink3)
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .on_edit(|s: &mut State| &mut s.review.diff.reply)
            .on_escape(|s: &mut State, _: &mut Tx| s.review.diff.replying = None)
            .w_full();
        card = card.child(
            col().w_full().min_h(48.0).px(10.0).py(8.0).radius(RADIUS_CONTROL).fill(t.field).border(1.0, t.line_strong).child(input),
        );
    }
    let mut actions = row().w_full().gap(8.0).center_y();
    if state != ThreadState::Pending {
        let id = thread.id.clone();
        actions = actions.child(if replying {
            let empty = pane.reply.text.trim().is_empty();
            Button::new(format!("diff/thread:{}/reply-send", thread.id), "Add to review")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .disabled(empty)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    let body = s.review.diff.reply.text.trim().to_string();
                    if body.is_empty() {
                        return;
                    }
                    s.review.diff.reply = rune::TextEdit::default();
                    s.review.diff.replying = None;
                    send(s, "reply", PrWrite::Reply { thread: id.clone(), body }, false);
                })
                .build(look)
        } else {
            Button::new(format!("diff/thread:{}/reply", thread.id), "Reply")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    s.review.diff.replying = Some(id.clone());
                    s.review.diff.reply = rune::TextEdit::default();
                })
                .build(look)
        });
        let id = thread.id.clone();
        let resolved = thread.resolved;
        actions = actions.child(
            Button::new(format!("diff/thread:{}/resolve", thread.id), if resolved { "Unresolve" } else { "Resolve" })
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    send(s, "resolve", PrWrite::Resolve { thread: id.clone(), resolved: !resolved }, true)
                })
                .build(look),
        );
    }
    actions = actions.child(el().grow(1.0));
    if state == ThreadState::Open {
        let fix = thread.clone();
        actions = actions.child(
            Button::new(format!("diff/thread:{}/fix", thread.id), "Fix in Chat")
                .variant(Variant::Link)
                .size(Size::Sm)
                .icon(&icons::SPARKLES)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    let Some(number) = s.review.pr.number else { return };
                    s.review.close_diff();
                    s.review.diff.outbox = Some(thread_fix_message(number, &fix));
                })
                .build(look),
        );
    }
    card.child(actions)
}

/// `ReviewBar`: the pending count and "Submit review", opening the summary, the verdict and Submit.
pub fn review_bar(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let pr = s.review.pr.pr()?;
    let pane = &s.review.diff;
    let pending = pr.pending_review.unwrap_or(0);
    let summary = if pending > 0 { format!("{pending} pending") } else { "Nothing pending".to_string() };
    let event = pane.review_event.unwrap_or(ReviewEvent::Comment);
    let verdicts: &[ReviewEvent] = if pr.viewer_is_author { &ReviewEvent::ALL[..1] } else { &ReviewEvent::ALL };
    let form = pane.review_open.then(|| {
        let input = rune::text_input(&pane.review_body, ui(look, TEXT_13, REGULAR))
            .key("diff/review-body")
            .label("Review summary")
            .placeholder("Leave a summary (optional)", t.ink3)
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .on_edit(|s: &mut State| &mut s.review.diff.review_body)
            .on_escape(|s: &mut State, _: &mut Tx| s.review.diff.review_open = false)
            .w_full();
        let mut choices = row().key("diff/review-verdict").role("radiogroup").label("Review verdict").gap(4.0).focus_group();
        for verdict in verdicts {
            let verdict = *verdict;
            let on = verdict == event;
            let choice = row()
                .key(format!("diff/review-verdict:{}", verdict.key()))
                .role("radio")
                .label(verdict.label())
                .checked(on)
                .focusable(true)
                .h(28.0)
                .px(10.0)
                .center()
                .radius(RADIUS_CONTROL)
                .no_window_drag()
                .on_press(move |s: &mut State| s.review.diff.review_event = Some(verdict))
                .child(text(verdict.label()).font(ui(look, TEXT_12, MEDIUM)).color(if on { t.ink } else { t.ink2 }).nowrap());
            choices = choices.child(if on { choice.fill(t.hover2) } else { choice.hover(t.hover) });
        }
        let blocked =
            s.review.pr.busy.is_some() || (event == ReviewEvent::Comment && pending == 0 && pane.review_body.text.trim().is_empty());
        let submit = Button::new("diff/review-submit", "Submit")
            .disabled(blocked)
            .on_press(move |s: &mut State, _: &mut Tx| {
                let body = s.review.diff.review_body.text.trim().to_string();
                s.review.diff.review_body = rune::TextEdit::default();
                s.review.diff.review_open = false;
                send(s, "submit", PrWrite::SubmitReview { event, body }, false);
            })
            .build(look);
        col()
            .key("diff/review-form")
            .w_full()
            .gap(8.0)
            .padding(12.0)
            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
            .child(col().w_full().min_h(64.0).px(10.0).py(8.0).radius(RADIUS_CONTROL).fill(t.field).border(1.0, t.line_strong).child(input))
            .child(row().w_full().gap(8.0).center_y().child(choices).child(el().grow(1.0)).child(submit))
            .children(
                s.review
                    .pr
                    .write_error
                    .as_ref()
                    .map(|error| text(error.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.red_ink).w_full().wrap()),
            )
    });
    let open = pane.review_open;
    let bar = row()
        .w_full()
        .h(44.0)
        .pl(16.0)
        .pr(6.0)
        .gap(8.0)
        .center_y()
        .children((pending > 0).then(|| el().size(8.0, 8.0).radius(4.0).fill(t.accent).a11y_hidden()))
        .child(text(summary).key("diff/review-summary").font(ui(look, TEXT_13, REGULAR)).color(t.ink2).truncate().grow(1.0).min_w(0.0))
        .child(
            row()
                .key("diff/review-open")
                .role("button")
                .label("Submit review")
                .expanded(open)
                .h(32.0)
                .px(14.0)
                .center()
                .radius(16.0)
                .fill(t.ink)
                .no_window_drag()
                .focusable(true)
                .on_press(|s: &mut State| s.review.diff.review_open = !s.review.diff.review_open)
                .child(text("Submit review").font(ui(look, TEXT_13, MEDIUM)).color(t.on_ink).nowrap()),
        );
    let surface =
        col().key("diff/review-bar").w(440.0).radius(RADIUS_WINDOW).fill(t.surface).clip_rounded(RADIUS_WINDOW).children(form).child(bar);
    Some(with_shadows(surface, shadow_raised(t)))
}
