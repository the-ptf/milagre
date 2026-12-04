//! The values Settings edits, with the desktop's defaults (`DEFAULTS` in `apps/desktop/app/src/lib/settings.ts`,
//! `CONTEXT_DEFAULTS`, `DONE_DEFAULTS`), read from and written to the settings object `data::DataSource` keeps under
//! the same keys.

use serde_json::{Map, Value, json};

use super::appearance::model::AppearanceState;
use crate::platform::updates::ReleaseChannel;

/// `notificationSchedule`: quiet outside these hours.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Schedule {
    /// Day indices, 0 = Sunday, never empty.
    pub days: Vec<u8>,
    /// `HH:MM`, on the half hour.
    pub start: String,
    pub end: String,
    pub time_zone: String,
}

impl Schedule {
    /// `workHoursSchedule`: weekdays, 9 AM to 5 PM.
    pub fn work_hours(time_zone: &str) -> Schedule {
        Schedule { days: vec![1, 2, 3, 4, 5], start: "09:00".into(), end: "17:00".into(), time_zone: time_zone.into() }
    }

    pub fn is_work_hours(&self) -> bool {
        self.start == "09:00" && self.end == "17:00" && self.days == [1, 2, 3, 4, 5]
    }

    fn read(value: &Value) -> Option<Schedule> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        let days: Vec<u8> = value.get("days")?.as_array()?.iter().filter_map(Value::as_u64).filter(|d| *d < 7).map(|d| d as u8).collect();
        (!days.is_empty()).then(|| Schedule {
            days,
            start: text("start").unwrap_or_else(|| "09:00".into()),
            end: text("end").unwrap_or_else(|| "17:00".into()),
            time_zone: text("timeZone").unwrap_or_else(|| "UTC".into()),
        })
    }

    fn write(&self) -> Value {
        json!({ "days": self.days, "start": self.start, "end": self.end, "timeZone": self.time_zone })
    }
}

/// Every value the Settings sections drawn here edit.
#[derive(Clone, Debug, PartialEq)]
pub struct SettingsStore {
    pub editor: String,
    pub chat_order: String,
    pub chat_list: String,
    /// `appearance.sidebarRows` is `edge`: the Title first list.
    pub title_first: bool,
    pub done_retention_hours: u32,
    pub snooze_minutes: u32,
    pub snooze_presets: Vec<super::snooze::Preset>,
    pub keep_awake: bool,
    pub follow_ups: String,
    pub device_notes: bool,
    pub expand_reasoning: bool,
    pub tool_call_display: String,
    pub notify_on_completion: bool,
    pub show_dock_badge: bool,
    pub notify_when_waiting: bool,
    pub schedule: Option<Schedule>,
    pub chime: String,
    pub routine_nudges: bool,
    pub floating_inbox: bool,
    /// The floating inbox shows working Chats and finished updates too, not only questions.
    pub inbox_activity: bool,
    pub workspace_tabs: bool,
    pub canvas_chats: bool,
    pub review_agent: bool,
    pub release_channel: ReleaseChannel,
    pub auto_update: bool,
    pub usage_display: String,
    pub usage_in_sidebar: String,
    /// `appearance.sidebarUsage` is `compact`: meters as one line of icons.
    pub compact_usage: bool,
    pub appearance: AppearanceState,
    pub default_model_id: String,
    pub default_permission_mode: String,
    pub claude_replies: String,
    pub open_links_in: String,
    pub tldr_enabled: bool,
    pub show_context_size: bool,
    pub compact_button_display: String,
    pub other_computers: bool,
    pub dictation_language: String,
    pub dictation_model: String,
    pub dictation_action: String,
    pub dictation_shortcut_mode: String,
    pub dictation_enabled: bool,
    pub dictation_symbols: bool,
    pub dictation_fix_up: bool,
    pub dictation_fix_model: String,
    /// This Mac shows its computers as a map or a list.
    pub computers_view: String,
}

impl Default for SettingsStore {
    fn default() -> Self {
        SettingsStore {
            editor: String::new(),
            chat_order: "created".into(),
            chat_list: "list".into(),
            title_first: false,
            done_retention_hours: 24,
            snooze_minutes: 60,
            snooze_presets: super::snooze::defaults(),
            keep_awake: true,
            follow_ups: "now".into(),
            device_notes: false,
            expand_reasoning: false,
            tool_call_display: "compact".into(),
            notify_on_completion: true,
            show_dock_badge: true,
            notify_when_waiting: true,
            schedule: None,
            chime: "system".into(),
            routine_nudges: true,
            floating_inbox: false,
            inbox_activity: true,
            workspace_tabs: false,
            canvas_chats: false,
            review_agent: false,
            release_channel: ReleaseChannel::Stable,
            auto_update: false,
            usage_display: "used".into(),
            usage_in_sidebar: "button".into(),
            compact_usage: false,
            appearance: AppearanceState::default(),
            default_model_id: "gpt-6.1-sol".into(),
            default_permission_mode: "ask".into(),
            claude_replies: "concise".into(),
            open_links_in: "milagre".into(),
            tldr_enabled: true,
            show_context_size: true,
            compact_button_display: "threshold".into(),
            other_computers: false,
            dictation_language: "auto".into(),
            dictation_model: "large-v3-turbo".into(),
            dictation_action: "paste".into(),
            dictation_shortcut_mode: "hold".into(),
            dictation_enabled: true,
            dictation_symbols: false,
            dictation_fix_up: true,
            dictation_fix_model: "auto".into(),
            computers_view: "map".into(),
        }
    }
}

