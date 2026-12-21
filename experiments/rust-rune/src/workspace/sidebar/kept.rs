//! The sidebar choices this device keeps across launches, as main keeps them in its preferences store:
//! `milagre.chatPins`, `milagre.hiddenComputers`, `milagre.chatRowShow`, `milagre.subchatsOpen`,
//! `milagre.sidebarClosedScopes`, `milagre.sidebarSnoozedOpen`, `milagre.chatFreeOrder` and `milagre.sidebarDoneOpen`, read and saved through
//! [`crate::data::DataSource::sidebar_prefs`].

use serde_json::{Map, Value, json};

use super::state::SidebarState;
use crate::app::State;
use crate::logic::lists::chat_row::{CHAT_ROW_FIELDS, parse_chat_row_show};
use crate::logic::lists::pins::parse_device_pins;
use crate::logic::lists::raw::Raw;

/// `value` as the `parse*` readers take it.
pub fn raw(value: &Value) -> Raw {
    match value {
        Value::Null => Raw::Null,
        Value::Bool(on) => Raw::Bool(*on),
        Value::Number(number) => number.as_f64().map_or(Raw::Null, Raw::Number),
        Value::String(text) => Raw::Str(text.clone()),
        Value::Array(items) => Raw::Array(items.iter().map(raw).collect()),
        Value::Object(fields) => Raw::Object(fields.iter().map(|(key, value)| (key.clone(), raw(value))).collect()),
    }
}

fn names(value: &Value) -> impl Iterator<Item = String> + '_ {
    value.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned)
}

fn sorted(set: &std::collections::HashSet<String>) -> Vec<&String> {
    let mut names: Vec<&String> = set.iter().collect();
    names.sort();
    names
}

/// The choices as saved.
pub fn encode(sidebar: &SidebarState) -> Value {
    let show: Map<String, Value> =
        CHAT_ROW_FIELDS.iter().map(|(field, _)| (field.id().to_owned(), json!(sidebar.show.get(*field)))).collect();
    json!({
        "chatPins": sidebar.prefs.pins,
        "hiddenComputers": sorted(&sidebar.prefs.hidden_computers),
        "chatRowShow": show,
        "subchatsOpen": sorted(&sidebar.prefs.open_families),
        "closedScopes": sorted(&sidebar.prefs.folded),
        "doneOpen": sidebar.done_open,
        "snoozedOpen": sidebar.snoozed_open,
        "freeOrder": sidebar.prefs.free,
    })
}

/// Puts saved choices back; a missing or malformed one keeps what the sidebar has.
pub fn apply(sidebar: &mut SidebarState, saved: &Value) {
    if !saved.is_object() {
        return;
    }
    if saved["chatPins"].is_object() {
        sidebar.prefs.pins = parse_device_pins(&raw(&saved["chatPins"]));
    }
    if saved["hiddenComputers"].is_array() {
        sidebar.prefs.hidden_computers = names(&saved["hiddenComputers"]).collect();
    }
    sidebar.show = parse_chat_row_show(&raw(&saved["chatRowShow"]), sidebar.show);
    if saved["subchatsOpen"].is_array() {
        sidebar.prefs.open_families = names(&saved["subchatsOpen"]).collect();
    }
    if saved["closedScopes"].is_array() {
        sidebar.prefs.folded = names(&saved["closedScopes"]).collect();
    }
    if let Some(open) = saved["doneOpen"].as_bool() {
        sidebar.done_open = open;
    }
    if let Some(ranks) = saved["freeOrder"].as_object() {
        sidebar.prefs.free = ranks
            .iter()
            .filter(|(key, _)| key.rsplit_once('#').is_some_and(|(_, id)| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit())))
            .filter_map(|(key, rank)| Some((key.clone(), rank.as_f64().filter(|rank| rank.is_finite())?)))
            .collect();
    }
    if let Some(open) = saved["snoozedOpen"].as_bool() {
        sidebar.snoozed_open = open;
    }
}

impl State {
    /// Keeps the sidebar's choices for the next launch.
    pub fn sidebar_keep(&mut self) {
        self.source.save_sidebar_prefs(encode(&self.sidebar));
    }
}
