//! The floating join requests (`FleetRequests.tsx`, `FleetRequestCard.tsx`, `DeviceAllowPrompt.tsx`): a card over the
//! window's top right for each fleet request and phone or computer waiting for Allow, the cards for requests another
//! admin answered, and the dialog that stands in for them while Fleet is off.

use std::collections::{BTreeMap, BTreeSet};

use rune::{El, Tx, col, el, row, text};
use serde_json::json;

use super::machines::kind_of;
use super::parts;
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::logic::fleet::pending::{PendingDevice, format_code, read_push};
use crate::logic::fleet::rules::{
    ANSWERED_SECONDS, ARM_SECONDS, CODE_CAPTION, answered_detail, answered_title, can_allow, can_answer_requests, can_choose_all,
    computer_options, countdown, toggle_all, toggle_computer,
};
use crate::logic::fleet::{Choice, Member, Request, Scope, Snapshot};
use crate::settings::computers::map::Kind;
use crate::settings::devices::model::this_computer;
use crate::settings::rows::toggle_pill;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_WINDOW};
use crate::theme::typography::{SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Variant};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

/// The push that carries the waiting devices.
pub const PENDING_PUSH: &str = "devices:pending";
/// How long the ring on a request the page asked to show stays, in seconds.
pub const FLASH_SECONDS: f64 = 0.7;
/// The cards' width.
pub const WIDTH: f32 = 340.0;

/// One card's subject.
#[derive(Clone, Debug)]
pub enum Subject {
    Fleet(Request),
    Direct(PendingDevice),
}

/// An open card: its id and what it is about.
#[derive(Clone, Debug)]
pub struct Item {
    pub id: String,
    pub subject: Subject,
}

impl Item {
    fn later_key(&self) -> String {
        match &self.subject {
            Subject::Fleet(request) => format!("{}:{}", self.id, request.code.reveal()),
            Subject::Direct(device) => format!("{}:{}", self.id, device.code.as_ref().map(|code| code.reveal()).unwrap_or_default()),
        }
    }
}

/// What the cards remember.
#[derive(Clone, Debug, Default)]
pub struct Cards {
    pub started: bool,
    pub pushes: u64,
    pub devices: Vec<PendingDevice>,
    later: BTreeSet<String>,
    choices: BTreeMap<String, Choice>,
    armed_for: String,
    pub armed: bool,
    busy: bool,
    failure: Option<(String, String)>,
    flashing: String,
    focus: String,
    seen_flash: u32,
    pub zoom: Option<f32>,
}

impl State {
    /// Reads the waiting devices once and follows their pushes; true when the list moved. Costs a topic comparison.
    pub fn fleet_pending_follow(&mut self) -> bool {
        if !self.settings.pages.fleet.cards.started {
            self.settings.pages.fleet.cards.started = true;
            self.settings_request("fleet/pending", LOCAL, "devices:pending", json!([]), |s, answer| {
                if let Ok(list) = answer {
                    s.fleet_set_pending(PendingDevice::read_list(&list));
                }
            });
            return false;
        }
        let pushes = self.source.topic(PENDING_PUSH);
        if pushes == self.settings.pages.fleet.cards.pushes {
            return false;
        }
        self.settings.pages.fleet.cards.pushes = pushes;
        let Some(value) = self.source.last_push(PENDING_PUSH) else { return false };
        self.fleet_set_pending(read_push(&value))
    }

    fn fleet_set_pending(&mut self, list: Vec<PendingDevice>) -> bool {
        if self.settings.pages.fleet.cards.devices == list {
            return false;
        }
        self.settings.pages.fleet.cards.devices = list;
        self.fleet_cards_sync();
        true
    }

    /// The cards that are open: fleet requests still working, then devices waiting, the ones put off left out unless
    /// the page asked to show them, the focused one first.
    pub fn fleet_items(&self) -> Vec<Item> {
        let fleet = &self.settings.pages.fleet;
        let now = self.settings_now();
        let mut items: Vec<Item> = Vec::new();
        if fleet.enabled
            && let Some((snapshot, me)) = fleet.membership().member()
            && can_answer_requests(me)
        {
            items.extend(
                snapshot
                    .requests
                    .iter()
                    .filter(|request| request.until > now)
                    .map(|request| Item { id: format!("fleet:{}", request.member.id), subject: Subject::Fleet(request.clone()) }),
            );
        }
        items.extend(
            fleet
                .cards
                .devices
                .iter()
                .map(|device| Item { id: format!("direct:{}", device.key), subject: Subject::Direct(device.clone()) }),
        );
        let cards = &fleet.cards;
        items.retain(|item| item.id == cards.focus || !cards.later.contains(&item.later_key()));
        if let Some(at) = items.iter().position(|item| item.id == cards.focus) {
            let focused = items.remove(at);
            items.insert(0, focused);
        }
        items
    }

