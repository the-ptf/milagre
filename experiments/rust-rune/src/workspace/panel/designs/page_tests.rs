use std::sync::Arc;

use rune::{Env, Runtime};

use super::canvas::CANVAS_KEY;
use super::page::Section;
use super::*;
use crate::app::{WINDOW_SIZE, spec};
use crate::data::FixtureSource;
use crate::workspace;

fn step(rt: &mut Runtime<State>, clock: &mut f64) {
    *clock += 0.5;
    let now = *clock;
    rt.update(|s, tx| {
        poll(s, now, tx);
    });
    rt.frame(now);
    rt.frame(now + 0.1);
}

struct Run {
    rt: Runtime<State>,
    _source: FixtureSource,
    clock: f64,
}

impl Run {
    fn new(change: impl FnOnce(&mut State)) -> Self {
        let source = FixtureSource::new();
        let mut state = State::fixture();
        state.source = Arc::new(source.clone());
        scenes::open(&mut state);
        change(&mut state);
        let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
        rt.poll = spec().poll;
        let mut run = Self { rt, _source: source, clock: 0.0 };
        run.step();
        run
    }

    fn step(&mut self) {
        step(&mut self.rt, &mut self.clock);
    }

    fn rect(&self, key: &str) -> [f32; 4] {
        self.rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
    }

    fn drawn(&self, key: &str) -> bool {
        self.rt.presented(key).is_some()
    }

    fn click(&mut self, key: &str) {
        let (x, y) = self.rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
        self.rt.pointer_move(x, y);
        self.rt.pointer_down(x, y);
        self.rt.pointer_up(x, y);
        self.step();
    }

    fn read<T>(&self, f: impl FnOnce(&State) -> T) -> T {
        f(&self.rt.state)
    }

    fn act(&mut self, f: impl FnOnce(&mut State)) {
        self.rt.update(|s, _| f(s));
        self.step();
    }
}

#[test]
fn the_palette_opens_the_page_in_place_of_the_chat_and_closes_it_again() {
    let mut run = Run::new(|_| {});
    assert!(!run.drawn("designs/home"));
    run.rt.update(|s, _| s.designs_page_toggle());
    run.step();
    assert!(run.drawn("designs/home"));
    assert!(run.drawn("designs/home/system-empty"), "the fixture has no design system yet");
    assert!(!run.drawn(CANVAS_KEY), "the Artifacts dock closes while the page is open");
    run.rt.update(|s, _| s.designs_page_toggle());
    run.step();
    assert!(!run.drawn("designs/home"));
}

#[test]
fn the_board_fits_before_its_first_layout_is_measured() {
    let mut state = State::fixture();
    scenes::page_library(&mut state);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    let measured = rt.presented(CANVAS_KEY).expect("drawn").0;
    let mut guessed = None;
    rt.update(|s, _| {
        s.designs.size = None;
        guessed = Some(canvas::canvas_size(s));
    });
    assert_eq!(guessed, Some((measured[2], measured[3])));
}

#[test]
fn all_designs_draws_every_library_page_on_a_board_that_fills_the_body() {
    let mut run = Run::new(scenes::page_system);
    run.click("designs/home/page/all");
    let body = run.rect("designs/home/board");
    let canvas = run.rect(CANVAS_KEY);
    assert!(canvas[2] > 300.0, "the board fills the page's body: {canvas:?} in {body:?}");
    assert_eq!(run.read(|s| s.designs.home.section), Section::Library);
    assert_eq!(run.read(|s| s.designs.designs().len()), 3);
    for id in ["onboarding-intro", "onboarding-sign-in"] {
        let frame = run.rect(&format!("designs/frame/library:{id}"));
        assert!(frame[0] >= canvas[0] && frame[0] + frame[2] <= canvas[0] + canvas[2], "{id} sits inside the board: {frame:?}");
    }
}

const HOME: &str = "/fixture/juniper#4";
const REMINDERS: &str = "/fixture/juniper#7";

fn chat_design(chat: &str, id: &str) -> String {
    format!("designs/home/chat/{chat}/{id}")
}

