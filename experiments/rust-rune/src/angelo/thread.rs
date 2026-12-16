use std::collections::{HashMap, HashSet};

use rune::{El, Tx, col, el, row, text};

use super::disclosure::disclosure;
use super::snapshot::{Brief, Message, ReplyCard, Source, Task};
use super::tasks::{Card, Kind, start_label};
use super::{INPUT, thread_tasks, view::COLUMN};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::usage::time::{days_from_civil, local_time};
use crate::routines::list::section_label;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::Layer;

pub(super) const BUBBLE: f32 = 22.0;

pub(super) fn line(look: Look, words: impl Into<String>) -> El {
    text(words.into()).font(look.ui(TEXT_12)).color(look.t.ink3)
}

pub(super) fn panel(look: Look, width: f32) -> El {
    col().w_full().max_w(width).min_w(0.0).radius(BUBBLE).fill(look.t.surface)
}

pub(super) fn safe_url(url: &str) -> Option<String> {
    ["https://", "http://"].iter().any(|scheme| url.starts_with(scheme)).then(|| url.to_owned())
}

pub(super) fn toggled(s: &mut State, key: &str) {
    if !s.angelo.expanded.remove(key) {
        s.angelo.expanded.insert(key.into());
    }
}

pub(super) fn replyable(look: Look, key: &str, message: &Message, body: El, end: bool) -> El {
    let message = message.clone();
    let reply = IconButton::new(format!("{key}/reply"), &icons::ARROW_TURN_BACKWARD, "Reply")
        .size(IconSide::S24)
        .on_press(move |s: &mut State, tx| {
            s.angelo.reply = Some(message.clone());
            tx.focus(INPUT, false);
        })
        .build(look);
    let group = row().w_full().gap(4.0).center_y().hover_group();
    let reply = reply.group_opacity(0.0, 1.0);
    if end { group.justify_end().child(reply).child(body) } else { group.child(body).child(reply) }
}

fn quote(s: &State, look: Look, key: &str, id: &str, words: &str) -> El {
    let original = s.angelo.snapshot.messages.iter().find(|message| message.id == id);
    let color = if original.is_some_and(|message| message.role == "bot") { look.t.accent } else { look.t.ink3 };
    let mut body = row()
        .key(format!("{key}/quote"))
        .w_full()
        .gap(8.0)
        .center_y()
        .child(el().w(2.0).h(16.0).radius(1.0).fill(color))
        .child(line(look, words).truncate().grow(1.0).min_w(0.0));
    if original.is_some() {
        let target = format!("angelo/message/{id}");
        body =
            body.role("button").label("Jump to quoted message").on_press_tx(move |_: &mut State, tx: &mut Tx| tx.scroll_into_view(&target));
    }
    body
}

fn assumptions(look: Look, brief: &Brief, card: Option<&Card>) -> Option<El> {
    let question = card.filter(|card| card.task.state == "needs-answer").and_then(|card| card.task.question.as_ref());
    if brief.assumptions.is_empty() && question.is_none() {
        return None;
    }
    Some(
        col()
            .gap(4.0)
            .mt(6.0)
            .child(section_label(look, "I assumed"))
            .children(brief.assumptions.iter().map(|words| {
                row()
                    .gap(8.0)
                    .child(icons::glyph(&icons::TICK_02, IconSize::S14, look.t.green_ink))
                    .child(text(words.clone()).font(look.ui(TEXT_13)).color(look.t.ink2).wrap().grow(1.0))
            }))
            .children(question.map(|question| {
                row()
                    .gap(8.0)
                    .child(el().size(8.0, 8.0).mt(4.0).radius(4.0).fill(look.t.orange_ink))
                    .child(text(format!("{}  Asked below", question.text)).font(look.ui(TEXT_13)).color(look.t.ink2).wrap().grow(1.0))
            })),
    )
}

fn brief_actions(s: &State, look: Look, key: &str, card: &Card) -> Option<El> {
    match card.task.state.as_str() {
        "waiting" => {
            let id = card.id.clone();
            let cancel = id.clone();
            let action = format!("{key}/start");
            let busy = s.angelo.running_actions.contains(&action);
            Some(
                row()
                    .gap(8.0)
                    .center_y()
                    .child(
                        Button::new(action.clone(), "Start now")
                            .size(Size::Sm)
                            .busy(busy)
                            .disabled(busy)
                            .on_press(move |s: &mut State, _| {
                                if let Some(card) =
                                    s.angelo_all_cards().into_iter().find(|card| card.id == id && card.task.state == "waiting")
                                {
                                    s.angelo_start_now(&action, &card);
                                }
                            })
                            .build(look),
                    )
                    .child(
                        Button::new(format!("{key}/cancel"), "Cancel")
                            .size(Size::Sm)
                            .variant(Variant::Secondary)
                            .disabled(busy)
                            .on_press(move |s: &mut State, _| s.angelo_cancel(&cancel))
                            .build(look),
                    )
                    .child(line(look, start_label(&card.task, s.angelo.now(), "Starting in"))),
            )
        }
        "routing" if card.kind == Kind::Deciding => Some(line(look, "Starting…")),
        "started" => Some(line(look, "Started")),
        _ => None,
    }
}

