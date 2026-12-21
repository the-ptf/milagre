//! The tray's look (`BabysitTray.tsx`): docked behind the card as the `@` menu's tray is, 20 in from its sides, its
//! top corners at the window radius, its foot tucked 14 under the card. A row (Angelo, a badge, what it is doing, the
//! row's button, a chevron) that opens into the card of what happens now, the passes by group and the foot.

use rune::{Color, El, Icon, Tx, col, el, row, text};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::angelo_babysit::{self as logic, Attention, Badge, Group, State as Phase, Status, WatchAction};
use crate::settings::angelo::look::mascot;
use crate::settings::worktrees::babysit::level_title;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::workspace::panel::changes::kit::mono;

/// `inset-inline: 20px` on the tray slot, and the panel's `px-2 pt-1.5 pb-5`.
const TRAY_INSET: f32 = 20.0;
const PAD_X: f32 = 8.0;
const PAD_TOP: f32 = 6.0;
const PAD_FOOT: f32 = 20.0;
/// The open body's `max-h-[300px]` and the row's `min-h-8`.
const BODY_MAX: f32 = 300.0;
const ROW: f32 = 32.0;
const MASCOT: f32 = 20.0;

fn key(name: &str) -> String {
    format!("composer/babysit/{name}")
}

fn sep(look: Look) -> El {
    text("\u{b7}").font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink4).mx(6.0)
}

fn badge_colors(look: Look, badge: Badge) -> (Color, Color) {
    let t = look.t;
    match badge {
        Badge::NeedsYou => (t.orange_tint, t.orange_ink),
        Badge::Ready => (t.green_tint, t.green_ink),
        Badge::Merged => (t.purple_tint, t.purple_ink),
        Badge::Closed | Badge::Paused => (t.field, t.ink2),
    }
}

fn chip(look: Look, icon: &'static Icon, words: String) -> El {
    let t = look.t;
    row()
        .gap(4.0)
        .px(6.0)
        .py(2.0)
        .items_center()
        .radius(RADIUS_CHIP)
        .fill(t.field)
        .child(icons::glyph(icon, IconSize::S12, t.ink2))
        .child(text(words).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2).nowrap())
}

fn button(look: Look, name: &str, label: &str, variant: Variant, size: Size, disabled: bool, press: fn(&mut State)) -> El {
    Button::new(key(name), label)
        .variant(variant)
        .size(size)
        .disabled(disabled)
        .on_press(move |s: &mut State, _: &mut Tx| press(s))
        .build(look)
}

fn merge_button(s: &State, look: Look, open: bool) -> El {
    let b = &s.composer.babysit;
    let status = b.status.as_ref();
    let confirming = status.is_some_and(|status| b.confirming.as_deref() == Some(status.merge_target().to_string().as_str()));
    let mut merge = Button::new(key("merge"), if confirming { "Confirm merge" } else { "Merge" })
        .size(Size::Sm)
        .disabled(b.busy || status.is_none_or(|status| status.head.is_none()))
        .on_press(|s: &mut State, _: &mut Tx| s.babysit_merge());
    if open {
        merge = merge.icon(&icons::GIT_MERGE);
    }
    merge.build(look)
}

struct Card {
    icon: &'static Icon,
    title: String,
    body: Option<String>,
    extra: Vec<El>,
    actions: Vec<El>,
}

fn question_card(s: &State, look: Look, questions: &[logic::Question]) -> (Vec<El>, bool) {
    let t = look.t;
    let b = &s.composer.babysit;
    let mut all = Vec::new();
    let mut done = true;
    for question in questions {
        let picked = b.picks.get(&question.id).cloned().unwrap_or_default();
        done &= !picked.is_empty();
        let mut options = col().gap(2.0).w_full();
        for (i, (label, description)) in question.options.iter().enumerate() {
            let on = picked.contains(label);
            let (id, pick, multi) = (question.id.clone(), label.clone(), question.multi);
            let mut line = col().grow(1.0).min_w(0.0).child(text(label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink));
            if !description.is_empty() {
                line = line.child(text(description.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap());
            }
            options = options.child(
                row()
                    .key(format!("composer/babysit/option/{}/{i}", question.id))
                    .role(if multi { "checkbox" } else { "radio" })
                    .label(label.clone())
                    .checked(on)
                    .w_full()
                    .px(8.0)
                    .py(6.0)
                    .gap(8.0)
                    .items_center()
                    .radius(RADIUS_CONTROL)
                    .no_window_drag()
                    .fill(if on { t.hover2 } else { Color::TRANSPARENT })
                    .hover(t.hover)
                    .on_press(move |s: &mut State| s.babysit_pick(&id, &pick, multi))
                    .child(line)
                    .children(on.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink))),
            );
        }
        all.push(
            col()
                .key(format!("composer/babysit/question/{}", question.id))
                .w_full()
                .gap(4.0)
                .children(
                    (!question.header.is_empty())
                        .then(|| text(question.header.clone()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3)),
                )
                .child(text(question.question.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap())
                .child(options),
        );
    }
    (all, done)
}