    fn fleet_cards_shown(&self) -> bool {
        let fleet = &self.settings.pages.fleet;
        (fleet.enabled && !fleet.answers.is_empty()) || !self.fleet_items().is_empty()
    }

    /// Keeps the arming and the clock that count a card down in step with what shows.
    pub(super) fn fleet_cards_sync(&mut self) {
        let top = self.fleet_items().first().map(|item| item.id.clone()).unwrap_or_default();
        let cards = &mut self.settings.pages.fleet.cards;
        if cards.armed_for != top {
            cards.armed_for = top.clone();
            cards.armed = false;
            if !top.is_empty() {
                self.timers.after("fleet/arm", ARM_SECONDS, |s| s.settings.pages.fleet.cards.armed = true);
            }
        }
        if self.fleet_cards_shown() {
            self.timers.every("fleet/cards", 1.0, |s| s.fleet_cards_tick());
        }
    }

    fn fleet_cards_tick(&mut self) -> bool {
        let clock = self.timers.now();
        let fleet = &mut self.settings.pages.fleet;
        fleet.answers.retain(|(_, shown)| clock - shown < ANSWERED_SECONDS);
        self.fleet_cards_sync();
        self.fleet_cards_shown()
    }

    /// Show request: the page asked for a request's card, which comes to the top with a ring.
    pub(super) fn fleet_cards_flash(&mut self) {
        let fleet = &mut self.settings.pages.fleet;
        if fleet.flash.1 == fleet.cards.seen_flash {
            return;
        }
        fleet.cards.seen_flash = fleet.flash.1;
        let id = format!("fleet:{}", fleet.flash.0);
        fleet.cards.focus = id.clone();
        fleet.cards.flashing = id;
        self.timers.after("fleet/flash", FLASH_SECONDS, |s| s.settings.pages.fleet.cards.flashing.clear());
        self.fleet_cards_sync();
    }

    pub(super) fn fleet_later(&mut self, id: &str) {
        let key = self.fleet_items().into_iter().find(|item| item.id == id).map(|item| item.later_key());
        let cards = &mut self.settings.pages.fleet.cards;
        if cards.focus == id {
            cards.focus.clear();
        }
        cards.later.extend(key);
        self.fleet_cards_sync();
    }

    fn fleet_choice(&self, id: &str, me: &Member) -> Choice {
        self.settings.pages.fleet.cards.choices.get(id).cloned().unwrap_or_else(|| Choice::first(me))
    }

    fn fleet_choose(&mut self, id: &str, change: impl FnOnce(&mut Choice)) {
        let Some(me) = self.fleet_me() else { return };
        let mut choice = self.fleet_choice(id, &me);
        change(&mut choice);
        self.settings.pages.fleet.cards.choices.insert(id.to_owned(), choice);
    }

    #[cfg(test)]
    pub fn fleet_card_answer_for_test(&mut self, item: &Item, allow: bool) {
        self.fleet_card_answer(item, allow);
    }

    fn fleet_card_answer(&mut self, item: &Item, allow: bool) {
        let cards = &mut self.settings.pages.fleet.cards;
        if cards.busy {
            return;
        }
        cards.busy = true;
        cards.failure = None;
        let id = item.id.clone();
        let done = move |s: &mut State, outcome: Result<(), String>| {
            let cards = &mut s.settings.pages.fleet.cards;
            cards.busy = false;
            if let Err(message) = outcome {
                cards.failure = Some((id, message));
            }
            s.fleet_cards_sync();
        };
        match &item.subject {
            Subject::Fleet(request) => {
                let Some(me) = self.fleet_me() else { return };
                let choice = self.fleet_choice(&item.id, &me);
                self.fleet_answer(request, allow, &choice, done);
            }
            Subject::Direct(device) => {
                let method = if allow { "devices:allow" } else { "devices:deny" };
                self.settings_request(format!("fleet/pending/{}", device.key), LOCAL, method, json!([device.key]), move |s, answer| {
                    match answer {
                        Ok(list) => {
                            s.settings.pages.fleet.cards.devices = PendingDevice::read_list(&list);
                            done(s, Ok(()));
                        }
                        Err(error) => {
                            s.settings_request("fleet/pending-reread", LOCAL, "devices:pending", json!([]), |s, answer| {
                                if let Ok(list) = answer {
                                    s.settings.pages.fleet.cards.devices = PendingDevice::read_list(&list);
                                }
                            });
                            done(s, Err(error.to_string()));
                        }
                    }
                });
            }
        }
    }
}

