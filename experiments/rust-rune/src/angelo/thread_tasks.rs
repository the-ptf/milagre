use rune::{El, col, el, row, text};
use serde_json::json;

use super::tasks::{Card, Column, Kind, Mark, PrIcon, PullRequest, start_label};
use super::thread::{BUBBLE, line, panel, safe_url};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::logic::prs::blockers::{PrState, PullRequestStatus, pull_request_presentation};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};

#[derive(Clone, Debug, PartialEq)]
pub struct MergeTarget {
    cwd: String,
    computer: String,
    number: u32,
    url: String,
    ready: bool,
}

impl MergeTarget {
    pub fn from_pr(cwd: String, computer: Option<&str>, pr: &PullRequestStatus) -> Option<Self> {
        if pr.state != PrState::Open {
            return None;
        }
        Some(Self {
            cwd,
            computer: computer.unwrap_or(LOCAL).into(),
            number: pr.number?,
            url: pr.url.clone(),
            ready: pull_request_presentation(pr).ready,
        })
    }
}

enum Action {
    Start(String),
    Merge(MergeTarget),
}

impl State {
    fn angelo_thread_action(&mut self, key: &str, actions: Vec<(String, Action)>) {
        if !self.angelo.running_actions.insert(key.into()) {
            return;
        }
        self.angelo.confirmed = None;
        let source = self.source.clone();
        let future = Box::pin(async move {
            let mut failed = Vec::new();
            for (title, action) in actions {
                let (computer, method, args) = match action {
                    Action::Start(id) => (LOCAL.into(), "orchestrator:task:start", json!([id])),
                    Action::Merge(pr) => (pr.computer, "pr:merge", json!([{ "cwd": pr.cwd, "number": pr.number, "method": "squash" }])),
                };
                let result = source.settings_call(computer.into(), method.into(), args).await.and_then(|value| {
                    if value["ok"].as_bool() == Some(false) {
                        anyhow::bail!("{}", value["message"].as_str().unwrap_or("GitHub didn't merge it."));
                    }
                    Ok(())
                });
                if let Err(error) = result {
                    failed.push(format!("{title} ({error})"));
                }
            }
            Ok(failed)
        });
        let key = key.to_owned();
        self.settings_await(format!("angelo/action/{key}"), future, move |s, result| {
            s.angelo.running_actions.remove(&key);
            match result {
                Ok(failed) if !failed.is_empty() => s.angelo.error = Some(format!("Couldn't finish {}", failed.join(", "))),
                Err(error) => s.angelo.error = Some(error.to_string()),
                _ => {}
            }
            s.angelo_read();
        });
    }

    pub(super) fn angelo_start_now(&mut self, key: &str, card: &Card) {
        self.angelo_thread_action(key, vec![(card.title.clone(), Action::Start(card.id.clone()))]);
    }
}

fn action_button(s: &State, look: Look, key: String, cards: &[&Card], merging: bool, bulk: bool) -> El {
    let count = cards.len();
    let (label, confirm) = match (merging, bulk) {
        (true, true) => (format!("Merge all {count}"), format!("Confirm: merge {count} PRs")),
        (true, false) => ("Merge".into(), "Confirm merge".into()),
        (false, _) => (format!("Start all {count}"), String::new()),
    };
    let ids: Vec<_> = cards.iter().map(|card| card.id.clone()).collect();
    let confirmed = s.angelo.confirmed.as_deref() == Some(&key);
    let busy = s.angelo.running_actions.contains(&key);
    let words = if busy {
        if merging { "Merging…" } else { "Starting…" }.into()
    } else if confirmed {
        confirm
    } else {
        label
    };
    Button::new(key.clone(), words)
        .variant(if confirmed { Variant::Primary } else { Variant::Secondary })
        .size(if bulk { Size::Sm } else { Size::Xs })
        .disabled(busy)
        .on_press(move |s: &mut State, _| {
            let cards = s.angelo_all_cards();
            let actions: Vec<_> = ids
                .iter()
                .filter_map(|id| {
                    let card = cards.iter().find(|card| card.id == *id)?;
                    let action = if merging {
                        Action::Merge(card.merge.clone().filter(|target| target.ready)?)
                    } else {
                        if card.task.state != "waiting" {
                            return None;
                        }
                        Action::Start(id.clone())
                    };
                    Some((card.title.clone(), action))
                })
                .collect();
            if actions.len() != ids.len() {
                s.angelo.confirmed = None;
                return;
            }
            if merging && s.angelo.confirmed.as_deref() != Some(&key) {
                s.angelo.confirmed = Some(key.clone());
            } else {
                s.angelo_thread_action(&key, actions);
            }
        })
        .build(look)
}

