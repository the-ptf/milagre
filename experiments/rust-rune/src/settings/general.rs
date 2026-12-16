//! Settings › General (`GeneralSettings.tsx`, `DoneRetentionSetting` and `SnoozeSetting` in `ChatSettings.tsx`): the
//! editor files open in, the Chat order and list, Done and Snooze times, and keeping this Mac awake.

use rune::{El, col};

use super::editors::pick;
use super::previews::Preview;
use super::rows::{Card, cards, choice_group, flag, group, page_title, select, select_w, setting, store_flag, value};
use super::snooze::{DURATIONS, duration_label};
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

pub const CHAT_ORDERS: [(&str, &str); 2] = [("created", "Newest Chat first"), ("recent", "Latest message first")];
/// `DONE_RETENTION_OPTIONS`, in hours; 0 never archives.
pub const DONE_RETENTION: [(u32, &str); 6] =
    [(1, "1 hour"), (8, "8 hours"), (24, "24 hours"), (72, "3 days"), (168, "1 week"), (0, "Never")];

pub const CHAT_LISTS: [Card<'static>; 4] = [
    Card { id: "list", label: "One list", description: "Newest first, Project on each row.", preview: Preview::OneList },
    Card {
        id: "title-first",
        label: "Title first",
        description: "One list with each Chat's state at the row's edge, Project and PR under the title.",
        preview: Preview::TitleFirst,
    },
    Card { id: "grouped", label: "By Project", description: "A group per Project that folds.", preview: Preview::Grouped },
    Card {
        id: "tree",
        label: "Tree",
        description: "Each Project with its Worktrees, each Link with its Projects.",
        preview: Preview::Tree,
    },
];

pub const KEEP_AWAKE: &str = "Keep the Mac awake";
pub const KEEP_AWAKE_HINT: &str = "While Milagre runs, so your phone and other computers can reach it. The screen can still turn off. Plugged in, it stays awake with the lid closed; on battery, closing the lid sleeps it.";

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let found = &s.settings.editors;
    let none = found.is_empty();
    let picked = pick(found, &store.editor).and_then(|e| found.iter().position(|f| f == e)).unwrap_or(0);
    let names: Vec<&str> = found.iter().map(|e| e.name.as_str()).collect();
    let ids: Vec<String> = found.iter().map(|e| e.id.clone()).collect();
    let open_in = if none {
        value(look, "No editor found").color(look.t.ink3)
    } else {
        select(look, s, "settings/editor", "Open files in", &names, picked, layer, move |s, i, _| {
            let id = ids[i].clone();
            s.settings_change(|store| store.editor = id);
        })
    };
    let order = CHAT_ORDERS.iter().position(|(id, _)| *id == store.chat_order).unwrap_or(0);
    let orders: Vec<&str> = CHAT_ORDERS.iter().map(|(_, label)| *label).collect();
    let chat_order = select(look, s, "settings/chat-order", "Chat order", &orders, order, layer, |s, i, _| {
        s.settings_change(|store| store.chat_order = CHAT_ORDERS[i].0.into());
    });
    let retention = DONE_RETENTION.iter().position(|(hours, _)| *hours == store.done_retention_hours).unwrap_or(2);
    let retentions: Vec<&str> = DONE_RETENTION.iter().map(|(_, label)| *label).collect();
    let done = select_w(look, s, "settings/done-retention", "Archive Done Chats after", &retentions, retention, 140.0, layer, |s, i, _| {
        s.settings_change(|store| store.done_retention_hours = DONE_RETENTION[i].0);
    });
    let snooze = DURATIONS.iter().position(|m| *m == store.snooze_minutes).unwrap_or(2);
    let snooze_labels: Vec<String> = DURATIONS.iter().map(|m| duration_label(*m)).collect();
    let snooze_refs: Vec<&str> = snooze_labels.iter().map(String::as_str).collect();
    let snooze_for = select_w(look, s, "settings/snooze", "Snooze for", &snooze_refs, snooze, 140.0, layer, |s, i, _| {
        s.settings_change(|store| store.snooze_minutes = DURATIONS[i]);
    });
    col()
        .w_full()
        .child(page_title(look, "General"))
        .child(group(
            look,
            s,
            Some("Editor"),
            None,
            vec![setting(
                look,
                s,
                "Open files in",
                Some(if none {
                    "Install Cursor, VS Code, Zed or another editor to open files and folders"
                } else {
                    "Used by file links in replies and tool rows, and by Open in <editor> in the chat menu"
                }),
                open_in,
            )],
        ))
        .child(group(
            look,
            s,
            Some("Sidebar"),
            None,
            vec![setting(look, s, "Chat order", Some("Newest Chat first keeps Chats in place as replies arrive"), chat_order)],
        ))
        .child(choice_group(
            look,
            s,
            "Chat list",
            cards(look, s, "settings/chat-list", "Chat list", &CHAT_LISTS, store.chat_list_pick(), |s, pick| {
                let pick = pick.to_string();
                s.settings_change(|store| store.set_chat_list(&pick));
            }),
        ))
        .child(group(look, s, Some("Done"), None, vec![setting(look, s, "Archive Done Chats after", None, done)]))
        .child(group(
            look,
            s,
            Some("Snooze"),
            None,
            vec![setting(look, s, "Snooze for", Some("How long a Chat's Snooze button puts it away"), snooze_for)],
        ))
        .child(super::snooze::group(look, s, layer))
        .child(group(look, s, Some("System"), None, vec![flag(look, s, &store_flag!(KEEP_AWAKE, KEEP_AWAKE_HINT, keep_awake))]))
}
