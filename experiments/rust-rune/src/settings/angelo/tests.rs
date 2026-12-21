use rune::{Env, Runtime};
use serde_json::json;

use super::model::save;
use super::pages::Page;
use super::{commit_delay, look::commit_name};
use crate::app::{State, WINDOW_SIZE};
use crate::settings::nav::Section;
use crate::settings::rows::row_key;
use crate::settings::testing::*;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    super::scene(&mut state);
    change(&mut state);
    draw(state, true)
}

fn on_page(page: Page) -> Runtime<State> {
    runtime(|s| s.settings.pages.angelo.page = Some(page))
}

#[test]
fn church_says_whether_angelo_is_on_and_opens_its_page() {
    let mut state = State::fixture();
    state.open_settings(Some(Section::Experimental));
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    assert!(rt.state.settings.pages.angelo.loaded, "Church reads Angelo's settings");
    assert!(tree(&rt).contains("On"));
    press(&mut rt, &row_key("Angelo"));
    assert!(rt.state.settings.angelo);
    assert!(rt.find("settings/angelo-header").is_some());
    press(&mut rt, "settings/church-back");
    assert!(!rt.state.settings.angelo);
}

#[test]
fn the_main_page_lists_every_page_with_its_status_and_each_opens() {
    let mut rt = runtime(|_| {});
    let shown = tree(&rt);
    for words in ["Turn on Angelo", "On their own", "Haiku", "4 notes"] {
        assert!(shown.contains(words), "the page shows {words}");
    }
    for page in super::pages::GROUPS.iter().flat_map(|group| group.iter()) {
        assert!(rt.find(&format!("settings/angelo-page/{}", page.key())).is_some(), "{} has a row", page.title());
    }
    press(&mut rt, "settings/angelo-page/starting-tasks");
    assert!(tree(&rt).contains("Outcome and permission mode apply to new tasks."));
    press(&mut rt, "settings/church-back");
    assert!(rt.state.settings.angelo && rt.state.settings.pages.angelo.page.is_none(), "Back goes to Angelo, not Church");
    assert!(rt.find("settings/angelo-header").is_some());
}

#[test]
fn the_pages_show_what_the_daemon_kept() {
    for (page, words) in [
        (Page::Routing, "Router model"),
        (Page::Autopilot, "Answer threads for me"),
        (Page::Sidebar, "Keep task Chats out of the sidebar"),
        (Page::Look, "Open from anywhere"),
        (Page::Voice, "Language"),
        (Page::Projects, "milagre-ade"),
        (Page::Roles, "Build"),
        (Page::Computers, "Studio"),
    ] {
        let rt = on_page(page);
        assert!(tree(&rt).contains(words), "{} shows {words}", page.title());
    }
}

#[test]
fn the_ideas_page_saves_each_setting_at_once() {
    let mut rt = on_page(Page::Ideas);
    let shown = tree(&rt);
    for words in [
        "Suggest follow-ups after my tasks",
        "Scout my Projects every morning",
        "At most",
        "Quiet hours",
        "Notify me about ideas",
        "Bring them up on calls and in Glasses mode",
        super::pages::IDEAS_FOOTER,
    ] {
        assert!(shown.contains(words), "the page shows {words}");
    }
    let angelo = |rt: &Runtime<State>| rt.state.settings.pages.angelo.clone();
    assert!(!angelo(&rt).flag("ideasFollowUps") && !angelo(&rt).flag("ideasScout"), "ideas start off");
    press(&mut rt, &row_key("Suggest follow-ups after my tasks"));
    press(&mut rt, &row_key("Scout my Projects every morning"));
    press(&mut rt, &row_key("Notify me about ideas"));
    press(&mut rt, &row_key("Bring them up on calls and in Glasses mode"));
    let saved = angelo(&rt);
    assert!(saved.flag("ideasFollowUps") && saved.flag("ideasScout") && !saved.flag("ideasNotify") && !saved.flag("ideasVoice"));
    press(&mut rt, "settings/angelo-ideas-per-day-value");
    press(&mut rt, "settings/angelo-ideas-per-day/4");
    assert_eq!(angelo(&rt).number("ideasPerDay"), 30.0);
    press(&mut rt, "settings/angelo-quiet-from-value");
    press(&mut rt, "settings/angelo-quiet-from/6");
    assert_eq!(angelo(&rt).settings["ideasQuiet"], json!({ "from": 5, "to": 8 }));
    press(&mut rt, "settings/angelo-quiet-to-value");
    press(&mut rt, "settings/angelo-quiet-to/0");
    assert_eq!(angelo(&rt).settings["ideasQuiet"], json!({ "from": 5, "to": 0 }));
    press(&mut rt, "settings/angelo-quiet-from-value");
    press(&mut rt, "settings/angelo-quiet-from/0");
    assert!(angelo(&rt).settings["ideasQuiet"].is_null());
    assert!(rt.find("settings/angelo-quiet-to-value").is_none(), "Off has no Until");
}