fn card_shell(look: Look, id: &str, flash: bool) -> El {
    let t = look.t;
    let card = col().key(format!("settings/fleet/card/{id}")).w(WIDTH).padding(14.0).radius(RADIUS_WINDOW).fill(t.surface);
    with_shadows(if flash { card.border(2.0, t.orange) } else { card }, shadow_overlay(t))
}

fn head(look: Look, kind: Kind, title: &str, subtitle: El, count: usize, later: Option<El>) -> El {
    let t = look.t;
    let tile = row()
        .size(36.0, 36.0)
        .radius(RADIUS_CARD)
        .fill(t.field)
        .center()
        .child(icons::glyph(crate::settings::computers::map::icon(kind), IconSize::S16, t.ink2))
        .child(el().absolute(26.0, 0.0).size(10.0, 10.0).radius(5.0).fill(t.orange).border(2.0, t.surface).a11y_hidden());
    let chip = (count > 1).then(|| {
        row().key("settings/fleet/card-position").h(22.0).px(8.0).radius(99.0).fill(t.field).center().child(
            text(format!("1 of {count}"))
                .font(look.ui(weight(crate::theme::typography::TEXT_11, crate::theme::typography::MEDIUM)))
                .color(t.ink2),
        )
    });
    row()
        .w_full()
        .gap(10.0)
        .child(tile)
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(1.0)
                .child(text(title.to_owned()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).w_full().wrap())
                .child(subtitle),
        )
        .children(chip)
        .children(if count > 1 { None } else { later })
}

fn pickers(look: Look, s: &State, item: &Item, snapshot: &Snapshot, me: &Member) -> El {
    let id = item.id.clone();
    let choice = s.fleet_choice(&id, me);
    let allowed = crate::logic::fleet::rules::access_options_for(me);
    let mut access = row().w_full().flex_wrap().gap(6.0);
    for (value, label, _) in &allowed {
        let (value, key) = (*value, id.clone());
        access = access.child(toggle_pill(
            look,
            format!("settings/fleet/card/{id}/access/{}", value.id()),
            label,
            choice.access == value,
            false,
            move |s| s.fleet_choose(&key, |choice| choice.access = value),
        ));
    }
    let options = computer_options(snapshot, me);
    let ids: Vec<String> = options.iter().map(|o| o.id.clone()).collect();
    let mut computers = row().w_full().flex_wrap().gap(6.0);
    if can_choose_all(me) {
        let key = id.clone();
        computers = computers.child(toggle_pill(
            look,
            format!("settings/fleet/card/{id}/computers/all"),
            crate::logic::fleet::rules::ALL_COMPUTERS,
            choice.computers == Scope::All,
            false,
            move |s| s.fleet_choose(&key, |choice| choice.computers = toggle_all(&choice.computers)),
        ));
    }
    for option in &options {
        let (key, pick, all) = (id.clone(), option.id.clone(), ids.clone());
        computers = computers.child(toggle_pill(
            look,
            format!("settings/fleet/card/{id}/computers/{}", option.id),
            &option.name,
            crate::logic::fleet::rules::computer_chosen(&choice.computers, &option.id),
            false,
            move |s| s.fleet_choose(&key, |choice| choice.computers = toggle_computer(&choice.computers, &pick, &all)),
        ));
    }
    col().w_full().mt(14.0).gap(8.0).child(access).child(computers)
}