impl SettingsStore {
    /// The store a settings object describes; missing or malformed keys keep their defaults.
    pub fn read(settings: &Map<String, Value>) -> SettingsStore {
        let d = SettingsStore::default();
        let text = |key: &str, fallback: &str| settings.get(key).and_then(Value::as_str).unwrap_or(fallback).to_string();
        let flag = |key: &str, fallback: bool| settings.get(key).and_then(Value::as_bool).unwrap_or(fallback);
        let number = |key: &str, fallback: u32| settings.get(key).and_then(Value::as_u64).map_or(fallback, |n| n as u32);
        let appearance = settings.get("appearance").and_then(Value::as_object);
        let look = |key: &str| appearance.and_then(|a| a.get(key)).and_then(Value::as_str);
        SettingsStore {
            editor: text("editorId", &d.editor),
            chat_order: text("chatOrder", &d.chat_order),
            chat_list: text("chatList", &d.chat_list),
            title_first: look("sidebarRows") == Some("edge"),
            done_retention_hours: number("doneRetentionHours", d.done_retention_hours),
            snooze_minutes: super::snooze::normalize_minutes(number("snoozeMinutes", d.snooze_minutes)),
            snooze_presets: super::snooze::read_presets(settings.get("snoozePresets")),
            keep_awake: flag("keepAwake", d.keep_awake),
            follow_ups: text("followUps", &d.follow_ups),
            device_notes: flag("deviceNotes", d.device_notes),
            expand_reasoning: flag("expandReasoning", d.expand_reasoning),
            tool_call_display: text("toolCallDisplay", &d.tool_call_display),
            notify_on_completion: flag("notifyOnCompletion", d.notify_on_completion),
            show_dock_badge: flag("showDockBadge", d.show_dock_badge),
            notify_when_waiting: flag("notifyWhenWaiting", d.notify_when_waiting),
            schedule: settings.get("notificationSchedule").and_then(Schedule::read),
            chime: text("notificationChime", &d.chime),
            routine_nudges: flag("routineNudges", d.routine_nudges),
            floating_inbox: flag("floatingInbox", d.floating_inbox),
            inbox_activity: flag("floatingInboxActivity", d.inbox_activity),
            workspace_tabs: flag("workspaceTabs", d.workspace_tabs),
            canvas_chats: flag("canvasChats", d.canvas_chats),
            review_agent: flag("reviewAgent", d.review_agent),
            release_channel: settings.get("releaseChannel").and_then(Value::as_str).and_then(ReleaseChannel::parse).unwrap_or_default(),
            auto_update: flag("autoUpdate", d.auto_update),
            usage_display: text("usageDisplay", &d.usage_display),
            usage_in_sidebar: text("usageInSidebar", &d.usage_in_sidebar),
            compact_usage: look("sidebarUsage") == Some("compact"),
            appearance: AppearanceState::read(settings),
            default_model_id: Some(text("defaultModelId", &d.default_model_id)).filter(|id| !id.is_empty()).unwrap_or(d.default_model_id),
            default_permission_mode: text("defaultPermissionMode", &d.default_permission_mode),
            claude_replies: text("claudeReplies", &d.claude_replies),
            open_links_in: if text("openLinksIn", "") == "external" { "external".into() } else { d.open_links_in },
            tldr_enabled: flag("tldrEnabled", d.tldr_enabled),
            show_context_size: flag("showContextSize", d.show_context_size),
            compact_button_display: text("compactButtonDisplay", &d.compact_button_display),
            other_computers: flag("otherComputers", d.other_computers),
            dictation_language: Some(text("dictationLanguage", &d.dictation_language))
                .filter(|code| super::voice::LANGUAGES.iter().any(|(known, _)| known == code))
                .unwrap_or(d.dictation_language),
            dictation_model: text("dictationModel", &d.dictation_model),
            dictation_action: if text("dictationAction", "") == "send" { "send".into() } else { d.dictation_action },
            dictation_shortcut_mode: if text("dictationShortcutMode", "") == "toggle" {
                "toggle".into()
            } else {
                d.dictation_shortcut_mode
            },
            dictation_enabled: settings.get("dictationEnabled") != Some(&Value::Bool(false)),
            dictation_symbols: settings.get("dictationSymbols") == Some(&Value::Bool(true)),
            dictation_fix_up: flag("dictationFixUp", d.dictation_fix_up),
            dictation_fix_model: Some(text("dictationFixModel", &d.dictation_fix_model))
                .filter(|model| super::voice::FIX_MODELS.iter().any(|(value, _)| value == model))
                .unwrap_or(d.dictation_fix_model),
            computers_view: if text("computersView", "") == "list" { "list".into() } else { d.computers_view },
        }
    }