#[test]
fn the_stepping_page_offers_separate_work_in_chats() {
    let mut rt = on_page(Page::Stepping);
    assert!(tree(&rt).contains("Which Chats"));
    press(&mut rt, &row_key("Suggest separate work in Chats"));
    assert!(rt.state.settings.pages.angelo.flag("suggestSeparateWorkInChats"));
    press(&mut rt, "settings/angelo-suggestion-scope-value");
    press(&mut rt, "settings/angelo-suggestion-scope/1");
    assert_eq!(rt.state.settings.pages.angelo.str("suggestionScope"), "all");
}

#[test]
fn turning_angelo_off_keeps_the_options_but_stops_their_saves() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "settings/angelo-enabled");
    assert!(!rt.state.settings.pages.angelo.enabled());
    assert!(tree(&rt).contains(super::OFF_NOTE));
    save(&mut rt.state, json!({ "notify": false }));
    assert!(rt.state.settings.pages.angelo.flag("notify"), "an option saves nothing while Angelo is off");
    press(&mut rt, "settings/angelo-enabled");
    save(&mut rt.state, json!({ "notify": false }));
    assert!(!rt.state.settings.pages.angelo.flag("notify"));
    super::load(&mut rt.state);
    assert!(!rt.state.settings.pages.angelo.flag("notify"), "the daemon kept it");
}

#[test]
fn checks_and_selects_save_at_once() {
    let mut rt = on_page(Page::Sidebar);
    assert!(rt.state.settings.pages.angelo.flag("boardHidden"), "the board starts hidden, as in main");
    press(&mut rt, &row_key("Show the board"));
    assert!(!rt.state.settings.pages.angelo.flag("boardHidden"), "Show the board is the inverse of boardHidden");
    rt.update(|s, _| s.settings.pages.angelo.page = Some(Page::Autopilot));
    rt.frame(2.0);
    press(&mut rt, "settings/angelo-autopilot-value");
    press(&mut rt, "settings/angelo-autopilot/2");
    assert_eq!(rt.state.settings.pages.angelo.str("autopilot"), "off");
    assert!(rt.find("settings/angelo-veto-value").is_none(), "Time to veto hides when autopilot is off");
    assert!(rt.find("settings/angelo-veto-warning").is_none());
}

#[test]
fn the_start_delay_clamps_and_the_name_folds_its_spaces() {
    let mut rt = runtime(|_| {});
    rt.state.settings.pages.angelo.delay = rune::TextEdit::new("9000");
    commit_delay(&mut rt.state);
    assert_eq!(rt.state.settings.pages.angelo.number("startDelaySeconds"), 600.0);
    rt.state.settings.pages.angelo.delay = rune::TextEdit::new("");
    commit_delay(&mut rt.state);
    assert_eq!(rt.state.settings.pages.angelo.delay.text, "600", "empty puts the saved value back");
    rt.state.settings.pages.angelo.name = rune::TextEdit::new("  Big   Pebble ");
    commit_name(&mut rt.state);
    assert_eq!(rt.state.settings.pages.angelo.str("name"), "Big Pebble");
    rt.state.settings.pages.angelo.name = rune::TextEdit::new("   ");
    commit_name(&mut rt.state);
    assert_eq!(rt.state.settings.pages.angelo.name.text, "Big Pebble");
}

