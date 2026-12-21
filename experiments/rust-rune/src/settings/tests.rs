//! Settings: search, the store, navigation, toggles, Appearance and the keybinding recorder.

use rune::{Env, Key, KeyEvent, KeyPlatform, Mods, Runtime, Shortcut, TextEdit};

use super::appearance::custom::{parse_custom_theme, seeds_from, serialize_custom_theme};
use super::appearance::editor::{BAD_PASTE, NO_CLIPBOARD, is_hex6};
use super::appearance::model::AppearanceState;
use super::appearance::tile_detail;
use super::keybindings::logic::{Recording, own};
use super::keybindings::{ALL, Keys};
use super::nav::{Section, this_mac_label};
use super::rows::row_key;
use super::snooze::{self, Clock, Line, Preset};
use super::store::SettingsStore;
use super::{SEARCH, editors};
use crate::app::{State, WINDOW_SIZE};
use crate::data::LOCAL;
use crate::logic::usage::time::{FixedZone, epoch_ms};
use crate::platform::commands::Command;
use crate::settings::testing::*;
use crate::theme::Scheme;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    state.open_settings(None);
    change(&mut state);
    draw(state, false)
}

fn key(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(1.0);
}

#[test]
fn the_nav_opens_each_page() {
    let mut rt = runtime(|_| {});
    for section in [Section::Appearance, Section::Chat, Section::Notifications, Section::Keybindings, Section::General] {
        press(&mut rt, &section.nav_key());
        assert_eq!(rt.state.settings.section, section);
        assert!(rt.find(&format!("settings/page/{}", section.id())).is_some(), "{section:?} draws its page");
    }
}

#[test]
fn search_finds_rows_moves_and_opens_the_active_hit() {
    let mut rt = runtime(|s| s.settings.query = focused("theme"));
    let hits = rt.state.settings_hits();
    assert!(!hits.is_empty());
    assert!(hits.iter().take(3).any(|hit| hit.entry.title.to_lowercase().contains("theme")), "titles outrank the rest");
    assert_eq!(rt.state.settings_active(hits.len()), Some(0));
    rt.state.settings_move(-1);
    assert_eq!(rt.state.settings_active(hits.len()), Some(hits.len() - 1), "Up from the first wraps to the last");
    rt.state.settings_move(1);
    rt.frame(1.0);
    let first = hits[0].entry.clone();
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.settings.section, first.page);
    assert!(rt.state.settings.query.text.is_empty(), "opening a hit clears the search");
}

#[test]
fn search_hits_end_inside_the_nav_column() {
    for query in ["a", "sync source branch", "keep task chats", "switch accounts", "computer"] {
        let rt = runtime(|s| s.settings.query = focused(query));
        let elements = rt.elements();
        let Some(list) = elements.iter().position(|e| e.key.as_deref() == Some("settings/hits")) else { panic!("{query:?} draws no hits") };
        let column = rt.presented("settings/hits-scroll").expect("the hits").0;
        let inside = |mut index: usize| loop {
            match elements[index].parent {
                Some(parent) if parent == list => return true,
                Some(parent) => index = parent,
                None => return false,
            }
        };
        let words: Vec<_> = elements.iter().enumerate().filter(|(i, e)| e.text.is_some() && inside(*i)).map(|(_, e)| e).collect();
        assert!(!words.is_empty(), "{query:?} draws hits");
        for e in words {
            let text = e.text.clone().unwrap_or_default();
            assert!(e.rect[0] + e.rect[2] <= column[0] + column[2] + 0.5, "{query:?}: {text:?} at {:?} runs past {column:?}", e.rect);
            let fits = e.text_size.is_none_or(|size| size[0] <= e.rect[2] + 0.5);
            assert!(fits || e.truncate, "{query:?}: {text:?} is cut without an ellipsis");
        }
    }
}