fn brief_card(s: &State, look: Look, key: &str, brief: &Brief, card: Option<&Card>) -> El {
    let title = brief.title.as_deref().or_else(|| card.map(|card| card.title.as_str())).unwrap_or_default();
    let role = card.and_then(|card| s.angelo.snapshot.role(&card.task.role)).map(|role| role.name.as_str());
    let model = card.filter(|card| card.task.model.is_some()).map(|card| super::route_label(s, &card.task));
    let meta =
        [card.and_then(|card| card.project.as_deref()), role, model.as_deref()].into_iter().flatten().collect::<Vec<_>>().join(" · ");
    panel(look, 560.0)
        .key(format!("{key}/brief"))
        .px(16.0)
        .py(12.0)
        .gap(6.0)
        .children((!title.is_empty()).then(|| {
            row().gap(10.0).center_y().child(thread_tasks::project_icon(look)).child(
                col()
                    .grow(1.0)
                    .min_w(0.0)
                    .child(text(title.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink).truncate())
                    .children((!meta.is_empty()).then(|| line(look, meta).truncate())),
            )
        }))
        .child(text(brief.summary.clone()).font(look.ui(TEXT_13)).color(look.t.ink).wrap())
        .children(assumptions(look, brief, card))
        .children(super::checks::done_when(
            s,
            look,
            key,
            &brief.checks,
            card.map(|card| card.task.id.as_str()),
            card.is_some_and(|card| super::checks::editable(&card.task.state)),
        ))
        .child(disclosure(s, look, &format!("{key}/prompt"), "full prompt", &brief.prompt))
        .children(card.and_then(|card| brief_actions(s, look, key, card)))
}

fn reply_cards(look: Look, key: &str, cards: &[ReplyCard]) -> El {
    let mut panel = panel(look, 500.0).key(format!("{key}/cards")).clip_rounded(BUBBLE);
    for (index, card) in cards.iter().enumerate() {
        let icon = match card.kind.as_str() {
            "issue" => &icons::TAG_01,
            "event" => &icons::CALENDAR_03,
            "message" => &icons::BUBBLE_CHAT,
            "pr" => &icons::GIT_PULL_REQUEST,
            "file" => &icons::FILE_01,
            _ => &icons::LINK_01,
        };
        let mut body = row()
            .key(format!("{key}/card/{index}"))
            .w_full()
            .min_h(48.0)
            .px(16.0)
            .py(8.0)
            .gap(10.0)
            .center_y()
            .child(el().size(28.0, 28.0).radius(14.0).fill(look.t.field).center().child(icons::glyph(icon, IconSize::S14, look.t.ink2)))
            .child(
                col()
                    .grow(1.0)
                    .min_w(0.0)
                    .child(text(card.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink).truncate())
                    .children(card.detail.as_ref().map(|detail| line(look, detail).truncate())),
            )
            .children(card.status.as_ref().map(|status| {
                el().px(8.0).py(2.0).radius(12.0).fill(look.t.field).child(text(status.clone()).font(look.ui(TEXT_12)).color(look.t.ink2))
            }));
        if let Some(url) = card.url.as_deref().and_then(safe_url) {
            body = body
                .role("link")
                .label(card.title.clone())
                .hover_fill(look.t.hover)
                .on_press_tx(move |_: &mut State, tx: &mut Tx| drop(tx.open_url(&url)));
        }
        if index > 0 {
            panel = panel.child(el().h(1.0).w_full().fill(look.t.line));
        }
        panel = panel.child(body);
    }
    panel
}

fn sources(look: Look, key: &str, links: &[Source]) -> El {
    row().key(format!("{key}/sources")).gap(6.0).flex_wrap().children(links.iter().enumerate().filter_map(|(i, source)| {
        let url = safe_url(&source.url)?;
        Some(
            Button::new(format!("{key}/source/{i}"), source.title.clone())
                .size(Size::Xs)
                .variant(Variant::Quiet)
                .icon(&icons::LINK_01)
                .on_press(move |_: &mut State, tx| drop(tx.open_url(&url)))
                .build(look)
                .max_w(220.0)
                .radius(12.0)
                .fill(look.t.field),
        )
    }))
}

