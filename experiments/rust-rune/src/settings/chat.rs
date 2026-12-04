//! Settings › Chat (`ChatSettings.tsx`): what a message sent during a turn does, device notes, and how reasoning and
//! tool calls show.

use rune::{El, col};

use super::rows::{Card, cards, check, choice_group, group, page_title, select, setting};
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// `FOLLOW_UP_OPTIONS`: id, label, description.
pub const FOLLOW_UPS: [(&str, &str, &str); 2] = [
    ("now", "Send now", "Steers the running turn. Agents that can't steer get it when the turn ends."),
    ("queue", "Queue", "Waits for the turn to end. Send now on a queued message sends it right away."),
];

pub const DEVICE_NOTES: &str = "Device notes";
pub const DEVICE_NOTES_HINT: &str =
    "Tells the agent when you write from your phone, iPad or another computer. Adds about 100 tokens to each of those messages.";

pub const REASONING: [Card<'static>; 2] = [
    Card { id: "folded", label: "Folded", description: "Thinking stays in its row until you open it." },
    Card { id: "expanded", label: "Expanded", description: "Thinking shows open above each answer." },
];

pub const TOOL_CALLS: [Card<'static>; 2] = [
    Card { id: "compact", label: "Compact", description: "One line per reply." },
    Card { id: "full", label: "Full detail", description: "Each call on its own row." },
];

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let current = FOLLOW_UPS.iter().position(|(id, _, _)| *id == store.follow_ups).unwrap_or(0);
    let labels: Vec<&str> = FOLLOW_UPS.iter().map(|(_, label, _)| *label).collect();
    let follow_ups = select(look, s, "settings/follow-ups", "Messages during a turn", &labels, current, layer, |s, i, _| {
        s.settings_change(|store| store.follow_ups = FOLLOW_UPS[i].0.into());
    });
    col()
        .w_full()
        .child(page_title(look, "Chat"))
        .child(group(
            look,
            s,
            Some("Messages during a turn"),
            None,
            vec![setting(look, s, "While the agent works", Some(FOLLOW_UPS[current].2), follow_ups)],
        ))
        .child(group(
            look,
            s,
            None,
            None,
            vec![check(look, s, DEVICE_NOTES, Some(DEVICE_NOTES_HINT), store.device_notes, |s, on| {
                s.settings_change(|store| store.device_notes = on);
            })],
        ))
        .child(choice_group(
            look,
            s,
            "Reasoning",
            cards(
                look,
                s,
                "settings/reasoning",
                "Reasoning",
                &REASONING,
                if store.expand_reasoning { "expanded" } else { "folded" },
                |s, pick| {
                    let expanded = pick == "expanded";
                    s.settings_change(|store| store.expand_reasoning = expanded);
                },
            ),
        ))
        .child(choice_group(
            look,
            s,
            "Tool calls",
            cards(look, s, "settings/tool-calls", "Tool calls", &TOOL_CALLS, &store.tool_call_display, |s, pick| {
                let pick = pick.to_string();
                s.settings_change(|store| store.tool_call_display = pick);
            }),
        ))
}
