use rune::TextEdit;

use super::agents::{agents, agents_label, agents_spoken};
use super::{Panel, StartMode, toggle_undo};
use crate::data::ChatAction;
use crate::workspace::chat::transcript::SubchatTone;
use crate::workspace::chat::transcript::tests::{press, runtime_with};

#[test]
fn the_row_shows_every_pill_that_applies() {
    let (rt, _) = runtime_with(|_| {});
    for key in [PR_PILL, "pills/review", "pills/tasks", "pills/agents"] {
        assert!(rt.presented(key).is_some(), "{key} is not drawn");
    }
    assert!(rt.presented("pills/undo").is_none(), "Undo opens from the composer, not the row");
    assert!(rt.presented("pills/merge").is_none(), "one PR action at a time");
    let pr = rt.presented(PR_PILL).expect("the PR action").0;
    let row = rt.presented("pills").expect("the row").0;
    assert!(pr[1] >= row[1] && pr[1] + pr[3] <= row[1] + row[3] + 0.5, "the composer's PR pill leads the row");
    let tasks = rt.presented("pills/tasks").expect("Tasks").0;
    let agents_pill = rt.presented("pills/agents").expect("Agents").0;
    assert!(pr[0] < tasks[0] && tasks[0] < agents_pill[0], "the PR pills lead, then Tasks, then Agents");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Tasks, 4 of 6 done"), "Tasks speaks its count");
    assert!(tree.contains(&agents_spoken(&agents(&rt.state))));
    assert!(rt.presented("pills/bottom").is_none(), "at the bottom, no Go to bottom");
    assert_eq!(agents_label(&agents(&rt.state)), "2 working · 1 done");
    assert_eq!(rt.state.chat_column.pills.review, Some(3));
    let pills = rt.presented("pills").expect("the row").0;
    let composer = rt.presented("composer").expect("the composer").0;
    assert!(pills[1] + pills[3] <= composer[1] + 0.5, "the row sits over the composer");
    assert!((pr[0] - composer[0]).abs() < 0.5, "the row starts on the composer card's edge");
    assert!((agents_pill[0] + agents_pill[2] - composer[0] - composer[2]).abs() < 0.5, "and ends on it");
}

#[test]
fn beside_the_browser_panel_the_agents_label_gives_way_inside_the_composer() {
    let (rt, _) = runtime_with(|s| s.toggle_dock(crate::workspace::dock::PanelKind::Browser));
    let composer = rt.presented("composer").expect("the composer").0;
    let agents_pill = rt.presented("pills/agents").expect("Agents").0;
    assert!(agents_pill[0] + agents_pill[2] <= composer[0] + composer[2] + 0.5, "{agents_pill:?} runs past {composer:?}");
    let review = rt.presented("pills/review").expect("review comments").0;
    assert!(review[0] >= composer[0] - 0.5, "the row keeps its left edge");
}

#[test]
fn resolve_conflicts_asks_the_agent_with_the_skill_once() {
    let (mut rt, source) = runtime_with(|s| {
        std::rc::Rc::make_mut(&mut s.model).chat.thread.run = None;
        s.composer.running = false;
    });
    press(&mut rt, PR_PILL);
    assert!(rt.presented(PR_PILL).is_none(), "the action hides once the agent is asked");
    let sent: Vec<_> = source.recorder().actions().into_iter().filter_map(|action| pr_sent(&action)).collect();
    let [(pr, prompt)] = &sent[..] else { panic!("one PR action: {sent:?}") };
    assert_eq!(*pr, 1019);
    assert!(prompt.starts_with("Resolve the conflicts on pull request #1019 (https://"), "{prompt}");
    assert!(prompt.ends_with("/milagre-resolve-conflicts"), "{prompt}");
}

const PR_PILL: &str = "composer/pr-pill";