#[test]
fn a_row_a_search_hit_jumps_to_stays_lit_and_then_goes_back_at_once() {
    let mut rt = runtime(|s| s.settings.query = focused("theme"));
    rt.poll = crate::app::spec().poll;
    let entry = rt
        .state
        .settings_hits()
        .into_iter()
        .map(|hit| hit.entry)
        .find(|entry| entry.target == super::Target::None && entry.title != entry.page.title())
        .expect("a hit on a row");
    rt.state.settings_jump(&entry, &mut rune::Tx::default());
    rt.frame(0.0);
    assert!(super::rows::lit(&rt.state, &entry.title));
    let key = super::rows::row_key(&entry.title);
    let fill = |rt: &Runtime<State>| rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key.as_str())).map(|e| e.fill);
    let accent = rt.state.look(true).t.accent;
    let held = fill(&rt).expect("the row is drawn");
    assert!((held.a - 0.24).abs() < 0.01 && (held.r - accent.r).abs() < 0.01, "accent at 24% at once: {held:?}");
    rt.frame(super::FOUND_FOR - 0.1);
    assert!(super::rows::lit(&rt.state, &entry.title), "still lit just before 2.6 seconds");
    assert!((fill(&rt).expect("drawn").a - 0.24).abs() < 0.01, "held without a fade");
    rt.frame(0.2);
    assert!(!super::rows::lit(&rt.state, &entry.title), "the light goes after 2.6 seconds");
    assert!(fill(&rt).expect("drawn").a < 0.01, "and leaves at once");
    assert_eq!(rt.state.settings.highlight.as_deref(), Some(entry.title.as_str()), "the page still knows the row it jumped to");
}

#[test]
fn escape_clears_the_search_before_it_closes_settings() {
    let mut rt = runtime(|s| s.settings.query = focused("dots"));
    key(&mut rt, Key::Escape);
    assert!(rt.state.settings.open);
    assert!(rt.state.settings.query.text.is_empty());
    rt.state.close_settings();
    assert!(!rt.state.settings.open);
}

fn opened_from_the_window() -> Runtime<State> {
    let mut rt = rune::App::new(crate::app::spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt.update(|s, _| s.open_settings(None));
    rt.frame(1.0);
    rt.frame(1.0);
    rt
}

fn type_text(rt: &mut Runtime<State>, text: &str) {
    for c in text.chars() {
        rt.key(KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() });
        rt.frame(0.016);
    }
}

#[test]
fn enter_in_the_search_opens_the_highlighted_hit() {
    let mut rt = opened_from_the_window();
    type_text(&mut rt, "theme");
    assert_eq!(rt.state.settings.query.text, "theme", "typing lands in the search");
    let hits = rt.state.settings_hits();
    assert!(hits.len() > 1);
    key(&mut rt, Key::Down);
    assert_eq!(rt.state.settings_active(hits.len()), Some(1));
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.settings.section, hits[1].entry.page);
    assert!(rt.state.settings.query.text.is_empty(), "opening a hit clears the search");
}

#[test]
fn a_second_escape_closes_settings_once_the_search_lets_go() {
    let mut rt = opened_from_the_window();
    type_text(&mut rt, "dots");
    key(&mut rt, Key::Escape);
    assert!(rt.state.settings.open && rt.state.settings.query.text.is_empty(), "the first clears the search");
    key(&mut rt, Key::Escape);
    assert!(!rt.state.settings.open, "with the search empty, Escape closes Settings");
}

#[test]
fn command_k_over_settings_puts_the_palette_on_top() {
    let mut rt = opened_from_the_window();
    rt.key(KeyEvent { key: Key::Command('k'), mods: Mods { cmd: true, ..Mods::default() } });
    rt.frame(1.0);
    rt.frame(1.0);
    assert!(rt.state.palette.open && rt.state.settings.open);
    let drawn: Vec<String> = rt.elements().into_iter().filter_map(|e| e.key).collect();
    let at = |key: &str| drawn.iter().position(|k| k == key).unwrap_or_else(|| panic!("{key} is drawn"));
    assert!(at("palette") > at("settings"), "the palette draws over Settings");
    assert_eq!(drawn.iter().filter(|k| k.ends_with("-scrim")).count(), 2, "{drawn:?}");
    type_text(&mut rt, "theme");
    assert_eq!(rt.state.palette.query.text, "theme", "typing lands in the palette");
    assert!(rt.state.settings.query.text.is_empty());
    key(&mut rt, Key::Escape);
    assert!(!rt.state.palette.open && rt.state.settings.open, "Escape closes the palette first");
}