fn buttons(look: Look, s: &State, item: &Item, allow_disabled: bool) -> El {
    let cards = &s.settings.pages.fleet.cards;
    let armed = cards.armed && cards.armed_for == item.id;
    let (deny_item, allow_item) = (item.clone(), item.clone());
    let deny = Button::new("settings/fleet/deny", "Deny")
        .variant(Variant::DangerGhost)
        .disabled(!armed || cards.busy)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_card_answer(&deny_item, false));
    let allow = Button::new("settings/fleet/allow", "Allow")
        .disabled(!armed || cards.busy || allow_disabled)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_card_answer(&allow_item, true));
    row().w_full().mt(14.0).gap(8.0).child(el().grow(1.0).child(deny.build(look))).child(el().grow(1.0).child(allow.build(look)))
}

fn request_card(look: Look, s: &State, item: &Item, count: usize) -> Option<El> {
    let t = look.t;
    let Subject::Fleet(request) = &item.subject else { return None };
    let (snapshot, me) = s.settings.pages.fleet.membership().member().map(|(a, b)| (a.clone(), b.clone()))?;
    let kind = kind_of(&request.member);
    let left = countdown(request.until, s.settings_now());
    let subtitle = row()
        .gap(6.0)
        .child(text(super::machines::kind_label(kind)).hint12(look))
        .child(text("·").font(look.ui(weight(TEXT_12, crate::theme::typography::REGULAR))).color(t.ink4))
        .child(
            text(left.text)
                .key("settings/fleet/card-countdown")
                .font(look.ui(weight(TEXT_12, crate::theme::typography::REGULAR)))
                .color(if left.low { t.orange_ink } else { t.ink3 }),
        );
    let id = item.id.clone();
    let later = IconButton::new("settings/fleet/later", &icons::MINUS_SIGN, "Later: it stays in Devices")
        .size(IconSide::S24)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_later(&id))
        .build(look);
    let cards = &s.settings.pages.fleet.cards;
    let choice = s.fleet_choice(&item.id, &me);
    let mut card = card_shell(look, &item.id, cards.flashing == item.id)
        .role("alertdialog")
        .label(format!("{} wants to join your fleet", request.member.name))
        .child(head(look, kind, &format!("{} wants to join your fleet", request.member.name), subtitle, count, Some(later)))
        .child(
            col()
                .w_full()
                .mt(14.0)
                .gap(8.0)
                .center()
                .child(parts::code(look, request.code.reveal(), false))
                .child(text(CODE_CAPTION).hint12(look)),
        )
        .child(pickers(look, s, item, &snapshot, &me));
    card = card.children(error(look, cards.failure.as_ref(), &item.id));
    Some(card.child(buttons(look, s, item, !can_allow(&choice.computers))))
}

fn error(look: Look, failure: Option<&(String, String)>, id: &str) -> Option<El> {
    failure
        .filter(|(failed, _)| failed == id)
        .map(|(_, message)| text(message.clone()).key("settings/fleet/card-error").error12(look).role("alert").mt(12.0).w_full().wrap())
}

fn direct_card(look: Look, s: &State, item: &Item, count: usize) -> Option<El> {
    let Subject::Direct(device) = &item.subject else { return None };
    let kind = crate::settings::computers::map::kind_of(device.name.as_deref().unwrap_or_default(), device.phone);
    let id = item.id.clone();
    let later = IconButton::new("settings/fleet/later", &icons::MINUS_SIGN, "Later: it stays in Devices")
        .size(IconSide::S24)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_later(&id))
        .build(look);
    let cards = &s.settings.pages.fleet.cards;
    let title = device.question(this_computer());
    let mut card = card_shell(look, &item.id, cards.flashing == item.id).role("alertdialog").label(title.clone()).child(head(
        look,
        kind,
        &title,
        text(super::machines::kind_label(kind)).hint12(look),
        count,
        Some(later),
    ));
    if let Some(code) = &device.code {
        card = card.child(
            col().w_full().mt(14.0).gap(8.0).center().child(parts::code(look, code.reveal(), false)).child(text(CODE_CAPTION).hint12(look)),
        );
    }
    card = card.children(error(look, cards.failure.as_ref(), &item.id));
    Some(card.child(buttons(look, s, item, false)))
}

