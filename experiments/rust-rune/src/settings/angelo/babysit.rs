//! Angelo's babysitting settings (`OrchestratorBabysitSettings.tsx`): the two "Stepping into Chats" rows that hand a
//! sidebar Chat's PR to Angelo, and the Babysitting page with its own switches. Saved at once through
//! `orchestrator:save`.

use rune::El;
use serde_json::json;

use super::model::save;
use crate::app::State;
use crate::settings::rows::{Opt, check, group, select_opts, setting};
use crate::theme::Look;
use crate::ui::overlay::Layer;

pub const SIDEBAR_TITLE: &str = "Babysit PRs from sidebar Chats";
pub const SIDEBAR_DESCRIPTION: &str = "Angelo watches new PRs in a separate Chat. Turning this off leaves existing watches and retries in place. Use Pause or Stop watching above the composer.";
pub const TAKE_OVER_HINT: &str = "Right away only reports while you work in the Chat";
pub const FOOTER: &str = "Level, interval and stop rules come from Settings \u{203a} Babysit PRs.";
pub const TASKS_HINT: &str = "Works even with Babysit PRs off";
pub const MEMORY_HINT: &str = "Passes follow what Angelo remembers about how you work";
pub const LEARN_HINT: &str =
    "Learns from your answers in the tray. Suggestions from code review comments stay off until you enable them in Memory.";
pub const READY_HINT: &str = "A notification when nothing stands between it and merging";

/// `TAKE_OVER`.
pub const TAKE_OVER: [(&str, &str); 3] = [("idle", "When the Chat is idle"), ("ask", "Ask once per PR"), ("now", "Right away")];

/// "Babysit PRs from sidebar Chats", with the note that it needs Babysit PRs on.
pub fn sidebar_check(look: Look, s: &State) -> El {
    let angelo = &s.settings.pages.angelo;
    let off = s.settings.pages.worktrees.babysit.settings.as_ref().is_some_and(|settings| settings["enabled"] == false);
    let description = if off { format!("Needs Babysit PRs on. {SIDEBAR_DESCRIPTION}") } else { SIDEBAR_DESCRIPTION.to_owned() };
    check(look, s, SIDEBAR_TITLE, Some(&description), angelo.flag("babysitSidebarChats"), |s, on| {
        save(s, json!({ "babysitSidebarChats": on }))
    })
}

/// "Take over", disabled while sidebar Chats aren't babysat.
pub fn take_over(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let selected = TAKE_OVER.iter().position(|(id, _)| *id == angelo.str("babysitTakeOver")).unwrap_or(0);
    let on = angelo.flag("babysitSidebarChats");
    let options = TAKE_OVER.iter().map(|(_, label)| Opt::new(*label)).collect();
    let control = select_opts(look, s, "settings/angelo-take-over", "Take over", options, selected, 200.0, layer, |s, i, _| {
        save(s, json!({ "babysitTakeOver": TAKE_OVER[i].0 }))
    });
    let control = if on { control } else { control.disabled(true).layer_opacity(crate::ui::button::DISABLED_OPACITY) };
    setting(look, s, "Take over", Some(TAKE_OVER_HINT), control)
}

/// The Babysitting page.
pub fn group_el(look: Look, s: &State) -> El {
    let angelo = &s.settings.pages.angelo;
    let flag = |key: &'static str| move |s: &mut State, on: bool| save(s, json!({ key: on }));
    group(
        look,
        s,
        None,
        Some(FOOTER),
        vec![
            check(look, s, "Babysit PRs from Angelo's tasks", Some(TASKS_HINT), angelo.flag("babysitTasks"), flag("babysitTasks")),
            check(look, s, "Use my memory", Some(MEMORY_HINT), angelo.flag("babysitMemory"), flag("babysitMemory")),
            check(look, s, "Learn from babysitting", Some(LEARN_HINT), angelo.flag("babysitLearn"), flag("babysitLearn")),
            check(look, s, "Tell me when a PR is ready", Some(READY_HINT), angelo.flag("babysitNotifyReady"), flag("babysitNotifyReady")),
        ],
    )
}
