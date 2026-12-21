use super::*;
use crate::logic::copy::source::shared;

const PHONE: (f64, f64) = (300.0, 600.0);

fn near(area: Area, expect: (f64, f64, f64, f64)) {
    let got = (area.x, area.y, area.w, area.h);
    let close = |a: f64, b: f64| (a - b).abs() < 1e-6;
    assert!(close(got.0, expect.0) && close(got.1, expect.1) && close(got.2, expect.2) && close(got.3, expect.3), "{got:?} vs {expect:?}");
}

fn comment(id: &str, device: Device, point: (f64, f64), area: Area, drawn: bool, text: &str) -> Comment {
    Comment { id: id.into(), device, point: Point { x: point.0, y: point.1 }, area, drawn, text: text.into() }
}

fn qa() -> Device {
    Device { name: "iPhone \"QA\"".into(), runtime: Some("iOS 26.0".into()) }
}

#[test]
fn a_click_captures_the_same_standard_square_slid_back_inside_the_screen() {
    near(area(Point { x: 0.5, y: 0.5 }, PHONE, None), (0.3, 0.4, 0.4, 0.2));
    near(area(Point { x: 0.02, y: 0.98 }, PHONE, None), (0.0, 0.8, 0.4, 0.2));
    near(area(Point { x: 0.5, y: 0.5 }, (600.0, 1200.0), None), (0.3, 0.4, 0.4, 0.2));
    near(area(Point { x: 0.9, y: 0.1 }, (600.0, 300.0), None), (0.8, 0.0, 0.2, 0.4));
}

#[test]
fn a_drag_captures_exactly_the_box_drawn_cut_to_the_screen() {
    let point = Point { x: 0.1, y: 0.2 };
    near(area(point, PHONE, Some(Area { x: 0.1, y: 0.2, w: 0.5, h: 0.1 })), (0.1, 0.2, 0.5, 0.1));
    near(area(Point { x: 0.8, y: 0.9 }, PHONE, Some(Area { x: 0.8, y: 0.9, w: 0.5, h: 0.5 })), (0.8, 0.9, 0.2, 0.1));
}

#[test]
fn the_capture_box_uses_the_frames_resolution_and_scales_down_past_1600_pixels() {
    let full = Area { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
    let found = capture_box((276.0, 552.0, 276.0), (1104.0, 2208.0), Area { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }).unwrap();
    assert_eq!(
        (found.screen_width, found.screen_height, found.x, found.y, found.width, found.height, found.scale),
        (1104.0, 2208.0, 276.0, 1104.0, 552.0, 552.0, 1.0)
    );
    assert_eq!((found.output_width, found.output_height), (552, 552));
    let whole = capture_box((276.0, 552.0, 276.0), (1600.0, 3200.0), full).unwrap();
    assert_eq!((whole.scale, whole.output_width, whole.output_height), (0.5, 800, 1600));
    let sideways = capture_box((552.0, 276.0, 276.0), (1104.0, 2208.0), full).unwrap();
    assert_eq!((sideways.screen_width, sideways.screen_height), (2208.0, 1104.0));
    assert!(capture_box((276.0, 552.0, 276.0), (1104.0, 2208.0), Area { x: 0.5, y: 0.5, w: 0.0, h: 0.2 }).is_none());
    assert!(capture_box((276.0, 552.0, 276.0), (0.0, 0.0), full).is_none());
}

fn sample() -> (Vec<Comment>, String) {
    let list = vec![
        comment("a1b2c3d4", qa(), (0.523, 0.4), Area { x: 0.323, y: 0.3, w: 0.4, h: 0.2 }, false, "Wrong color,\nuse the brand green."),
        comment("e5f6a7b8", qa(), (0.1, 0.2), Area { x: 0.1, y: 0.2, w: 0.31, h: 0.18 }, true, "Too much padding"),
    ];
    let body = message(&list);
    (list, body)
}

#[test]
fn the_message_gives_each_comments_place_and_capture_and_reads_back_as_a_card() {
    let (_, body) = sample();
    let expected = [
        "2 comments on the simulator \"iPhone 'QA'\" (iOS 26.0):",
        "",
        "1. (comment a1b2c3d4) Tap at x 0.52, y 0.4",
        "   Comment: Wrong color,",
        "     use the brand green.",
        "   Capture: 0.4×0.2 of the screen at x 0.32, y 0.3, around the tap",
        "",
        "2. (comment e5f6a7b8) Area at x 0.1, y 0.2, 0.31×0.18 of the screen",
        "   Comment: Too much padding",
        "   Capture: the area drawn",
        "",
        "Coordinates are fractions of the simulator screen, from its top-left corner. Each comment's capture of the screen is attached, in order; the screen may have changed since.",
    ]
    .join("\n");
    assert_eq!(body, expected);
    let parsed = parse(&body).unwrap();
    let device = Device { name: "iPhone 'QA'".into(), runtime: Some("iOS 26.0".into()) };
    assert_eq!(parsed.len(), 2);
    assert_eq!(
        (parsed[0].id.as_str(), parsed[0].number, parsed[0].drawn, parsed[0].text.as_str()),
        ("a1b2c3d4", 1, false, "Wrong color,\nuse the brand green.")
    );
    assert_eq!((parsed[0].device.clone(), parsed[0].place.as_str()), (device, "Tap at x 0.52, y 0.4"));
    assert_eq!((parsed[1].number, parsed[1].drawn, parsed[1].place.as_str()), (2, true, "Area at x 0.1, y 0.2, 0.31×0.18 of the screen"));
    assert_eq!(parse("Look at the simulator"), None);
    let footer = body.lines().last().unwrap();
    assert_eq!(parse(&format!("Hi\n\n{footer}")), None);
}

#[test]
fn comments_on_several_simulators_are_numbered_device_by_device() {
    let on = |id: &str, name: &str| {
        comment(id, Device { name: name.into(), runtime: None }, (0.5, 0.5), Area { x: 0.3, y: 0.4, w: 0.4, h: 0.2 }, false, id)
    };
    let ordered = in_order(&[on("a1aaaaaa", "A"), on("b1bbbbbb", "B"), on("a2aaaaaa", "A")]);
    assert_eq!(ordered.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a1aaaaaa", "a2aaaaaa", "b1bbbbbb"]);
    let numbered: Vec<_> = parse(&message(&ordered)).unwrap().into_iter().map(|c| (c.number, c.id)).collect();
    assert_eq!(numbered, [(1, "a1aaaaaa".to_owned()), (2, "a2aaaaaa".to_owned()), (3, "b1bbbbbb".to_owned())]);
}

#[test]
fn captures_travel_as_images_named_after_their_comment() {
    assert_eq!(image_name("a1b2c3d4"), "simulator-comment-a1b2c3d4.png");
}

#[test]
fn the_wording_is_mains() {
    let Some(source) = shared("simulator-comments.mjs") else { return };
    for needle in [
        &format!("export const SIMULATOR_CLICK_CAPTURE = {CLICK_CAPTURE};"),
        &format!("export const SIMULATOR_MIN_DRAG = {};", MIN_DRAG as u32),
        FOOTER,
        "`simulator-comment-${id}.png`",
        "Capture: the area drawn",
        "of the screen at x ${fraction(comment.area.x)}, y ${fraction(comment.area.y)}, around the tap",
    ] {
        assert!(source.contains(needle.replace("{CLICK_CAPTURE}", "0.4").as_str()), "{needle}");
    }
}