#[test]
fn search_hits_read_as_buttons_with_the_active_one_current() {
    let rt = runtime(|s| s.settings.query = focused("theme"));
    let tree = rt.accessibility_tree();
    let hits: Vec<_> = tree.nodes.iter().filter(|(_, node)| node.label().is_some_and(|l| l.to_lowercase().contains("theme"))).collect();
    assert!(!hits.is_empty());
    for (_, node) in &hits {
        assert_ne!(node.role(), rune::accesskit::Role::Switch, "{node:?}");
        assert!(node.toggled().is_none(), "a hit is not a toggle: {node:?}");
    }
}

#[test]
fn the_close_button_and_open_settings_command() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "settings/close");
    assert!(!rt.state.settings.open);
    rt.state.open_settings(Some(Section::Keybindings));
    rt.frame(3.0);
    assert!(rt.state.settings.open);
    assert_eq!(rt.state.settings.section, Section::Keybindings);
    assert!(rt.state.settings.query.focused, "Settings opens on its search");
    assert_eq!(Command::from_id("settings.open"), Some(Command::OpenSettings));
}

fn focused(text: &str) -> TextEdit {
    let mut edit = TextEdit::new(text);
    edit.focused = true;
    edit
}

#[test]
fn the_store_round_trips_every_key() {
    let mut store = SettingsStore {
        snooze_presets: vec![Preset::After(30), Preset::At { day: "friday".into(), time: "17:30".into() }],
        snooze_minutes: 120,
        ..SettingsStore::default()
    };
    store.appearance.color_theme = "gray".into();
    store.appearance.chat_width = "custom".into();
    store.appearance.chat_width_px = 1200;
    store.appearance.custom = Some(seeds_from("nord"));
    store.appearance.custom_enabled = true;
    let read = SettingsStore::read(&store.write());
    assert_eq!(read, store);
}

#[test]
fn the_store_falls_back_to_main_defaults() {
    let read = SettingsStore::read(&serde_json::Map::new());
    assert_eq!(read.snooze_presets, snooze::defaults());
    assert_eq!(read.snooze_minutes, 60);
    assert_eq!(read.appearance, AppearanceState::default());
    let mut odd = serde_json::Map::new();
    odd.insert("snoozeMinutes".into(), 7.into());
    assert_eq!(SettingsStore::read(&odd).snooze_minutes, 60, "a duration main doesn't offer reads as the default");
}

#[test]
fn snooze_options_say_what_the_menu_offers() {
    let zone = FixedZone(0);
    let morning = Clock { now: epoch_ms(2026, 12, 3, 10, 0, 0), zone: &zone };
    assert_eq!(
        snooze::footer(&snooze::defaults(), &morning),
        "Menu now: In 1 hour · In 3 hours · This evening · Tomorrow · Next week. Weekdays mean the next one after today."
    );
    let night = Clock { now: epoch_ms(2026, 12, 3, 19, 0, 0), zone: &zone };
    let lines = snooze::lines(&snooze::defaults(), &night);
    assert_eq!(lines[2], Line::Note("Passed for today"));
    assert_eq!(lines[3], Line::Shows { label: "Tomorrow".into(), when: "Fri 9:00".into() });
    let same = [Preset::After(60), Preset::At { day: "today".into(), time: "20:00".into() }];
    assert_eq!(snooze::lines(&same, &night)[1], Line::Note("Same time as an option above"));
    assert_eq!(snooze::footer(&[], &night), "The Snooze menu is empty. The Snooze button still works.");
    assert_eq!(snooze::next_preset(&snooze::defaults()), Preset::After(30));
}

#[test]
fn a_theme_tile_repaints_the_window() {
    let mut rt = runtime(|s| s.settings.go(Section::Appearance, super::Target::None));
    let before = rt.state.ap.themes.map(|pair| pair as *const _);
    press(&mut rt, "settings/theme/gray");
    assert_eq!(rt.state.settings.store.appearance.color_theme, "gray");
    assert_ne!(rt.state.ap.themes.map(|pair| pair as *const _), before);
    assert!(tree(&rt).contains("Catppuccin Mocha"), "tiles outside Milagre say their group");
    assert_eq!(tile_detail("milagre-blue", ""), "Default");
    assert_eq!(tile_detail("nord", "Snow Storm"), "Light: Snow Storm");
}