fn now_card(s: &State, look: Look, status: &Status) -> El {
    let t = look.t;
    let b = &s.composer.babysit;
    let pr = status.pr();
    let level =
        level_title(status.level).map(|title| chip(look, &icons::SLIDERS_HORIZONTAL, format!("Level {} \u{b7} {title}", status.level)));
    let memory = status.memory.then(|| chip(look, &icons::BRAIN_01, "Using your memory".into()));
    let hand_back =
        || button(look, "hand-back", "I'll do it in this Chat", Variant::Quiet, Size::Sm, false, |s| s.babysit_simple("hand-back"));
    let mut card = Card {
        icon: &icons::WRENCH_01,
        title: format!("Watching {pr}"),
        body: Some("Angelo runs a pass when its checks, reviews or branch change.".into()),
        extra: Vec::new(),
        actions: Vec::new(),
    };
    match (status.state, &status.attention) {
        (Phase::NeedsYou, Some(Attention::Question { questions, .. })) => {
            let (body, done) = question_card(s, look, questions);
            card.icon = &icons::HELP_CIRCLE;
            card.title = "Angelo needs your answer".into();
            card.body = None;
            card.extra = body;
            card.actions = vec![
                Button::new(key("answer"), "Send answers")
                    .size(Size::Sm)
                    .disabled(b.busy || !done)
                    .on_press(|s: &mut State, _: &mut Tx| s.babysit_answer())
                    .build(look),
                hand_back(),
            ];
        }
        (Phase::NeedsYou, Some(Attention::Approval { title, detail, .. })) => {
            card.icon = &icons::HELP_CIRCLE;
            card.title = title.clone();
            card.body = None;
            card.extra = detail.iter().map(|detail| text(detail.clone()).font(mono(look, 12.0)).color(t.ink2).wrap().mt(4.0)).collect();
            card.actions = vec![
                button(look, "allow", "Allow", Variant::Primary, Size::Sm, b.busy, |s| s.babysit_respond("allow")),
                button(look, "deny", "Deny", Variant::Secondary, Size::Sm, b.busy, |s| s.babysit_respond("deny")),
                hand_back(),
            ];
        }
        (Phase::Working, _) => {
            card.title = format!("Working on {pr}");
            card.body = status.working.as_ref().and_then(|(summary, _)| summary.clone());
        }
        (Phase::Ready, _) => {
            card.icon = &icons::CHECKMARK_CIRCLE_02;
            card.title = format!("{pr} is ready to merge");
            let checks = match status.checks_total {
                Some(total) if total > 0 => format!("{total} of {total} checks pass"),
                _ => "Nothing is failing".into(),
            };
            card.body = Some(format!("{checks}{}. Merging waits for you.", if status.approved { " \u{b7} approved" } else { "" }));
            card.actions = vec![merge_button(s, look, true)];
        }
        (Phase::Merged | Phase::Closed | Phase::Ended, _) => {
            card.icon = if status.state == Phase::Merged { &icons::GIT_MERGE } else { &icons::CHECKMARK_CIRCLE_02 };
            card.title = match status.state {
                Phase::Merged => format!("Merged {pr}"),
                Phase::Closed => format!("{pr} was closed"),
                _ => format!("Stopped watching {pr}"),
            };
            card.body = Some(
                if status.stop_reason.as_deref() == Some("own-rule") {
                    "Your stop rule was met."
                } else {
                    "Angelo stopped babysitting it."
                }
                .into(),
            );
        }
        (Phase::Held, _) => {
            card.title = format!("{pr} is back in this Chat");
            card.body = Some("Angelo holds its passes until your next turn here ends.".into());
            card.actions =
                vec![button(look, "resume-held", "Let Angelo go on", Variant::Secondary, Size::Sm, false, |s| s.babysit_simple("resume"))];
        }
        (Phase::Asking, _) => {
            card.title = format!("Babysit {pr} for you?");
            card.body = Some("Angelo will handle every pass for this PR in its own Chat and report here until you stop watching.".into());
            card.actions = vec![
                button(look, "accept", "Let Angelo babysit it", Variant::Primary, Size::Sm, false, |s| s.babysit_simple("accept")),
                button(look, "decline", "Not now", Variant::Quiet, Size::Sm, false, |s| s.babysit_simple("decline")),
            ];
        }
        (Phase::Paused, _) => {
            card.title = format!("Babysitting {pr} is paused");
            card.body = Some("No passes run until you resume it.".into());
        }
        _ => {}
    }
    let (fill, ring) = match status.state {
        Phase::NeedsYou => (t.orange_tint, t.orange.alpha(0.22)),
        Phase::Ready => (t.green_tint, t.green.alpha(0.20)),
        Phase::Merged => (t.purple_tint, t.purple.alpha(0.20)),
        _ => (t.inset, t.line_strong),
    };
    col()
        .key(key("now"))
        .w_full()
        .px(12.0)
        .py(10.0)
        .radius(RADIUS_CARD)
        .fill(fill)
        .border(1.0, ring)
        .child(
            row()
                .gap(6.0)
                .items_start()
                .child(el().mt(2.0).child(icons::glyph(card.icon, IconSize::S14, t.ink3)))
                .child(text(card.title).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).wrap().grow(1.0).min_w(0.0)),
        )
        .children(card.body.map(|body| text(body).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).wrap().mt(4.0)))
        .children((!card.extra.is_empty()).then(|| col().w_full().gap(8.0).mt(4.0).children(card.extra)))
        .child(row().gap(6.0).mt(8.0).wrap().children(level).children(memory))
        .children((!card.actions.is_empty()).then(|| row().gap(6.0).mt(10.0).wrap().children(card.actions)))
}