#[test]
fn a_project_routes_and_keeps_its_hints() {
    let mut rt = on_page(Page::Projects);
    press(&mut rt, "settings/angelo-project//work/notes-app/route");
    let excluded = |rt: &Runtime<State>| {
        rt.state.settings.pages.angelo.projects.iter().flatten().find(|p| p.path == "/work/notes-app").map(|p| p.included)
    };
    assert_eq!(excluded(&rt), Some(false));
    press(&mut rt, "settings/angelo-project//work/notes-app");
    assert!(rt.find("settings/angelo-hints-dialog").is_some());
    rt.update(|s, _| s.settings.pages.angelo.hint.as_mut().expect("the dialog is open").1 = rune::TextEdit::new("Notes on the phone"));
    rt.frame(2.0);
    press(&mut rt, "settings/angelo-hints/save");
    let project = rt.state.settings.pages.angelo.projects.iter().flatten().find(|p| p.path == "/work/notes-app").cloned().expect("listed");
    assert_eq!((project.included, project.hints.as_deref()), (false, Some("Notes on the phone")));
    assert!(rt.find("settings/angelo-hints-dialog").is_none());
}

#[test]
fn the_project_search_filters_by_name() {
    let mut rt = on_page(Page::Projects);
    rt.update(|s, _| s.settings.pages.angelo.query = rune::TextEdit::new("zzz"));
    rt.frame(2.0);
    assert!(tree(&rt).contains("No Projects match"));
    rt.update(|s, _| s.settings.pages.angelo.query = rune::TextEdit::new("land"));
    rt.frame(3.0);
    let shown = tree(&rt);
    assert!(shown.contains("Route to landing") && !shown.contains("Route to milagre-ade"), "only the matching Project shows");
}

#[test]
fn a_role_turns_off_and_picks_a_model_with_main_s_effort_rule() {
    let mut rt = on_page(Page::Roles);
    let role = |rt: &Runtime<State>, id: &str| {
        rt.state.settings.pages.angelo.roles().into_iter().find(|role| role["id"] == id).expect("the role is listed")
    };
    press(&mut rt, "settings/angelo-role/build/off");
    assert!(role(&rt, "build")["model"].is_null(), "a role with no model is off");
    press(&mut rt, "settings/angelo-role/build/model");
    let models = super::roles::models(&rt.state);
    let pick = models[0];
    press(&mut rt, &format!("settings/angelo-role/build/model/{}", pick.id));
    let built = role(&rt, "build");
    assert_eq!(built["model"], pick.id);
    assert_eq!(built["effort"].as_str(), super::roles::effort_after_pick(&pick, None));
}

#[test]
fn the_page_and_read_again_wait_off_the_ui_thread() {
    let fixture = crate::data::FixtureSource::new();
    fixture.settings_host().hold("orchestrator:read");
    fixture.settings_host().hold("orchestrator:projects");
    let mut state = State::on_fixture(fixture.clone());
    super::scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    assert!(!rt.state.settings.pages.angelo.loaded, "the page waits for Angelo's settings");
    assert!(rt.find("settings/angelo-header").is_none());
    fixture.settings_host().release("orchestrator:read");
    rt.frame(1.0);
    assert!(rt.find("settings/angelo-header").is_some());
    press(&mut rt, "settings/angelo-page/projects");
    assert!(tree(&rt).contains("Loading Projects…"));
    fixture.settings_host().release("orchestrator:projects");
    rt.frame(1.0);
    assert!(!tree(&rt).contains("Loading Projects…"));
    press(&mut rt, "settings/church-back");
    press(&mut rt, "settings/angelo-page/memory");
    fixture.settings_host().hold("orchestrator:memory:import");
    press(&mut rt, "settings/angelo-memory-read");
    assert!(!rt.accessibility_action("settings/angelo-memory-read", rune::accesskit::Action::Click, None), "one read at a time");
    fixture.settings_host().release("orchestrator:memory:import");
    rt.frame(1.0);
    press(&mut rt, "settings/angelo-memory-read");
    assert_eq!(fixture.settings_host().calls_of("orchestrator:memory:import").len(), 2);
}

