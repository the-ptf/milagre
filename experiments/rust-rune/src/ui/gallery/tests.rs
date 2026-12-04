use rune::accesskit::Role;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

use super::*;
use crate::app::WINDOW_SIZE;
use crate::workspace;

fn runtime(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    scene(&mut state);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = Some(poll);
    rt.frame(0.0);
    rt
}

fn g(rt: &Runtime<State>) -> &Gallery {
    rt.state.gallery.as_deref().expect("gallery")
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    rt.frame(0.4);
}

#[test]
fn every_interactive_primitive_has_a_name() {
    let mut rt = runtime(scene_gallery);
    rt.frame(0.016);
    let tree = rt.accessibility_tree();
    let interactive =
        [Role::Button, Role::CheckBox, Role::RadioButton, Role::Tab, Role::Slider, Role::TextInput, Role::MultilineTextInput, Role::Link];
    let mut seen = 0;
    for (id, node) in &tree.nodes {
        if interactive.contains(&node.role()) {
            seen += 1;
            assert!(node.label().is_some_and(|l| !l.trim().is_empty()), "{id:?} ({:?}) has no name", node.role());
        }
    }
    assert!(seen > 60, "only {seen} controls in the tree");
}

#[test]
fn the_tooltip_draws_in_milagres_look() {
    let rt = runtime(scene_gallery);
    let (words, _) = rt.help_tooltip().expect("tooltip open");
    assert_eq!(words, "Copy link");
}

#[test]
fn overlay_scenes_open_their_surface() {
    for (scene, key) in [
        (scene_menu as fn(&mut State), "menu-menu"),
        (scene_select, "model-menu"),
        (scene_context, "context-menu"),
        (scene_popover, "filters-content"),
        (scene_popover, "who-card"),
        (scene_dialog, "archive-dialog"),
        (scene_sheet, "review-sheet"),
        (scene_dialog, "toast/3"),
        (scene_dock, "dock/changes"),
        (scene_dock, "dock/browser"),
    ] {
        let rt = runtime(scene);
        assert!(rt.presented(key).is_some(), "{key} not drawn");
    }
}

#[test]
fn controls_change_the_gallery() {
    let mut rt = runtime(scene_gallery);
    click(&mut rt, "tab/designs");
    click(&mut rt, "seg/1");
    click(&mut rt, "chip/filter");
    click(&mut rt, "radio/2");
    assert_eq!((g(&rt).tab, g(&rt).segment, g(&rt).filter, g(&rt).radio), (2, 1, false, 2));
    click(&mut rt, "model-value");
    click(&mut rt, "model/3");
    assert_eq!(g(&rt).model, 3);
    click(&mut rt, "show-toast");
    assert_eq!(g(&rt).toasts.items().len(), 1);
    rt.frame(3.5);
    rt.frame(0.016);
    assert!(g(&rt).toasts.items().is_empty(), "the toast ran out");
}

#[test]
fn the_dialog_closes_on_escape() {
    let mut rt = runtime(scene_gallery);
    click(&mut rt, "open-dialog");
    assert!(g(&rt).dialog);
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.016);
    assert!(!g(&rt).dialog);
}

#[test]
fn the_dock_page_toggles_panels() {
    let mut rt = runtime(scene_dock);
    click(&mut rt, "toggle/simulator");
    assert!(g(&rt).dock.is_open(PanelKind::Simulator));
    click(&mut rt, "dock-back");
    assert_eq!(g(&rt).page, Page::Controls);
}

#[test]
fn motion_off_still_draws() {
    let mut rt = runtime(|s| {
        s.ap.motion = crate::theme::MotionSpeed::Off;
        scene_menu(s);
    });
    rt.frame(0.016);
    assert!(rt.presented("menu-menu").is_some());
}
