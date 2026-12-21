//! What runs in the shown page for comments (`PageCommenting`): the picker and the box drawing while the user is
//! pinning, the pins layer, the card of the open comment, and the capture of the part a comment is about. Everything
//! goes over the page's DevTools as `Runtime.evaluate` and `Page.captureScreenshot`, and each answer comes back by its
//! token; a page that navigates drops what was running, and the next frame starts it again.

use std::collections::HashMap;

use base64::Engine;
use serde_json::{Value, json};

use super::scripts::{self, Card, Palette, PinState};
use super::shot;
use super::state::{self, Store};
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::page_comments::{PageElement, Pending, Rect};
use crate::platform::webview::PageCommand;

/// A DevTools message for a page: its id, then the command.
pub type Command = (String, PageCommand);

/// Failures of one kind in a row before the page is left alone until it loads again.
const GIVE_UP: u8 = 3;

/// The page the comments are on: the front tab, loaded.
#[derive(Clone, Debug, PartialEq)]
pub struct Want {
    pub tab: String,
    pub chat: String,
    pub url: String,
    pub title: String,
}

/// What the window must do after an answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    Send,
}

#[derive(Debug)]
enum Job {
    Ignore,
    Pick,
    Area,
    Describe,
    Hide(PageElement),
    Shot(PageElement),
    Tap,
    Card,
}

#[derive(Debug, Default)]
struct Driver {
    tab: String,
    chat: String,
    url: String,
    title: String,
    pins: Option<String>,
    pick: Option<u64>,
    area: Option<u64>,
    card: Option<(u64, String)>,
    tap: Option<u64>,
    capturing: bool,
    failures: u8,
    send_after: bool,
}

impl Driver {
    fn dead(&self) -> bool {
        self.failures >= GIVE_UP
    }
}

/// The comment machinery of the Browser panel.
#[derive(Debug, Default)]
pub struct Comments {
    pub store: Store,
    driver: Option<Driver>,
    jobs: HashMap<u64, (String, Job)>,
    next: u64,
    dirty: bool,
    seen: Option<(Want, u64)>,
    pub sending: bool,
    pub failed: bool,
    pub read_key: Option<String>,
    pub was_running: bool,
}

fn evaluate(expression: &str, wait: bool) -> String {
    json!({ "expression": expression, "awaitPromise": wait, "returnByValue": true }).to_string()
}

/// What a `Runtime.evaluate` answer says: `None` for `undefined`, else its value.
fn evaluated(result: &str) -> Result<Option<Value>, String> {
    let answer: Value = serde_json::from_str(result).map_err(|error| error.to_string())?;
    if let Some(failure) = answer.get("exceptionDetails") {
        let said = failure["exception"]["description"].as_str().or(failure["text"].as_str()).unwrap_or("The page's script failed.");
        return Err(said.to_owned());
    }
    let result = answer.get("result");
    if result.and_then(|result| result.get("type")).and_then(Value::as_str) == Some("undefined") {
        return Ok(None);
    }
    Ok(Some(result.and_then(|result| result.get("value")).cloned().unwrap_or(Value::Null)))
}

fn drawn(value: &Value) -> Option<Rect> {
    let number = |key: &str| value.get(key).and_then(Value::as_f64);
    Some(Rect { x: number("x")?, y: number("y")?, width: number("width")?, height: number("height")? })
}

impl Comments {
    /// Whether anything changed that [`Comments::reconcile`] should look at again.
    pub fn touch(&mut self) {
        self.dirty = true;
    }

    fn start(&mut self, tab: &str, job: Job, expression: &str, wait: bool, out: &mut Vec<Command>) -> u64 {
        self.next += 1;
        let token = self.next;
        self.jobs.insert(token, (tab.to_owned(), job));
        out.push((tab.to_owned(), PageCommand::Cdp { token, method: "Runtime.evaluate".to_owned(), params: evaluate(expression, wait) }));
        token
    }

    fn fire(&mut self, tab: &str, expression: &str, out: &mut Vec<Command>) {
        self.start(tab, Job::Ignore, expression, false, out);
    }

    fn stop(&mut self, tab: &str, token: Option<u64>, cancel: &str, out: &mut Vec<Command>) {
        if let Some(token) = token {
            self.jobs.remove(&token);
            self.fire(tab, cancel, out);
        }
    }

    fn teardown(&mut self, out: &mut Vec<Command>) {
        let Some(driver) = self.driver.take() else { return };
        self.stop(&driver.tab, driver.pick, scripts::PICK_CANCEL, out);
        self.stop(&driver.tab, driver.area, scripts::AREA_CANCEL, out);
        self.stop(&driver.tab, driver.card.map(|(token, _)| token), scripts::CARD_CANCEL, out);
        self.stop(&driver.tab, driver.tap, scripts::TAP_CANCEL, out);
        self.jobs.retain(|_, (tab, _)| *tab != driver.tab);
    }