fn answered_card(look: Look, answer: &crate::logic::fleet::rules::Answer) -> El {
    let t = look.t;
    let (fill, ink, glyph) =
        if answer.allowed { (t.green_tint, t.green_ink, &icons::TICK_02) } else { (t.red_tint, t.red_ink, &icons::CANCEL_01) };
    card_shell(look, &format!("answered/{}", answer.request.member.id), false).role("status").child(
        row()
            .w_full()
            .gap(10.0)
            .child(row().size(36.0, 36.0).radius(RADIUS_CARD).fill(fill).center().child(icons::glyph(glyph, IconSize::S16, ink)))
            .child(
                col()
                    .grow(1.0)
                    .min_w(0.0)
                    .gap(1.0)
                    .child(text(answered_title(answer)).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink))
                    .child(text(answered_detail(answer)).body12(look).w_full().wrap()),
            ),
    )
}

/// The stack of cards while something waits.
fn stack(s: &State, look: Look) -> Option<El> {
    let fleet = &s.settings.pages.fleet;
    let items = s.fleet_items();
    if !fleet.enabled || (items.is_empty() && fleet.answers.is_empty()) {
        return None;
    }
    let t = look.t;
    let mut stack = col().key("settings/fleet/requests").w(WIDTH).gap(12.0);
    for (answer, _) in &fleet.answers {
        stack = stack.child(answered_card(look, answer));
    }
    if let Some(top) = items.first() {
        let card = match top.subject {
            Subject::Fleet(_) => request_card(look, s, top, items.len()),
            Subject::Direct(_) => direct_card(look, s, top, items.len()),
        };
        let behind = (items.len() > 1).then(|| {
            with_shadows(
                el().absolute(10.0, 10.0).w(WIDTH - 20.0).h(80.0).radius(RADIUS_WINDOW).fill(t.surface).opacity(0.85).a11y_hidden(),
                crate::theme::elevation::shadow_raised(t),
            )
        });
        stack = stack.child(col().w(WIDTH).children(behind).children(card));
    }
    Some(stack)
}

/// The cards over the window's top right, or the dialog when Fleet is off.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    if !s.settings.pages.fleet.enabled {
        return prompt(s, look, layer);
    }
    if let Some(stack) = stack(s, look) {
        layer.push(col().absolute(0.0, 0.0).w_full().h_full().pt(56.0).pr(16.0).child(row().w_full().justify_end().child(stack)));
    }
}

/// The cards inside the Settings dialog, whose modal would block them anywhere else: top right of its `width`.
pub fn in_settings(s: &State, look: Look, width: f32) -> Option<El> {
    stack(s, look).map(|stack| el().absolute(width - WIDTH - 16.0, 44.0).child(stack))
}

/// The dialog for a waiting device while Fleet is off, over Settings too.
pub fn settings_prompt(s: &State, look: Look, layer: &mut Layer) {
    if !s.settings.pages.fleet.enabled {
        prompt(s, look, layer);
    }
}

fn prompt(s: &State, look: Look, layer: &mut Layer) {
    let t = look.t;
    let Some(device) = s.settings.pages.fleet.cards.devices.first() else { return };
    let cards = &s.settings.pages.fleet.cards;
    let id = format!("direct:{}", device.key);
    let armed = cards.armed && cards.armed_for == id;
    let this = this_computer();
    let family = look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named);
    let mut body = col().w_full().gap(12.0);
    if let Some(code) = &device.code {
        body = body.child(
            row().w_full().center().child(
                text(format_code(code.reveal()))
                    .key("settings/fleet/prompt-code")
                    .font(look.ui(weight(crate::theme::typography::TEXT_26, SEMIBOLD)).family(family))
                    .color(t.ink),
            ),
        );
    }
    body = body.children(error(look, cards.failure.as_ref(), &id));
    let item = Item { id: id.clone(), subject: Subject::Direct(device.clone()) };
    let (deny_item, allow_item) = (item.clone(), item);
    let deny = Button::new("settings/fleet/prompt-deny", "Deny")
        .variant(Variant::Ghost)
        .disabled(cards.busy || !armed)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_card_answer(&deny_item, false));
    let allow = Button::new("settings/fleet/prompt-allow", "Allow")
        .disabled(cards.busy || !armed)
        .on_press(move |s: &mut State, _: &mut Tx| s.fleet_card_answer(&allow_item, true));
    let question = device.question(this);
    let detail = device.detail(this);
    let spec = DialogSpec { key: "settings/fleet/prompt", title: &question, description: Some(&detail), width: 400.0, bar: false };
    dialog(look, spec, body, vec![deny.build(look), allow.build(look)], |_: &mut State, _: &mut Tx| {}, layer);
}