pub(super) fn bulk(s: &State, look: Look, key: &str, cards: &[&Card]) -> Option<El> {
    let ready: Vec<_> = cards.iter().copied().filter(|card| card.merge.as_ref().is_some_and(|pr| pr.ready)).collect();
    let waiting: Vec<_> = cards.iter().copied().filter(|card| card.task.state == "waiting").collect();
    let action = format!("{key}/bulk");
    let mut buttons = row().gap(8.0).pl(4.0);
    if ready.len() >= 2 {
        buttons = buttons.child(action_button(s, look, action.clone(), &ready, true, true));
    } else if waiting.len() >= 2 {
        buttons = buttons.child(action_button(s, look, action.clone(), &waiting, false, true));
    } else {
        return None;
    }
    Some(buttons.children((s.angelo.confirmed.as_deref() == Some(&action)).then(|| {
        Button::new(format!("{action}/cancel"), "Cancel")
            .variant(Variant::Quiet)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.angelo.confirmed = None)
            .build(look)
    })))
}

fn pr_action(s: &State, look: Look, key: &str, card: &Card) -> Option<El> {
    let target = card.merge.as_ref()?;
    if target.ready {
        return Some(action_button(s, look, format!("{key}/merge"), &[card], true, false));
    }
    let url = safe_url(&target.url)?;
    Some(
        Button::new(format!("{key}/open-pr"), "Open PR")
            .size(Size::Xs)
            .variant(Variant::Quiet)
            .on_press(move |_: &mut State, tx| drop(tx.open_url(&url)))
            .build(look),
    )
}

fn state(s: &State, look: Look, card: &Card) -> El {
    let t = look.t;
    let (words, color, icon, spinning) = if card.task.state == "waiting" {
        (start_label(&card.task, s.angelo.now(), "Starting in"), t.ink3, None, false)
    } else if card.kind == Kind::Deciding {
        ("Starting".into(), t.ink3, None, true)
    } else if card.failed() {
        ("Failed".into(), t.red_ink, Some(&icons::ALERT_CIRCLE), false)
    } else if card.column == Column::Needs {
        ("Needs you".into(), t.orange_ink, None, false)
    } else if card.column == Column::Running {
        ("Building".into(), t.ink3, None, true)
    } else if card.pull_request == Some(PullRequest::Merged) {
        ("Merged".into(), t.purple_ink, Some(&icons::GIT_MERGE), false)
    } else if card.column == Column::Review && matches!(&card.mark, Mark::Pr(mark) if mark.icon == PrIcon::Passed) {
        ("Checks passed".into(), t.green_ink, Some(&icons::GIT_PULL_REQUEST), false)
    } else if card.column == Column::Review {
        ("In review".into(), t.ink3, Some(&icons::VIEW), false)
    } else {
        ("Done".into(), t.ink3, Some(&icons::TICK_02), false)
    };
    row()
        .center_y()
        .gap(6.0)
        .children(icon.map(|glyph| icons::glyph(glyph, IconSize::S12, color)))
        .children(spinning.then(|| crate::ui::spinner(t, 12.0)))
        .child(text(words).font(look.ui(TEXT_12)).color(color))
}

pub(super) fn rows(s: &State, look: Look, key: &str, cards: &[&Card]) -> Option<El> {
    if cards.is_empty() {
        return None;
    }
    let mut list = panel(look, 500.0).key(format!("{key}/tasks")).clip_rounded(BUBBLE);
    for (index, card) in cards.iter().enumerate() {
        let key = format!("{key}/task/{}", card.id);
        let computer = (card.task.state == "started").then(|| card.computer.as_deref().unwrap_or("This computer"));
        let model =
            card.task.model.as_deref().map(|model| {
                crate::logic::routines::model_name(card.task.provider.as_deref().and_then(crate::data::Provider::from_id), model)
            });
        let meta = [card.project.as_deref(), computer, model.as_deref()].into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let mut body = row()
            .key(&key)
            .grow(1.0)
            .min_w(0.0)
            .h(48.0)
            .px(16.0)
            .gap(10.0)
            .center_y()
            .child(project_icon(look))
            .child(
                col()
                    .grow(1.0)
                    .min_w(0.0)
                    .child(text(card.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink).truncate())
                    .children((!meta.is_empty()).then(|| line(look, meta).truncate())),
            )
            .child(state(s, look, card));
        if let Some(chat) = card.key.clone() {
            body = body
                .role("button")
                .label(card.title.clone())
                .hover_fill(look.t.hover)
                .on_press(move |s: &mut State| s.angelo_open_task(&chat));
        }
        if index > 0 {
            list = list.child(el().w_full().h(1.0).fill(look.t.line));
        }
        list = list.child(row().w_full().center_y().child(body).children(pr_action(s, look, &key, card).map(|button| button.mr(12.0))));
    }
    Some(list)
}

pub(super) fn project_icon(look: Look) -> El {
    el().size(20.0, 20.0).center().radius(5.0).fill(look.t.field).child(icons::glyph(&icons::FOLDER_01, IconSize::S12, look.t.ink2))
}