#[test]
fn a_size_select_changes_the_text_at_once() {
    let mut rt = runtime(|s| s.settings.go(Section::Appearance, super::Target::None));
    press(&mut rt, "settings/chat-size-value");
    press(&mut rt, "settings/chat-size/3");
    assert_eq!(rt.state.settings.store.appearance.chat_size, "large");
    assert_eq!(rt.state.ap.chat_size, 16.0);
    assert!(tree(&rt).contains("Chat size: 16 px"));
}

#[test]
fn the_custom_theme_saves_typed_pasted_and_reset_colors() {
    let mut rt = runtime(|s| s.settings.go(Section::Appearance, super::Target::None));
    press(&mut rt, super::appearance::CUSTOM_CHECK);
    let a = &rt.state.settings.store.appearance;
    assert!(a.custom_enabled);
    assert_eq!(a.color_theme, "custom");
    assert!(rt.find("settings/custom-editor").is_some());

    let state = &mut rt.state;
    let saved = state.settings.store.appearance.custom.clone().expect("seeds").light.background;
    state.settings.custom.sources[0] = saved;
    state.settings.custom.seeds[0] = TextEdit::new("#11223");
    state.edit_seed(Scheme::Light, 0);
    assert_ne!(state.settings.store.appearance.custom.as_ref().map(|c| c.light.background.as_str()), Some("#11223"));
    state.settings.custom.seeds[0] = TextEdit::new("#AABBCC");
    state.edit_seed(Scheme::Light, 0);
    assert_eq!(state.settings.store.appearance.custom.as_ref().map(|c| c.light.background.as_str()), Some("#aabbcc"));

    state.paste_custom_theme(None);
    assert_eq!(state.settings.custom.paste_error.as_deref(), Some(NO_CLIPBOARD));
    state.paste_custom_theme(Some("{\"light\":{}}"));
    assert_eq!(state.settings.custom.paste_error.as_deref(), Some(BAD_PASTE));
    let nord = serialize_custom_theme(&seeds_from("nord"));
    state.paste_custom_theme(Some(&nord));
    assert_eq!(state.settings.custom.paste_error, None);
    assert_eq!(state.settings.store.appearance.custom, parse_custom_theme(&nord));
    state.reset_custom_theme();
    assert_eq!(state.settings.store.appearance.custom, Some(seeds_from("milagre-blue")));

    press(&mut rt, super::appearance::CUSTOM_CHECK);
    assert_eq!(rt.state.settings.store.appearance.color_theme, "milagre-blue", "off goes back to the default theme");
    assert!(is_hex6("#a1b2c3") && !is_hex6("#abc") && !is_hex6("a1b2c3f"));
}

#[test]
fn the_custom_chat_width_clamps_and_restores() {
    let mut state = State::fixture();
    state.settings_change(|s| s.appearance.chat_width = "custom".into());
    state.settings.custom.width = TextEdit::new("99999");
    state.commit_chat_width();
    assert_eq!(state.settings.store.appearance.chat_width_px, 2400);
    state.settings.custom.width = TextEdit::new("");
    state.commit_chat_width();
    assert_eq!(state.settings.custom.width.text, "2400", "an empty field puts the saved width back");
    assert_eq!(state.ap.chat_width, Some(2400.0));
}

#[test]
fn checkboxes_toggle_and_save() {
    let mut rt = runtime(|s| s.settings.go(Section::Appearance, super::Target::None));
    assert!(rt.state.settings.store.appearance.grain);
    press(&mut rt, &row_key("Film grain"));
    assert!(!rt.state.settings.store.appearance.grain);
    assert!(tree(&rt).contains("Film grain"));
}

fn chord(text: &str) -> Shortcut {
    Shortcut::parse_on(text, KeyPlatform::current()).expect("a chord")
}

fn recorded(state: &mut State, command: &str, index: Option<usize>, text: &str) {
    state.settings.keys.recording = Some(Recording { command: command.into(), index });
    state.recorded(Some(&chord(text)));
}