fn event(look: Look, message: &Message, card: Option<&Card>, inline: bool) -> El {
    let line_ = if let Some(card) = card.filter(|_| message.kind == "started") {
        let computer = card.computer.as_deref().unwrap_or("This computer");
        let provider = card.task.provider.as_deref().and_then(crate::data::Provider::from_id).map(|p| p.name());
        let reason = card.task.reason.computer.as_ref().or(card.task.reason.role.as_ref()).or(card.task.reason.project.as_ref());
        let context = provider.map_or_else(|| computer.into(), |provider| format!("{provider} on {computer}"));
        row()
            .gap(6.0)
            .center_y()
            .child(line(look, if inline { &card.title } else { "Started" }))
            .child(thread_tasks::project_icon(look))
            .child(
                line(look, if let Some(reason) = reason { format!("{context} · {}", reason.trim_end_matches('.')) } else { context })
                    .truncate(),
            )
    } else if message.kind == "failed" {
        row()
            .gap(6.0)
            .center_y()
            .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S12, look.t.red_ink))
            .child(text(message.text.clone()).font(look.ui(TEXT_12)).color(look.t.red_ink).wrap())
    } else {
        row().child(line(look, &message.text).wrap())
    };
    let outer = row().key(format!("angelo/message/{}", message.id)).w_full();
    if inline { outer.pl(6.0) } else { outer.justify_center() }.child(line_)
}

fn message(s: &State, look: Look, message: &Message, by_task: &HashMap<&str, &Card>, layer: &mut Layer) -> El {
    let key = format!("angelo/message/{}", message.id);
    let card = message.task_id.as_deref().and_then(|id| by_task.get(id).copied());
    if message.role == "event" {
        return event(look, message, card, false);
    }
    if let Some(idea) = message.idea.as_ref().filter(|_| message.kind == "idea") {
        let quote = message.reply_to.as_ref().map(|(id, words)| quote(s, look, &key, id, words));
        return super::ideas::idea_message(s, look, &key, message, idea, quote, layer);
    }
    let user = message.role == "user";
    let mut children = col().key(key.clone()).w_full().gap(6.0);
    if user {
        children = children
            .children(message.routine.as_ref().map(|name| row().w_full().justify_end().child(line(look, format!("Routine · {name}")))))
            .children(super::photos::message_images(s, look, &key, message));
    }
    if !message.text.is_empty() || message.reply_to.is_some() {
        let font = look.ui(look.ap.chat());
        let color = crate::settings::appearance::hex(&s.angelo.snapshot.color);
        let fill = if !user {
            look.t.surface
        } else if matches!(s.angelo.snapshot.color.as_str(), "#fff" | "#ffffff" | "white") {
            look.t.field
        } else {
            look.t.page.mix(color, 0.42)
        };
        let bubble = col()
            .min_w(0.0)
            .max_w(COLUMN * if user { 0.70 } else { 0.78 })
            .radius(BUBBLE)
            .fill(fill)
            .px(16.0)
            .py(10.0)
            .gap(6.0)
            .opacity(if message.pending { 0.75 } else { 1.0 })
            .children(message.reply_to.as_ref().map(|(id, words)| quote(s, look, &key, id, words)))
            .children((!message.text.is_empty()).then(|| {
                if user {
                    crate::markdown::prompt::prompt_text(look, &format!("{key}/text"), &message.text, font)
                } else {
                    text(message.text.clone()).font(font).color(look.t.ink).wrap()
                }
            }));
        children = children.child(replyable(look, &key, message, bubble, user));
    }
    if user {
        return children;
    }
    if let Some(brief) = &message.brief {
        children = children.child(replyable(look, &format!("{key}/brief"), message, brief_card(s, look, &key, brief, card), false));
    }
    if let Some(card) = card.filter(|card| message.brief.is_none() || card.task.state == "started") {
        children = children.children(thread_tasks::rows(s, look, &format!("{key}/linked"), &[card]));
    }
    let listed: Vec<_> = message.task_ids.iter().filter_map(|id| by_task.get(id.as_str()).copied()).collect();
    children
        .children(thread_tasks::rows(s, look, &key, &listed))
        .children(thread_tasks::bulk(s, look, &key, &listed))
        .children((!message.cards.is_empty()).then(|| reply_cards(look, &key, &message.cards)))
        .children((!message.sources.is_empty()).then(|| sources(look, &key, &message.sources)))
}

fn started(message: &Message) -> bool {
    message.role == "event" && message.kind == "started"
}

fn time_label(s: &State, at: i64) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let zone = s.routines.zone();
    let today = local_time(s.angelo.now(), zone);
    let date = local_time(at, zone);
    let time = date.time_12h();
    let days = days_from_civil(today.year, today.month, today.day) - days_from_civil(date.year, date.month, date.day);
    match days {
        0 => format!("Today {time}"),
        1 => format!("Yesterday {time}"),
        _ => format!("{} {}, {time}", MONTHS[date.month as usize - 1], date.day),
    }
}