fn pr_sent(action: &crate::data::Action) -> Option<(u64, String)> {
    match action {
        crate::data::Action::PrAction { pr, .. } => Some((pr.pr, pr.prompt.to_string())),
        _ => None,
    }
}

#[test]
fn review_comments_open_the_pr_panel() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(!rt.state.dock.is_open(crate::workspace::dock::PanelKind::Changes));
    press(&mut rt, "pills/review");
    assert!(rt.state.dock.is_open(crate::workspace::dock::PanelKind::Changes), "the PR shows in the Changes panel");
}

#[test]
fn tasks_open_the_plan_and_close_again() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "pills/tasks");
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Tasks));
    for task in ["t1", "t3", "t4", "t4c"] {
        assert!(rt.presented(&format!("pills/tasks/{task}")).is_some(), "{task} is not listed");
    }
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Running the onboarding check"), "the task in progress reads in its active form");
    press(&mut rt, "pills/tasks");
    assert_eq!(rt.state.chat_column.pills.open, None);
}

#[test]
fn stopping_a_subagent_that_needs_the_turn_asks_first() {
    let (mut rt, source) = runtime_with(|_| {});
    press(&mut rt, "pills/agents");
    assert!(rt.presented("pills/agents/panel").is_some());
    assert!(rt.presented("pills/agents/agent-ci/archive").is_some(), "a finished subagent archives");
    press(&mut rt, "pills/agents/agent-logs/stop");
    assert_eq!(rt.state.chat_column.pills.confirm_stop.as_deref(), Some("Search the onboarding logs"));
    assert!(rt.presented("pills/confirm").is_some());
    press(&mut rt, "pills/confirm/stop");
    let sent = source.actions();
    assert!(matches!(&sent[0], ChatAction::StopSubagent { id, session: false, .. } if id.as_ref() == "agent-logs"));
    assert!(matches!(&sent[1], ChatAction::Interrupt { chat } if *chat == rt.state.model.chat.key));
    assert!(rt.state.chat_column.pills.confirm_stop.is_none());
}

#[test]
fn stop_all_stops_every_live_agent() {
    let (mut rt, source) = runtime_with(|_| {});
    press(&mut rt, "pills/agents");
    let live = agents(&rt.state).iter().filter(|entry| entry.live()).count();
    assert!(format!("{:?}", rt.accessibility_tree()).contains(&format!("Stop all {live}")));
    press(&mut rt, "pills/agents/stop-all");
    let sent = source.actions();
    assert!(sent.iter().any(|a| matches!(a, ChatAction::StopAdvisor { id, .. } if id.as_ref() == "advisor-review")));
    assert!(sent.iter().any(|a| matches!(a, ChatAction::StopSubagent { id, .. } if id.as_ref() == "agent-logs")));
    assert!(!sent.iter().any(|a| matches!(a, ChatAction::StopSubagent { id, .. } if id.as_ref() == "agent-ci")), "done ones stay");
}