#[test]
fn the_recorder_saves_asks_replaces_unbinds_and_resets() {
    let mut state = State::fixture();
    state.read_keybindings(LOCAL);
    let before = own(&state.settings.keys.state.rules, "chat.find").len();

    recorded(&mut state, "chat.find", None, "mod+shift+y");
    let keys = own(&state.settings.keys.state.rules, "chat.find");
    assert_eq!(keys.len(), before + 1);
    assert!(state.host.keymap.menu_chord(Command::FindInChat).is_some());

    let palette = own(&state.settings.keys.state.rules, "commandPalette.toggle")[0].key.clone();
    recorded(&mut state, "chat.find", None, &palette);
    let pending = state.settings.keys.pending.clone().expect("a conflict waits");
    assert_eq!(pending.conflicts, vec!["commandPalette.toggle".to_string()]);
    assert!(pending.error.is_none());
    state.replace_pending();
    assert!(own(&state.settings.keys.state.rules, "commandPalette.toggle").iter().all(|rule| rule.key != palette));

    recorded(&mut state, "chat.find", None, "l");
    let error = state.settings.keys.pending.clone().and_then(|p| p.error).expect("a bare key waits");
    assert!(error.ends_with("or an F key alone."), "{error}");
    state.settings.keys.pending = None;

    let count = own(&state.settings.keys.state.rules, "chat.find").len();
    state.remove_key("chat.find", count - 1);
    assert_eq!(own(&state.settings.keys.state.rules, "chat.find").len(), count - 1);
    state.reset_command("chat.find");
    state.reset_command("commandPalette.toggle");
    assert_eq!(own(&state.settings.keys.state.rules, "chat.find").len(), before);
    assert!(own(&state.settings.keys.state.rules, "commandPalette.toggle").iter().any(|rule| rule.key == palette));
}

#[test]
fn conditions_save_valid_text_only() {
    let mut state = State::fixture();
    state.read_keybindings(LOCAL);
    let saved = String::new();
    state.settings.keys.whens.insert(("chat.find".into(), 0), (saved.clone(), TextEdit::new("terminalFocus &&")));
    state.commit_when("chat.find", 0, &saved);
    assert_eq!(own(&state.settings.keys.state.rules, "chat.find")[0].when, None);
    state.settings.keys.whens.insert(("chat.find".into(), 0), (saved.clone(), TextEdit::new("!terminalFocus")));
    state.commit_when("chat.find", 0, &saved);
    assert_eq!(own(&state.settings.keys.state.rules, "chat.find")[0].when.as_deref(), Some("!terminalFocus"));
}

#[test]
fn keybindings_apply_to_every_computer_by_default() {
    let mut rt = runtime(|s| {
        s.read_keybindings(ALL);
        s.settings.go(Section::Keybindings, super::Target::None);
    });
    assert_eq!(Keys::default().computer, ALL);
    assert_eq!(rt.state.settings.keys.shown(), LOCAL);
    assert!(!rt.state.keys_targets().is_empty());
    let page = tree(&rt);
    assert!(page.contains("Computers: All computers"), "{page}");
    assert!(page.contains("Search keybindings"));
    assert!(page.contains("Add a key for Find in Chat"));
    press(&mut rt, "settings/kb/chat.find/add");
    assert!(rt.find("settings/kb/recording").is_some(), "the recording chip shows");
    assert!(tree(&rt).contains("Press keys"));
}

#[test]
fn rows_and_controls_have_names() {
    let rt = runtime(|s| s.settings.go(Section::Appearance, super::Target::None));
    let page = tree(&rt);
    for name in ["Search settings", "Close Settings", "Mode", "Theme", "Interface font: System (SF Pro)", "Diff colors: Red & green"] {
        assert!(page.contains(name), "{name} is named");
    }
    assert!(rt.find(SEARCH).is_some());
}

