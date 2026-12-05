use rune::{Env, Runtime, row};

use super::*;
use crate::theme::{Appearance, ColorMode};

fn look() -> Look {
    Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
}

#[test]
fn tones_name_theme_colours() {
    let t = look().t;
    assert_eq!(tone_color(t, Tone::Orange), t.orange);
    assert_eq!(tone_color(t, Tone::Ink4), t.ink4);
}

#[test]
fn icon_buttons_are_square_and_labelled() {
    let view = |_: &(), _: &mut rune::Cx<()>| row().child(icon_button(look(), "b", &icons::SEARCH_01, "Search", 28.0));
    let mut rt = Runtime::new((), view, (200.0, 100.0), Env::new(true, 2.0));
    rt.frame(0.0);
    let (rect, _) = rt.presented("b").expect("button drawn");
    assert_eq!([rect[2], rect[3]], [28.0, 28.0]);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Search"), "{tree}");
}

#[test]
fn a_spinner_wakes_only_as_often_as_its_arc_steps() {
    assert!(matches!(super::SPIN.kind, rune::LoopKind::RotationPaced { fps } if fps == 25.0), "{:?}", super::SPIN.kind);
}
