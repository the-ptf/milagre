//! Settings › General (`GeneralSettings.tsx`, `DoneRetentionSetting` and `SnoozeSetting` in `ChatSettings.tsx`): the
//! editor files open in, the Chat order and list, Done and Snooze times, and keeping this Mac awake.

use rune::{El, col};

use super::rows::{Card, cards, check, choice_group, group, page_title, select, setting};
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The editors "Open files in" offers. This window does not look for installed editors yet.
pub const EDITORS: [(&str, &str); 4] = [("cursor", "Cursor"), ("vscode", "VS Code"), ("zed", "Zed"), ("system", "System default")];
pub const CHAT_ORDERS: [(&str, &str); 2] = [("created", "Newest Chat first"), ("recent", "Latest message first")];
/// `DONE_RETENTION_OPTIONS`, in hours; 0 never archives.
pub const DONE_RETENTION: [(u32, &str); 6] =
    [(1, "1 hour"), (8, "8 hours"), (24, "24 hours"), (72, "3 days"), (168, "1 week"), (0, "Never")];
/// `SNOOZE_DURATION_OPTIONS`, in minutes.
pub const SNOOZE_MINUTES: [u32; 10] = [15, 30, 60, 120, 180, 240, 480, 1440, 2880, 10080];

pub const CHAT_LISTS: [Card<'static>; 4] = [
    Card { id: "list", label: "One list", description: "Newest first, Project on each row." },
    Card {
        id: "title-first",
        label: "Title first",
        description: "One list with each Chat's state at the row's edge, Project and PR under the title.",
    },
    Card { id: "grouped", label: "By Project", description: "A group per Project that folds." },
    Card { id: "tree", label: "Tree", description: "Each Project with its Worktrees, each Link with its Projects." },
];

pub const KEEP_AWAKE: &str = "Keep the Mac awake";
pub const KEEP_AWAKE_HINT: &str = "While Milagre runs, so your phone and other computers can reach it. The screen can still turn off. Plugged in, it stays awake with the lid closed; on battery, closing the lid sleeps it.";

/// `snoozeDurationLabel`.
pub fn snooze_label(minutes: u32) -> String {
    match minutes {
        m if m < 60 => format!("{m} minutes"),
        10080 => "1 week".into(),
        1440 => "1 day".into(),
        m if m % 1440 == 0 => format!("{} days", m / 1440),
        60 => "1 hour".into(),
        m => format!("{} hours", m / 60),
    }
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let editor = EDITORS.iter().position(|(id, _)| *id == store.editor).unwrap_or(EDITORS.len() - 1);
    let editors: Vec<&str> = EDITORS.iter().map(|(_, label)| *label).collect();
    let open_in = select(look, s, "settings/editor", "Open files in", &editors, editor, layer, |s, i, _| {
        s.settings_change(|store| store.editor = EDITORS[i].0.into());
    });
    let order = CHAT_ORDERS.iter().position(|(id, _)| *id == store.chat_order).unwrap_or(0);
    let orders: Vec<&str> = CHAT_ORDERS.iter().map(|(_, label)| *label).collect();
    let chat_order = select(look, s, "settings/chat-order", "Chat order", &orders, order, layer, |s, i, _| {
        s.settings_change(|store| store.chat_order = CHAT_ORDERS[i].0.into());
    });
    let retention = DONE_RETENTION.iter().position(|(hours, _)| *hours == store.done_retention_hours).unwrap_or(2);
    let retentions: Vec<&str> = DONE_RETENTION.iter().map(|(_, label)| *label).collect();
    let done = select(look, s, "settings/done-retention", "Archive Done Chats after", &retentions, retention, layer, |s, i, _| {
        s.settings_change(|store| store.done_retention_hours = DONE_RETENTION[i].0);
    });
    let snooze = SNOOZE_MINUTES.iter().position(|m| *m == store.snooze_minutes).unwrap_or(2);
    let snooze_labels: Vec<String> = SNOOZE_MINUTES.iter().map(|m| snooze_label(*m)).collect();
    let snooze_refs: Vec<&str> = snooze_labels.iter().map(String::as_str).collect();
    let snooze_for = select(look, s, "settings/snooze", "Snooze for", &snooze_refs, snooze, layer, |s, i, _| {
        s.settings_change(|store| store.snooze_minutes = SNOOZE_MINUTES[i]);
    });
    col()
        .w_full()
        .child(page_title(look, "General"))
        .child(group(look, s, Some("Editor"), None, vec![setting(
            look,
            s,
            "Open files in",
            Some("Used by file links in replies and tool rows, and by Open in <editor> in the chat menu"),
            open_in,
        )]))
        .child(group(look, s, Some("Sidebar"), None, vec![setting(
            look,
            s,
            "Chat order",
            Some("Newest Chat first keeps Chats in place as replies arrive"),
            chat_order,
        )]))
        .child(choice_group(
            look,
            s,
            "Chat list",
            cards(look, s, "settings/chat-list", "Chat list", &CHAT_LISTS, store.chat_list_pick(), |s, pick| {
                let pick = pick.to_string();
                s.settings_change(|store| store.set_chat_list(&pick));
            }),
        ))
        .child(group(
            look,
            s,
            Some("Done"),
            Some("Marking a Chat Done moves it to the Done list at the bottom of the sidebar. After this time, Milagre archives it and removes its worktree if nothing in it is unsaved."),
            vec![setting(look, s, "Archive Done Chats after", None, done)],
        ))
        .child(group(look, s, Some("Snooze"), None, vec![setting(
            look,
            s,
            "Snooze for",
            Some("How long a Chat's Snooze button puts it away"),
            snooze_for,
        )]))
        .child(group(look, s, Some("System"), None, vec![check(look, s, KEEP_AWAKE, Some(KEEP_AWAKE_HINT), store.keep_awake, |s, on| {
            s.settings_change(|store| store.keep_awake = on);
        })]))
}