    /// The settings object this store writes.
    pub fn write(&self) -> Map<String, Value> {
        let mut out = Map::new();
        for (key, value) in [
            ("editorId", json!(self.editor)),
            ("chatOrder", json!(self.chat_order)),
            ("chatList", json!(self.chat_list)),
            ("doneRetentionHours", json!(self.done_retention_hours)),
            ("snoozeMinutes", json!(self.snooze_minutes)),
            ("snoozePresets", Value::Array(self.snooze_presets.iter().map(super::snooze::Preset::write).collect())),
            ("keepAwake", json!(self.keep_awake)),
            ("followUps", json!(self.follow_ups)),
            ("deviceNotes", json!(self.device_notes)),
            ("expandReasoning", json!(self.expand_reasoning)),
            ("toolCallDisplay", json!(self.tool_call_display)),
            ("notifyOnCompletion", json!(self.notify_on_completion)),
            ("showDockBadge", json!(self.show_dock_badge)),
            ("notifyWhenWaiting", json!(self.notify_when_waiting)),
            ("notificationSchedule", self.schedule.as_ref().map_or(Value::Null, Schedule::write)),
            ("notificationChime", json!(self.chime)),
            ("routineNudges", json!(self.routine_nudges)),
            ("floatingInbox", json!(self.floating_inbox)),
            ("floatingInboxActivity", json!(self.inbox_activity)),
            ("workspaceTabs", json!(self.workspace_tabs)),
            ("canvasChats", json!(self.canvas_chats)),
            ("reviewAgent", json!(self.review_agent)),
            ("releaseChannel", json!(self.release_channel.as_str())),
            ("autoUpdate", json!(self.auto_update)),
            ("usageDisplay", json!(self.usage_display)),
            ("usageInSidebar", json!(self.usage_in_sidebar)),
            ("defaultModelId", json!(self.default_model_id)),
            ("defaultPermissionMode", json!(self.default_permission_mode)),
            ("claudeReplies", json!(self.claude_replies)),
            ("openLinksIn", json!(self.open_links_in)),
            ("tldrEnabled", json!(self.tldr_enabled)),
            ("showContextSize", json!(self.show_context_size)),
            ("compactButtonDisplay", json!(self.compact_button_display)),
            ("otherComputers", json!(self.other_computers)),
            ("dictationLanguage", json!(self.dictation_language)),
            ("dictationModel", json!(self.dictation_model)),
            ("dictationAction", json!(self.dictation_action)),
            ("dictationShortcutMode", json!(self.dictation_shortcut_mode)),
            ("dictationEnabled", json!(self.dictation_enabled)),
            ("dictationSymbols", json!(self.dictation_symbols)),
            ("dictationFixUp", json!(self.dictation_fix_up)),
            ("dictationFixModel", json!(self.dictation_fix_model)),
            ("computersView", json!(self.computers_view)),
        ] {
            out.insert(key.into(), value);
        }
        self.appearance.write(&mut out);
        if let Some(Value::Object(appearance)) = out.get_mut("appearance") {
            appearance.insert("sidebarRows".into(), json!(if self.title_first { "edge" } else { "classic" }));
            appearance.insert("sidebarUsage".into(), json!(if self.compact_usage { "compact" } else { "expanded" }));
        }
        out
    }

    /// The keys whose values differ from `before`'s, as a patch to save.
    pub fn patch_since(&self, before: &SettingsStore) -> Map<String, Value> {
        let (old, new) = (before.write(), self.write());
        new.into_iter().filter(|(key, value)| old.get(key) != Some(value)).collect()
    }

    /// Which plan usage the sidebar shows: `button`, `meters`, `compact` or `off` (`sidebarUsagePick`).
    pub fn sidebar_usage_pick(&self) -> &str {
        if self.usage_in_sidebar == "meters" && self.compact_usage { "compact" } else { &self.usage_in_sidebar }
    }

    /// Sets the pick, as `SIDEBAR_USAGE_PICKS` stores it: compact is meters with `sidebarUsage` compact.
    pub fn set_sidebar_usage(&mut self, pick: &str) {
        self.compact_usage = pick == "compact";
        self.usage_in_sidebar = if pick == "compact" { "meters".into() } else { pick.into() };
    }

    /// The Chat list choice: one list, title first, by Project or tree.
    pub fn chat_list_pick(&self) -> &str {
        if self.chat_list == "list" && self.title_first { "title-first" } else { &self.chat_list }
    }

    pub fn set_chat_list(&mut self, pick: &str) {
        self.title_first = pick == "title-first";
        self.chat_list = if pick == "title-first" { "list".into() } else { pick.into() };
    }
}
