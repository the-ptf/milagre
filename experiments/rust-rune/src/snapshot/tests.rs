use rune::{Env, Runtime};

use super::SCENES;
use crate::app::{State, WINDOW_SIZE};
use crate::workspace;

#[test]
fn every_scene_draws_the_shell() {
    for (name, scene) in SCENES.iter().filter(|(name, _)| !name.starts_with("gallery")) {
        for dark in [false, true] {
            let mut state = State::fixture();
            scene(&mut state);
            let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(dark, 2.0));
            rt.frame(0.0);
            let keys: &[&str] = if name.starts_with("panel-diff") {
                &["top-row", "diff-card"]
            } else if *name == "workspace-tabs-terminal" {
                &["top-row", "terminal/section"]
            } else if *name == "workspace-tabs-paradise" {
                &["top-row", "designs/expanded"]
            } else if *name == "workspace-tabs-worktree-chat" {
                &["top-row", "new-chat/tray"]
            } else if *name == "workspace-tabs-back-in-tab" {
                &["top-row", "sidebar/toast"]
            } else if name.starts_with("onboarding") {
                &["onboarding"]
            } else if name.starts_with("canvas") || *name == "link-canvas" {
                &["top-row", "canvas"]
            } else if name.starts_with("routine") || name.starts_with("flow") {
                &["top-row", "main/chat"]
            } else if name.starts_with("pull-requests") {
                &["top-row", "pull-requests"]
            } else if name.starts_with("angelo") {
                &["top-row", "angelo"]
            } else if name.starts_with("designs-page-") && *name != "designs-page-menu" {
                &["top-row", "designs/home"]
            } else {
                &["top-row", "card", "composer"]
            };
            for key in keys {
                assert!(rt.presented(key).is_some(), "scene {name} (dark {dark}) draws no {key}");
            }
        }
    }
}

#[test]
fn scene_names_are_unique() {
    let mut names: Vec<&str> = SCENES.iter().map(|(name, _)| *name).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), SCENES.len());
}

#[test]
fn every_gallery_scene_draws_the_gallery() {
    for (name, scene) in SCENES.iter().filter(|(name, _)| name.starts_with("gallery")) {
        for dark in [false, true] {
            let mut state = State::fixture();
            scene(&mut state);
            let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(dark, 2.0));
            rt.frame(0.0);
            assert!(rt.presented("gallery").is_some(), "scene {name} (dark {dark}) draws no gallery");
        }
    }
}