fn group_view(s: &State, look: Look, group: &Group) -> El {
    let t = look.t;
    let open = s.composer.babysit.group_open(group.kind);
    let count = group.times.as_ref().map_or(group.items.len(), Vec::len);
    let icon = match group.kind {
        "fixed" => &icons::GIT_COMMIT,
        "answered" => &icons::MESSAGE_01,
        "left" => &icons::VIEW_OFF,
        _ => &icons::DASHED_LINE_CIRCLE,
    };
    let kind = group.kind;
    let head = row()
        .key(key(&format!("group/{kind}")))
        .role("button")
        .label(group.label)
        .expanded(open)
        .w_full()
        .h(28.0)
        .px(6.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .on_press(move |s: &mut State| {
            let open = s.composer.babysit.group_open(kind);
            s.composer.babysit.groups.insert(kind.to_owned(), !open);
        })
        .child(icons::glyph(icon, IconSize::S14, if kind == "fixed" { t.green } else { t.ink3 }))
        .child(text(group.label).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0))
        .child(text(count.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S14, t.ink3));
    let small = look.ui(weight(TEXT_12, REGULAR));
    let body = open.then(|| {
        let mut lines = col().w_full().gap(2.0).pl(28.0).pr(6.0).pt(2.0).pb(4.0);
        if let Some(times) = &group.times {
            let clocks = times.iter().map(|at| logic::clock(*at)).collect::<Vec<_>>().join(", ");
            lines = lines.child(text(format!("{clocks} \u{b7} none of them wrote in this Chat")).font(small).color(t.ink2).wrap());
        }
        for item in &group.items {
            lines = lines.child(
                row()
                    .w_full()
                    .gap(8.0)
                    .child(text(item.text.clone()).font(small).color(t.ink2).wrap().grow(1.0).min_w(0.0))
                    .children(item.sha.clone().map(|sha| text(sha).font(mono(look, 11.0)).color(t.ink3).nowrap()))
                    .child(text(logic::clock(item.at)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap()),
            );
        }
        lines
    });
    col().w_full().child(head).children(body)
}

fn row_actions(s: &State, look: Look, status: &Status, open: bool) -> (Option<El>, Option<El>) {
    let busy = s.composer.babysit.busy;
    let watch = logic::watch_action(status);
    let row_action = match status.state {
        Phase::Ready if !open => Some(merge_button(s, look, false)),
        Phase::NeedsYou if !open => {
            Some(button(look, "answer-open", "Answer", Variant::Secondary, Size::Sm, false, |s| s.composer.babysit.open = true))
        }
        _ => match watch {
            WatchAction::Resume => Some(button(look, "resume", "Resume", Variant::Secondary, Size::Sm, busy, |s| s.babysit_enable(true))),
            WatchAction::Dismiss => {
                Some(button(look, "dismiss", "Dismiss", Variant::Quiet, Size::Sm, busy, |s| s.babysit_simple("dismiss")))
            }
            _ => None,
        },
    };
    let foot_action = match watch {
        WatchAction::Stop | WatchAction::Resume => {
            Some(button(look, "stop", "Stop watching", Variant::Quiet, Size::Xs, busy, |s| s.babysit_stop()))
        }
        WatchAction::Pause => Some(button(look, "pause", "Pause", Variant::Quiet, Size::Xs, busy, |s| s.babysit_enable(false))),
        WatchAction::Dismiss => None,
    };
    (row_action, foot_action)
}

fn header(s: &State, look: Look, status: &Status, open: bool, action: Option<El>) -> El {
    let t = look.t;
    let line = logic::row(status);
    let font = look.ui(weight(TEXT_13, REGULAR));
    let name = s.angelo.snapshot.name.clone();
    let mut words = row()
        .key(key("toggle"))
        .role("button")
        .label(format!("{name}: {}", line.text))
        .expanded(open)
        .grow(1.0)
        .min_w(0.0)
        .h(ROW)
        .items_center()
        .no_window_drag()
        .on_press(|s: &mut State| s.composer.babysit.open = !s.composer.babysit.open)
        .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .child(sep(look));
    if let Some(badge) = line.badge {
        let (fill, ink) = badge_colors(look, badge);
        words = words.child(
            text(badge.label()).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(ink).nowrap().px(6.0).radius(RADIUS_CHIP).fill(fill).mr(6.0),
        );
    }
    words = words.child(text(line.text.clone()).font(font).color(t.ink).nowrap().truncate().shrink());
    for (words_after, ink) in [(line.detail.clone(), t.ink2), (line.tally.clone(), t.ink3)] {
        if let Some(more) = words_after {
            words = words.child(sep(look)).child(text(more).font(font).color(ink).nowrap().truncate().shrink());
        }
    }
    let chevron =
        IconButton::new(key("fold"), if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_UP_01 }, if open { "Fold" } else { "Expand" })
            .size(IconSide::S24)
            .on_press(|s: &mut State, _: &mut Tx| s.composer.babysit.open = !s.composer.babysit.open)
            .build(look);
    row()
        .w_full()
        .min_h(ROW)
        .gap(8.0)
        .items_center()
        .child(mascot(look, MASCOT, &s.angelo.snapshot.color))
        .child(words)
        .children(action)
        .child(chevron)
}