#[test]
fn small_helpers_follow_main() {
    assert_eq!(this_mac_label(""), "This Mac");
    assert_eq!(this_mac_label("Studio"), "Studio (this Mac)");
    let found =
        vec![editors::Editor { id: "zed".into(), name: "Zed".into() }, editors::Editor { id: "cursor".into(), name: "Cursor".into() }];
    assert_eq!(editors::pick(&found, "cursor").map(|e| e.name.as_str()), Some("Cursor"));
    assert_eq!(editors::pick(&found, "vim").map(|e| e.name.as_str()), Some("Zed"));
    assert_eq!(editors::pick(&[], "vim"), None);
}

#[test]
fn the_dialog_keeps_clear_of_the_window_strip() {
    let mut rt = runtime(|_| {});
    rt.frame(1.0);
    let dialog = rt.presented("settings").expect("Settings is drawn").0;
    let (w, h) = WINDOW_SIZE;
    let strip = crate::workspace::CHROME_HEIGHT;
    assert_eq!([dialog[1], dialog[1] + dialog[3]], [strip, h - strip], "44 above and below, as main's SettingsModal");
    assert_eq!([dialog[0], dialog[2]], [(w - super::DIALOG_WIDTH) / 2.0, super::DIALOG_WIDTH]);
}

#[test]
fn nav_rows_leave_main_s_scroll_bar_gutter() {
    let rt = runtime(|_| {});
    let nav = rt.presented("settings/sidebar").expect("the sidebar").0;
    let general = rt.presented(&Section::General.nav_key()).expect("General's row").0;
    assert_eq!([general[0] - nav[0], general[2]], [8.0, 221.0], "mx-2 in a 248 column, less its border and 10 px gutter");
}

#[test]
fn the_page_column_moves_half_a_scroll_bar_left_while_it_overflows() {
    let gutter = super::Gutter::default();
    let mut at = rune::ScrollPos::default();
    at.viewport = [900.0, 600.0];
    gutter.follow(at);
    assert_eq!(gutter.0.get(), [0.0, 0.0], "a page that fits stays centred");
    at.max = [0.0, 120.0];
    gutter.follow(at);
    assert_eq!(gutter.0.get(), [-5.0, 0.0]);
    at.viewport = [684.0, 600.0];
    gutter.follow(at);
    assert_eq!(gutter.0.get(), [-2.0, 0.0], "only the room the column has spare");
}

#[test]
fn choice_cards_share_a_row_height_with_main_s_gap() {
    let rt = runtime(|_| {});
    let one = rt.presented(&row_key("List")).expect("List").0;
    let title = rt.presented(&row_key("By Project")).expect("By Project").0;
    assert_eq!(title[0] - (one[0] + one[2]), 12.0, "gap-3 between the columns");
    assert_eq!([one[2], one[3]], [title[2], title[3]], "a row of cards takes its tallest card's height");
}

#[test]
fn the_notification_schedule_row_keeps_main_s_roomier_padding() {
    let rt = runtime(|s| s.settings.go(Section::Notifications, super::Target::None));
    let schedule = rt.presented(&row_key("Notification schedule")).expect("the schedule row").0;
    let chime = rt.presented(&row_key("Notification chime")).expect("the chime row").0;
    assert_eq!(schedule[3], 62.0, "py-3 round a title, mt-1 and a description");
    assert_eq!(chime[3], 52.0);
}

#[test]
fn every_settings_title_is_drawn_through_the_shared_title() {
    for section in Section::FIXED {
        let mut state = State::fixture();
        super::scenes::open(&mut state, section);
        let rt = draw(state, false);
        assert!(rt.find("settings/title").is_some(), "{section:?} draws its title through settings_title");
    }
    for scene in [super::scenes::church as fn(&mut State), crate::settings::computers::scene_computer_use] {
        let mut state = State::fixture();
        scene(&mut state);
        assert!(draw(state, false).find("settings/title").is_some());
    }
}

#[test]
fn appearance_picks_the_composer_and_saves_it() {
    let mut rt = runtime(|s| super::scenes::open(s, Section::Appearance));
    assert!(tree(&rt).contains("Compact keeps the prompt on one row until it wraps."));
    rt.update(|s, _| s.change_appearance(|a| a.composer = "compact".into()));
    assert!(rt.state.ap.compact_composer);
    let mut saved = serde_json::Map::new();
    rt.state.settings.store.appearance.write(&mut saved);
    assert_eq!(saved["appearance"]["composer"], "compact");
}