#[test]
fn the_memory_page_ticks_deletes_and_forgets_notes() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "settings/angelo-page/memory");
    assert!(rt.find("settings/angelo-memory-page").is_some());
    let notes = |rt: &Runtime<State>| rt.state.settings.pages.angelo.memory.notes.len();
    let before = notes(&rt);
    assert!(before > 1);
    press(&mut rt, "settings/angelo-note/n1");
    assert!(!rt.state.settings.pages.angelo.memory.notes.iter().find(|note| note.id == "n1").expect("kept").enabled);
    press(&mut rt, "settings/angelo-note/n2/delete");
    assert_eq!(notes(&rt), before - 1);
    press(&mut rt, "settings/angelo-forget");
    press(&mut rt, "settings/angelo-forget/confirm");
    assert_eq!(notes(&rt), 0);
    assert!(tree(&rt).contains("Nothing read yet."));
    press(&mut rt, "settings/church-back");
    assert!(rt.state.settings.angelo && rt.state.settings.pages.angelo.page.is_none(), "Back goes to Angelo, not Church");
}

#[test]
fn stepping_hands_sidebar_chats_to_angelo_and_take_over_follows_it() {
    let mut rt = on_page(Page::Stepping);
    rt.state.babysit_read();
    rt.frame(0.0);
    let shown = tree(&rt);
    assert!(shown.contains(super::babysit::SIDEBAR_TITLE) && shown.contains("Take over"), "{shown}");
    assert!(rt.find("settings/angelo-take-over-value").is_some());
    press(&mut rt, &row_key(super::babysit::SIDEBAR_TITLE));
    assert!(rt.state.settings.pages.angelo.flag("babysitSidebarChats"));
    press(&mut rt, "settings/angelo-take-over-value");
    press(&mut rt, "settings/angelo-take-over/2");
    assert_eq!(rt.state.settings.pages.angelo.str("babysitTakeOver"), "now");
    assert!(tree(&rt).contains("Take over: Right away"));
}

#[test]
fn the_babysitting_page_saves_its_four_switches_and_the_row_says_on_or_off() {
    let mut rt = on_page(Page::Babysitting);
    let shown = tree(&rt);
    for words in ["Babysit PRs from Angelo's tasks", "Use my memory", "Learn from babysitting", "Tell me when a PR is ready"] {
        assert!(shown.contains(words), "{words}");
    }
    assert!(shown.contains("Level, interval and stop rules come from Settings \u{203a} Babysit PRs."));
    press(&mut rt, &row_key("Learn from babysitting"));
    assert!(rt.state.settings.pages.angelo.flag("babysitLearn"));
    press(&mut rt, &row_key("Babysit PRs from Angelo's tasks"));
    assert!(!rt.state.settings.pages.angelo.flag("babysitTasks"));
    assert_eq!(Page::Babysitting.status(&rt.state).as_deref(), Some("Off"));
}

#[test]
fn the_babysit_copy_is_mains() {
    let Ok(tsx) = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/desktop/app/src/components/settings/OrchestratorBabysitSettings.tsx"),
    ) else {
        return;
    };
    let Some(shared) = crate::logic::copy::source::shared("angelo-babysit.mjs") else { return };
    assert!(shared.contains(super::babysit::SIDEBAR_DESCRIPTION));
    for words in [
        super::babysit::TAKE_OVER_HINT,
        super::babysit::TASKS_HINT,
        super::babysit::MEMORY_HINT,
        super::babysit::LEARN_HINT,
        super::babysit::READY_HINT,
        "When the Chat is idle",
        "Ask once per PR",
        "Right away",
        "Level, interval and stop rules come from Settings \u{203a} Babysit PRs.",
    ] {
        assert!(tsx.contains(words), "{words}");
    }
}