#[test]
fn the_plus_starts_a_subchat_or_asks_an_advisor() {
    for (item, mode) in [("pills/agents/new-subchat", StartMode::Subchat), ("pills/agents/ask-advisor", StartMode::Advisor)] {
        let (mut rt, source) = runtime_with(|_| {});
        press(&mut rt, "pills/agents");
        press(&mut rt, "pills/agents/add");
        assert!(format!("{:?}", rt.accessibility_tree()).contains("Its own Chat in this Worktree"));
        assert!(rt.presented("pills/agents/menu").is_some());
        press(&mut rt, item);
        assert_eq!(rt.state.chat_column.pills.start, Some(mode));
        rt.update(|s, _| s.chat_column.pills.draft = TextEdit::new("Check the fish setup"));
        rt.frame(0.016);
        press(&mut rt, "pills/agents/submit");
        let sent = source.actions();
        match (mode, &sent[..]) {
            (StartMode::Subchat, [ChatAction::CreateSubchat { body, .. }])
            | (StartMode::Advisor, [ChatAction::CreateAdvisor { prompt: body, .. }]) => {
                assert_eq!(body.as_ref(), "Check the fish setup");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(rt.state.chat_column.pills.start, None);
    }
}

#[test]
fn undo_restores_a_turns_files() {
    let (mut rt, source) = runtime_with(|_| {});
    rt.update(|s, _| toggle_undo(s));
    rt.frame(0.016);
    assert!(rt.presented("pills/undo/cp-2").is_some());
    press(&mut rt, "pills/undo/cp-3/restore");
    assert!(matches!(&source.actions()[..], [ChatAction::RestoreCheckpoint { checkpoint, .. }] if checkpoint.as_ref() == "cp-3"));
    assert_eq!(rt.state.chat_column.pills.open, None);
}

#[test]
fn a_parents_agents_pill_lists_its_subchats_and_stops_one() {
    let (mut rt, source) = runtime_with(|_| {});
    let parent = rt.state.model.rows.iter().find(|row| row.title == "Migrate desktop to Rust PoC").expect("the parent").key.clone();
    rt.update(|s, _| s.open_chat(&parent));
    rt.frame(0.016);
    rt.frame(1.0);
    let entries = agents(&rt.state);
    assert!(entries.iter().any(|e| e.title == "Align the data layer with the app" && e.tone == SubchatTone::NeedsYou), "{entries:?}");
    assert!(entries.iter().any(|e| e.title == "Port the sidebar to GPUI" && e.tone == SubchatTone::Working));
    assert_eq!(agents_label(&entries), "1 needs you · 1 working");
    press(&mut rt, "pills/agents");
    let port = entries.iter().find(|e| e.title == "Port the sidebar to GPUI").expect("a Subchat").id.clone();
    press(&mut rt, &format!("pills/agents/{port}/stop"));
    assert!(matches!(&source.actions()[..], [ChatAction::Interrupt { chat }] if *chat == port));
}

#[test]
fn far_from_the_bottom_offers_go_to_bottom() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|s, _| s.chat_column.far = true);
    rt.frame(0.016);
    assert!(rt.presented("pills/bottom").is_some());
}

#[test]
fn a_running_turn_holds_the_pr_action() {
    let (mut rt, source) = runtime_with(|s| s.composer.running = true);
    press(&mut rt, PR_PILL);
    assert!(source.recorder().actions().iter().all(|action| pr_sent(action).is_none()), "disabled while the agent works");
}

#[test]
fn the_tasks_panel_folds_a_parent_and_collapses() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "pills/tasks");
    assert!(rt.presented("pills/tasks/t4c").is_some());
    rt.update(|s, _| {
        s.chat_column.pills.folded.insert("t4".into());
    });
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.presented("pills/tasks/t4c").is_none(), "a folded parent hides its subtasks");
    press(&mut rt, "pills/tasks/collapse");
    assert_eq!(rt.state.chat_column.pills.open, None);
}

#[test]
fn escape_its_pill_or_a_press_outside_closes_the_panel_and_only_one_shows() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.on_key = crate::app::spec().on_key;
    press(&mut rt, "pills/agents");
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Agents));
    rt.key(rune::KeyEvent { key: rune::Key::Escape, mods: rune::Mods::default() });
    rt.frame(2.0);
    assert_eq!(rt.state.chat_column.pills.open, None, "Escape closes it");
    press(&mut rt, "pills/agents");
    press(&mut rt, "pills/agents");
    assert_eq!(rt.state.chat_column.pills.open, None, "its own pill closes it");
    press(&mut rt, "pills/agents");
    press(&mut rt, "corner/details");
    assert!(rt.state.layout.details_open);
    assert_eq!(rt.state.chat_column.pills.open, None, "Details takes its place");
    assert!(rt.presented("pills/panel").is_none());
    press(&mut rt, "pills/tasks");
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Tasks));
    press(&mut rt, "pills/agents");
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Agents), "another pill opens its own panel");
}