pub(super) fn thread(s: &State, look: Look, layer: &mut Layer) -> El {
    let cards = s.angelo_all_cards();
    let by_task: HashMap<_, _> = cards.iter().map(|card| (card.id.as_str(), card)).collect();
    let messages = &s.angelo.snapshot.messages;
    let briefed: HashSet<_> =
        messages.iter().filter(|message| message.brief.is_some()).filter_map(|message| message.task_id.as_deref()).collect();
    let mut visible = messages
        .iter()
        .filter(|message| !(started(message) && message.task_id.as_deref().is_some_and(|id| briefed.contains(id))))
        .peekable();
    let mut column = col().key("angelo/thread").role("log").label("Conversation").w_full().max_w(COLUMN).pt(12.0).pb(24.0).gap(6.0);
    let mut last: Option<&Message> = None;
    let asking: Vec<_> = s.angelo.snapshot.tasks.iter().filter(|task| task.state == "needs-answer" && task.question.is_some()).collect();
    let anchor = |task: &Task| {
        messages
            .iter()
            .rev()
            .find(|message| message.task_id.as_deref() == Some(task.id.as_str()))
            .or(messages.last())
            .map(|m| m.id.as_str())
    };
    while let Some(item) = visible.next() {
        let long_gap = last.is_none_or(|last| item.at.saturating_sub(last.at) >= 15 * 60_000);
        if long_gap {
            column = column.child(row().w_full().justify_center().mt(16.0).mb(6.0).child(line(look, time_label(s, item.at))));
        }
        let mut group = vec![item];
        if started(item) {
            while visible.peek().is_some_and(|next| started(next) && next.at.saturating_sub(group.last().unwrap().at) < 15 * 60_000) {
                group.push(visible.next().unwrap());
            }
        }
        let body = if group.len() > 1 {
            let key = format!("angelo/started/{}", item.id);
            let open = s.angelo.expanded.contains(&key);
            col()
                .gap(4.0)
                .child(
                    row().child(
                        Button::new(key.clone(), format!("Started {} tasks", group.len()))
                            .icon(&icons::PLAY)
                            .variant(Variant::Quiet)
                            .size(Size::Xs)
                            .on_press(move |s: &mut State, _| toggled(s, &key))
                            .build(look),
                    ),
                )
                .children(
                    group
                        .iter()
                        .filter(|_| open)
                        .map(|message| event(look, message, message.task_id.as_deref().and_then(|id| by_task.get(id).copied()), true)),
                )
        } else {
            message(s, look, item, &by_task, layer)
        };
        column = column.child(body.mt(if !long_gap && last.is_some_and(|last| last.role != item.role) { 12.0 } else { 0.0 }));
        for task in asking.iter().filter(|task| group.iter().any(|message| anchor(task) == Some(message.id.as_str()))) {
            column = column.children(super::asked::asked_question(s, look, task));
        }
        last = group.last().copied();
    }
    let pending = messages.iter().rev().find(|message| message.role == "user" && message.pending);
    let placing = cards.iter().find(|card| card.task.state == "routing");
    if pending.is_some() || placing.is_some() {
        let status = pending.and_then(|message| message.status.as_deref()).unwrap_or(if placing.is_some() && pending.is_none() {
            "Starting the task\u{2026}"
        } else {
            "Reading your message\u{2026}"
        });
        let since = pending.map(|message| message.at).or(placing.map(|card| card.task.created_at)).unwrap_or(0);
        let seconds = (s.angelo.now() - since).max(0) / 1000;
        let stop = pending.map(|message| {
            let id = message.id.clone();
            Button::new("angelo/working/stop", "Stop")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| s.angelo_stop_message(&id))
                .build(look)
                .group_opacity(0.0, 1.0)
        });
        column = column.child(
            row()
                .key("angelo/working")
                .role("status")
                .label("Working")
                .center_y()
                .gap(10.0)
                .mt(12.0)
                .px(4.0)
                .pt(4.0)
                .hover_group()
                .child(crate::settings::angelo::look::mascot(look, 28.0, &s.angelo.snapshot.color))
                .child(line(look, status).truncate().shrink())
                .child(text(format!("\u{b7} {seconds}s")).font(look.ui(TEXT_12).features("'tnum' 1")).color(look.t.ink3).nowrap())
                .children(stop),
        );
    }
    crate::ui::scroll::scroll_area_with(
        look,
        "angelo/scroll",
        row().w_full().px(20.0).justify_center().child(column),
        0.0,
        rune::ScrollSpec::stick_bottom(),
    )
    .grow(1.0)
    .min_h(0.0)
    .w_full()
}