#[test]
fn chats_lists_each_chats_designs_and_marks_those_in_the_library() {
    let mut run = Run::new(scenes::page_system);
    run.click("designs/home/chats");
    assert_eq!(run.read(|s| s.designs.home.section), Section::Chats);
    assert!(run.drawn(&format!("designs/home/chat/{HOME}")));
    assert!(run.drawn(&format!("designs/home/chat/{REMINDERS}")));
    assert!(run.drawn(&chat_design(HOME, "onboarding-intro")));
    assert!(run.drawn(&format!("designs/home/add/{HOME}/onboarding-sign-in-trigger")), "Sign in isn't in the library yet");
    assert!(!run.drawn(&format!("designs/home/add/{HOME}/onboarding-intro-trigger")), "Onboarding intro is in iPhone");
    let archived = run.rect("designs/home/chat//fixture/juniper#2");
    let open = run.rect(&format!("designs/home/chat/{REMINDERS}"));
    assert!(archived[1] > open[1], "archived Chats come last");
}

#[test]
fn add_to_library_puts_the_design_on_the_page_and_marks_it() {
    let mut run = Run::new(scenes::page_chats);
    run.click(&format!("designs/home/add/{HOME}/onboarding-sign-in-trigger"));
    assert!(run.read(|s| s.surfaces.is_open(&format!("designs/home/add/{HOME}/onboarding-sign-in"))), "the page menu opens");
    run.act(|s| s.designs_home_add(HOME, "onboarding-sign-in", "Settings"));
    run.step();
    let settings = run.read(|s| s.designs.library.iter().find(|p| p.name == "Settings").map(|p| p.designs.len()));
    assert_eq!(settings, Some(2));
    assert!(!run.drawn(&format!("designs/home/add/{HOME}/onboarding-sign-in-trigger")));
}

#[test]
fn search_keeps_the_chats_whose_title_or_designs_match() {
    let mut run = Run::new(scenes::page_chats);
    run.act(|s| s.designs.home.query = rune::TextEdit::new("remind"));
    assert!(!run.drawn(&format!("designs/home/chat/{HOME}")));
    assert!(run.drawn(&format!("designs/home/chat/{REMINDERS}")));
    run.act(|s| s.designs.home.query = rune::TextEdit::new("nothing like it"));
    assert!(run.drawn("designs/home/no-match"));
}

#[test]
fn open_chat_leaves_the_page_for_that_chat() {
    let mut run = Run::new(scenes::page_chats);
    let target = run.read(|s| {
        let scope = &s.sidebar.data.scopes[0];
        let key = scope.project.scope();
        scope
            .state
            .sessions
            .values()
            .map(|c| key.chat_key(c.id))
            .filter(|k| Some(k) != s.open.as_ref())
            .find(|k| crate::workspace::ShellModel::load(s.source.as_ref(), Some(k)).is_ok_and(|m| &m.chat.key == k))
    });
    let target = target.expect("another Chat in the sidebar");
    let chat_id = chat_of(&target).expect("a Chat key").0;
    run.act(|s| {
        s.designs.home.chats =
            Some(Ok(vec![page::ChatDesigns { chat_id: chat_id.clone(), title: "Elsewhere".into(), archived: false, designs: Vec::new() }]))
    });
    run.click(&format!("designs/home/chat/{chat_id}/open"));
    assert!(!run.read(|s| s.designs_page_open()));
    assert_eq!(run.read(|s| (*s.open).clone()), Some(target));
}

#[test]
fn the_sidebar_projects_designs_opens_the_page_and_routines_take_its_place() {
    let mut run = Run::new(|_| {});
    let scope = run.read(|s| s.open.as_deref().and_then(|k| k.rsplit_once('#')).map(|(scope, _)| scope.to_owned())).expect("open Chat");
    run.act(|s| s.designs_page_for_scope(&scope));
    assert!(run.drawn("designs/home"));
    assert!(run.read(|s| s.designs.chat == *s.open), "read through the open Chat of that Project");
    run.act(|s| s.open_routines());
    assert!(!run.drawn("designs/home"));
    assert!(!run.read(|s| s.designs_page_open()));
    run.act(|s| s.designs_page_toggle());
    assert!(run.drawn("designs/home"));
    assert!(!run.read(|s| s.routines.open));
}