fn body(s: &State, look: Look, status: &Status, foot_action: Option<El>) -> El {
    let t = look.t;
    let mut list = col()
        .key(key("list"))
        .w_full()
        .max_h(BODY_MAX)
        .gap(8.0)
        .px(2.0)
        .pt(6.0)
        .pb(4.0)
        .scroll(rune::ScrollSpec::default())
        .child(now_card(s, look, status));
    for group in logic::groups(status) {
        list = list.child(group_view(s, look, &group));
    }
    col().w_full().child(list).child(
        row()
            .w_full()
            .gap(4.0)
            .pt(6.0)
            .px(2.0)
            .items_center()
            .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
            .child(text(logic::foot(status)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap().truncate().grow(1.0).min_w(0.0))
            .children(foot_action),
    )
}

/// The tray over the open Chat's composer, `None` while nothing is watched, or while the `@` or `/` menu takes the
/// slot.
pub fn tray(s: &State, look: Look) -> Option<El> {
    let c = &s.composer;
    let status = c.babysit.status.as_ref()?;
    c.chat.as_ref()?;
    if c.open_menu().is_some() {
        return None;
    }
    let open = c.babysit.open;
    let (action, foot) = row_actions(s, look, status, open);
    let mut panel = col()
        .key(key("tray"))
        .role("group")
        .label("Angelo babysitting")
        .px(PAD_X)
        .pt(PAD_TOP)
        .pb(PAD_FOOT)
        .corners([RADIUS_WINDOW, RADIUS_WINDOW, 0.0, 0.0])
        .fill(look.t.surface)
        .child(header(s, look, status, open, action));
    if open {
        panel = panel.child(body(s, look, status, foot));
    }
    if let Some(error) = &c.babysit.error {
        panel = panel.child(crate::settings::accounts::computer::inline_error(look, error, TEXT_12).mt(4.0));
    }
    let panel = with_shadows(panel, shadow_raised(look.t));
    Some(col().key(key("slot")).w_full().h(0.0).child(panel.pin(Some(TRAY_INSET), None, Some(TRAY_INSET), Some(-RADIUS_WINDOW))))
}
