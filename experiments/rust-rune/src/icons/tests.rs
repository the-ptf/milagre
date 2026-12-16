use super::*;

fn files(dir: &str) -> usize {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets").join(dir);
    std::fs::read_dir(path)
        .expect("assets folder")
        .filter(|e| e.as_ref().is_ok_and(|e| e.path().extension().is_some_and(|x| x == "svg")))
        .count()
}

#[test]
fn every_svg_is_an_icon() {
    assert_eq!(ALL.len(), files("hugeicons") + files("logos") + files("ui"));
    assert!(ALL.len() > 150);
}

#[test]
fn every_icon_has_a_view_box() {
    for (name, icon) in ALL {
        assert!(icon.view_box().is_some_and(|b| b[2] > 0.0 && b[3] > 0.0), "{name} has no usable viewBox");
    }
}

#[test]
fn hugeicons_take_the_element_colour() {
    for (name, icon) in ALL.iter().filter(|(name, _)| name.starts_with("hugeicons/")) {
        assert_eq!(icon.view_box(), Some([0.0, 0.0, 24.0, 24.0]), "{name}");
        assert!(icon.body.contains("currentColor"), "{name} names its own colour");
    }
}

#[test]
fn icons_resolve_by_name() {
    assert!(std::ptr::eq(by_name("hugeicons/search-01").expect("search icon"), &SEARCH_01));
    assert!(std::ptr::eq(by_name("logos/claude").expect("claude logo"), &LOGO_CLAUDE));
    assert!(by_name("hugeicons/nope").is_none());
}

#[test]
fn strokes_follow_design_md() {
    assert!((IconSize::S12.stroke_scale() * 1.8 - 1.6).abs() < 1e-6);
    assert_eq!(IconSize::S16.stroke_scale() * 1.8, 1.8);
    assert!((IconSize::S18.stroke_scale() * 1.8 - 2.0).abs() < 1e-6);
}