    /// Brings the page in line with the Chat's comments: the pins, the picker while pinning, the open comment's card.
    /// A frame with nothing new does nothing.
    pub fn reconcile(&mut self, want: Option<&Want>, palette: &Palette, now: f64, out: &mut Vec<Command>) {
        let fingerprint = want.map(|want| (want.clone(), self.store.version));
        if !self.dirty && fingerprint == self.seen {
            return;
        }
        self.dirty = false;
        self.seen = fingerprint;
        let same = matches!((&self.driver, want), (Some(driver), Some(want)) if driver.tab == want.tab && driver.chat == want.chat);
        if !same {
            self.teardown(out);
        }
        let Some(want) = want else { return };
        let driver = self.driver.get_or_insert_with(|| Driver { tab: want.tab.clone(), chat: want.chat.clone(), ..Driver::default() });
        driver.url.clone_from(&want.url);
        driver.title.clone_from(&want.title);
        let chat = self.store.chat(&want.chat);
        let pins = state::pins(&chat, &want.url);
        let open_here = chat.open.as_ref().is_some_and(|open| pins.iter().any(|pin| &pin.id == open));
        let script = (!pins.is_empty() || !chat.sent.is_empty() || !chat.pending.is_empty()).then(|| scripts::pins(&pins, palette));
        let dead = driver.dead();
        let (tab, had_pins, had_card, had_tap) = (want.tab.clone(), driver.pins.clone(), driver.card.clone(), driver.tap);
        if script != had_pins {
            if let Some(script) = &script {
                self.fire(&tab, script, out);
            }
            self.driver_mut().pins = script;
        }
        let tapping = !pins.is_empty() && !dead;
        if tapping && had_tap.is_none() {
            let token = self.start(&tab, Job::Tap, scripts::TAP_ARM, true, out);
            self.driver_mut().tap = Some(token);
        } else if !tapping {
            self.stop(&tab, had_tap, scripts::TAP_CANCEL, out);
            self.driver_mut().tap = None;
        }
        let wanted_card = chat.open.clone().filter(|_| open_here && !dead);
        if had_card.as_ref().map(|(_, id)| id) != wanted_card.as_ref() {
            self.stop(&tab, had_card.map(|(token, _)| token), scripts::CARD_CANCEL, out);
            self.driver_mut().card = None;
        }
        if let Some(id) = wanted_card.filter(|id| self.driver_mut().card.is_none() && pins.iter().any(|pin| &pin.id == id))
            && let Some(card) = card_of(&chat, &pins, &id, &want.title, now)
        {
            let token = self.start(&tab, Job::Card, &scripts::card(&card, palette), true, out);
            self.driver_mut().card = Some((token, id));
            out.push((tab.clone(), PageCommand::Focus));
        }
        let picking = chat.commenting && !open_here && !self.driver_mut().capturing && !dead;
        let (had_pick, had_area) = (self.driver_mut().pick, self.driver_mut().area);
        if picking && had_pick.is_none() && had_area.is_none() {
            let pick = self.start(&tab, Job::Pick, &scripts::pick(palette), true, out);
            let area = self.start(&tab, Job::Area, &scripts::area(palette), true, out);
            let driver = self.driver_mut();
            driver.pick = Some(pick);
            driver.area = Some(area);
            out.push((tab, PageCommand::Focus));
        } else if !picking && (had_pick.is_some() || had_area.is_some()) {
            self.stop(&tab, had_pick, scripts::PICK_CANCEL, out);
            self.stop(&tab, had_area, scripts::AREA_CANCEL, out);
            let driver = self.driver_mut();
            driver.pick = None;
            driver.area = None;
        }
    }

    fn driver_mut(&mut self) -> &mut Driver {
        self.driver.as_mut().expect("a driver while the page is shown")
    }

    /// Asks the open card, if it is a draft, to hand over what was typed and send. `true` when there is none to ask:
    /// the drafts are all in the store already.
    pub fn flush_card(&mut self, out: &mut Vec<Command>) -> bool {
        let Some(driver) = &self.driver else { return true };
        let Some((_, id)) = &driver.card else { return true };
        let is_draft = self.store.get(&driver.chat).is_some_and(|chat| chat.pending.iter().any(|pin| &pin.id == id));
        if !is_draft {
            return true;
        }
        let tab = driver.tab.clone();
        self.driver_mut().send_after = true;
        self.fire(&tab, &scripts::card_submit("send"), out);
        false
    }

    fn begin_capture(&mut self, tab: &str, element: PageElement, out: &mut Vec<Command>) {
        let driver = self.driver_mut();
        driver.capturing = true;
        let (pick, area) = (driver.pick.take(), driver.area.take());
        self.stop(tab, pick, scripts::PICK_CANCEL, out);
        self.stop(tab, area, scripts::AREA_CANCEL, out);
        self.start(tab, Job::Hide(element), &scripts::hide_pins_for_capture(), true, out);
    }

