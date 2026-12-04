use rune::{Env, Key, KeyEvent, Runtime};
use serde_json::json;

use super::*;
use crate::app::WINDOW_SIZE;
use crate::data::FixtureSource;
use crate::data::fixture::NOW;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.onboarding.active = false;
    state.settings.clock = Some(NOW);
    state.open_settings(Some(Section::Skills));
    state.settings.query.focused = false;
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_page_lists_the_projects_skills_by_scope() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    let calls = fixture.settings_host().calls_of("skills:list");
    assert_eq!(calls.len(), 1);
    let project = rt.state.settings.pages.skills.project.clone().expect("the window's Project");
    assert_eq!(calls[0].args, json!([project.1]));
    let tree = tree(&rt);
    for words in ["Project · 3", "User · 3", "Built-in · 1", "/verify-milagre", "Overrides 1 other", "Warnings · 1", "Milagre"] {
        assert!(tree.contains(words), "{words} is on the page");
    }
    assert!(rt.find("settings/skills/group/workspace").is_some());
}

#[test]
fn search_scope_and_source_narrow_the_list() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/skills/scope-value");
    press(&mut rt, "settings/skills/scope/2");
    assert!(rt.find("settings/skills/group/workspace").is_none(), "User only");
    assert!(rt.find("settings/skills/group/user").is_some());
    press(&mut rt, "settings/skills/source-value");
    press(&mut rt, "settings/skills/source/3");
    assert!(tree(&rt).contains("User · 1"), "User skills from Agents");
    rt.state.settings.pages.skills.scope = 0;
    rt.state.settings.pages.skills.provider = 0;
    let (x, y) = rt.find("settings/skills/search").expect("the search field");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    rt.key(KeyEvent::from(Key::Text("nothing like it".into())));
    rt.frame(1.0);
    assert!(rt.find("settings/skills/empty").is_some(), "no match shows the empty state");
    assert!(tree(&rt).contains(EMPTY));
}

#[test]
fn a_skill_opens_with_its_file_and_comes_back() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/skills/skill/1");
    let reads = fixture.settings_host().calls_of("skills:read");
    assert_eq!(reads.len(), 1);
    assert!(reads[0].args[1].as_str().unwrap().ends_with("/release/SKILL.md"));
    let tree_now = tree(&rt);
    assert!(tree_now.contains("/release") && tree_now.contains("Overrides 1 other") && tree_now.contains("Steps"), "{tree_now}");
    assert!(!tree_now.contains("name: release"), "the frontmatter stays out");
    press(&mut rt, "settings/skills/copy");
    assert!(tree(&rt).contains("Copied"));
    rt.frame(COPIED_FOR + 0.1);
    assert!(!tree(&rt).contains("Copied"), "Copy reads Copy again after a moment");
    press(&mut rt, "settings/skills/back");
    assert!(rt.find("settings/skills/list").is_some());
}

#[test]
fn reload_waits_for_the_list_and_a_skill_waits_for_its_file() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("skills:list");
    let mut rt = runtime(&fixture);
    let shown = tree(&rt);
    assert!(shown.contains("Reloading…") && !shown.contains(EMPTY), "{shown}");
    assert!(!rt.accessibility_action("settings/skills/reload", rune::accesskit::Action::Click, None), "Reload waits");
    fixture.settings_host().release("skills:list");
    rt.frame(1.0);
    assert!(tree(&rt).contains("Project · 3") && tree(&rt).contains("Reload"));
    fixture.settings_host().hold("skills:read");
    press(&mut rt, "settings/skills/skill/1");
    assert!(tree(&rt).contains("Reading SKILL.md…"));
    fixture.settings_host().release("skills:read");
    rt.frame(1.0);
    assert!(tree(&rt).contains("Steps") && !tree(&rt).contains("Reading SKILL.md…"));
}

#[test]
fn without_a_project_the_page_says_so() {
    let fixture = FixtureSource::without_project();
    let rt = runtime(&fixture);
    assert!(tree(&rt).contains(NO_PROJECT));
    assert!(fixture.settings_host().calls_of("skills:list").is_empty());
}

#[test]
fn catalog_helpers_read_like_mains() {
    assert_eq!(skill_body("---\nname: a\n---\n\n# A\n"), "# A");
    assert_eq!(skill_body("# No frontmatter"), "# No frontmatter");
    assert_eq!(shorten_home("/Users/you/.claude/skills/a"), "~/.claude/skills/a");
    assert_eq!(shorten_home("in /home/me/x and /opt/y"), "in ~/x and /opt/y");
    assert_eq!(provider_label("milagre"), "Milagre");
    assert_eq!(provider_label("pi"), "pi");
    assert_eq!(others(2), "Overrides 2 others");
}