    fn place(&mut self, tab: &str, element: PageElement, shot: Option<Vec<u8>>, out: &mut Vec<Command>) {
        let id = self.store.new_id();
        let driver = self.driver_mut();
        driver.capturing = false;
        let (chat, url, title) = (driver.chat.clone(), driver.url.clone(), driver.title.clone());
        self.fire(tab, &scripts::pins_hidden(false), out);
        self.store.add_pending(&chat, Pending { id: id.clone(), url, title, element, text: String::new(), shot });
        self.store.open(&chat, Some(id));
    }

    /// A page's answer to a message sent for it.
    pub fn answer(&mut self, tab: &str, token: u64, result: Result<String, String>, out: &mut Vec<Command>) -> Option<Effect> {
        let (job_tab, job) = self.jobs.remove(&token)?;
        self.dirty = true;
        if job_tab != tab || self.driver.as_ref().is_none_or(|driver| driver.tab != tab) {
            return None;
        }
        let chat = self.driver_mut().chat.clone();
        let value = result.clone().and_then(|text| evaluated(&text));
        match job {
            Job::Ignore => {}
            Job::Pick => {
                self.driver_mut().pick = None;
                match value {
                    Err(_) => self.driver_mut().failures += 1,
                    Ok(Some(Value::Null)) => self.store.set_commenting(&chat, false),
                    Ok(Some(found)) => {
                        if let Some(element) = PageElement::from_json(&found) {
                            self.begin_capture(tab, element, out);
                        }
                    }
                    Ok(None) => {}
                }
            }
            Job::Area => {
                self.driver_mut().area = None;
                match value {
                    Err(_) => self.driver_mut().failures += 1,
                    Ok(Some(found)) => {
                        if let Some(area) = drawn(&found) {
                            let describe = scripts::describe_area(area);
                            self.start(tab, Job::Describe, &describe, true, out);
                            self.driver_mut().capturing = true;
                        }
                    }
                    Ok(None) => {}
                }
            }
            Job::Describe => {
                match value.ok().flatten().as_ref().and_then(PageElement::from_json).filter(|element| element.area.is_some()) {
                    Some(element) => self.begin_capture(tab, element, out),
                    None => {
                        self.driver_mut().capturing = false;
                        self.store.set_commenting(&chat, false);
                    }
                }
            }
            Job::Hide(element) => {
                let params = json!({ "format": "png" }).to_string();
                self.next += 1;
                let token = self.next;
                self.jobs.insert(token, (tab.to_owned(), Job::Shot(element)));
                out.push((tab.to_owned(), PageCommand::Cdp { token, method: "Page.captureScreenshot".to_owned(), params }));
            }
            Job::Shot(element) => {
                let shot = result.ok().and_then(|text| cut(&text, &element));
                self.place(tab, element, shot, out);
            }
            Job::Tap => {
                self.driver_mut().tap = None;
                match value {
                    Err(_) => self.driver_mut().failures += 1,
                    Ok(Some(Value::String(id))) => self.store.open(&chat, Some(id)),
                    Ok(_) => {}
                }
            }
            Job::Card => return self.card_answer(&chat, value),
        }
        None
    }

    fn card_answer(&mut self, chat: &str, value: Result<Option<Value>, String>) -> Option<Effect> {
        let driver = self.driver_mut();
        driver.card = None;
        let Ok(Some(done)) = value else {
            driver.failures += 1;
            return None;
        };
        let send_after = std::mem::take(&mut driver.send_after);
        let id = done["id"].as_str().unwrap_or_default().to_owned();
        let action = done["action"].as_str().unwrap_or("close").to_owned();
        if let Some(text) = done["text"].as_str() {
            self.store.edit(chat, &id, text);
        }
        if self.store.get(chat).is_some_and(|chat| chat.open.as_deref() == Some(id.as_str())) {
            self.store.open(chat, None);
        }
        (action == "send" || send_after).then_some(Effect::Send)
    }
}

fn cut(result: &str, element: &PageElement) -> Option<Vec<u8>> {
    let data = serde_json::from_str::<Value>(result).ok()?.get("data")?.as_str()?.to_owned();
    let png = base64::engine::general_purpose::STANDARD.decode(data).ok()?;
    shot::crop(&png, element.area.unwrap_or(element.bounds), element.viewport.0)
}

fn card_of(chat: &state::Chat, pins: &[scripts::Pin], id: &str, title: &str, now: f64) -> Option<Card> {
    let pin = pins.iter().find(|pin| pin.id == id)?;
    let area = chat.pending.iter().find(|pending| pending.id == id).and_then(|pending| pending.element.area);
    let created = chat.sent.iter().find(|saved| saved.id == id).map(|saved| saved.created_at);
    let label = format!("Comment {} on {}", pin.n, if title.is_empty() { "page" } else { title });
    Some(Card {
        id: id.to_owned(),
        label,
        text: pin.text.clone(),
        selector: pin.selector.clone(),
        point: pin.point,
        area,
        sent: pin.state != PinState::Pending,
        ago: created.filter(|at| *at > 0).map(|at| activity_ago(at as f64, now)).unwrap_or_default(),
        note: pin.note.clone(),
        error: None,
    })
}
