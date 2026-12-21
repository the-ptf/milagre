use rune::{Env, Key, KeyEvent, Mods, PhysicalKeyCode, Runtime};
use serde_json::{Value, json};

use super::geometry::{Capture, corner_share, geometry, hidden, key_usage, point};
use super::queue::{InputQueue, Overflow};
use super::types::{Connection, Device, Input, KeyPhase, Orientation, Point, Status, TouchPhase};
use super::{scenes, typing, viewer};
use crate::app::{State, WINDOW_SIZE};
use crate::data::fixture::FixtureSource;
use crate::data::settings_host::simulators::{HARBOR, LANTERN, ORBIT, SLATE};
use crate::workspace::dock::PanelKind;

fn runtime(fixture: &FixtureSource, scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt.frame(0.016);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.032);
}

fn inputs(fixture: &FixtureSource) -> Vec<Value> {
    fixture.settings_host().calls_of("simulator:input").into_iter().map(|call| call.args[0]["event"].clone()).collect()
}

fn viewer(rt: &Runtime<State>) -> &viewer::Viewer {
    rt.state.simulator.viewer.as_ref().expect("a viewer")
}

fn near(a: f32, b: &Value) -> bool {
    (f64::from(a) - b.as_f64().unwrap_or(f64::NAN)).abs() < 1e-3
}

#[test]
fn geometry_and_touch_points_match_mains_receiver() {
    let vectors: Value = serde_json::from_str(include_str!("vectors.json")).expect("vectors");
    let points = [(60.0, 120.0), (170.0, 380.0), (5.0, 5.0), (330.0, 700.0), (400.0, 200.0)];
    let number = |value: &Value| value.as_f64().unwrap_or_default() as f32;
    for case in vectors["out"].as_array().expect("cases") {
        let capture = Capture {
            width: number(&case["w"]),
            height: number(&case["h"]),
            orientation: Orientation::parse(case["o"].as_str().unwrap_or("")),
        };
        let g = geometry(capture, number(&case["bw"]), number(&case["bh"]), 24.0).expect("a geometry");
        let want = &case["g"];
        let got = [g.left, g.top, g.width, g.height, g.raw_width, g.raw_height];
        let keys = ["left", "top", "width", "height", "rawWidth", "rawHeight"];
        for (value, key) in got.iter().zip(keys) {
            assert!(near(*value, &want[key]), "{} {}: {key} {value} vs {}", case["name"], case["o"], want[key]);
        }
        assert_eq!(i64::from(g.rotation), want["rotation"].as_i64().unwrap_or_default());
        for (i, (x, y)) in points.into_iter().enumerate() {
            let radius = g.width.min(g.height) * 0.14;
            for (j, (clamp, radius)) in [(false, 0.0), (true, 0.0), (false, radius)].into_iter().enumerate() {
                let want = &case["mapped"][i][j];
                match point(x, y, &g, clamp, radius) {
                    None => assert!(want.is_null(), "{} {} point {i}/{j}", case["name"], case["o"]),
                    Some(Point { x, y }) => {
                        assert!(near(x, &want["x"]) && near(y, &want["y"]), "{} {} point {i}/{j}", case["name"], case["o"])
                    }
                }
            }
        }
    }
    let names = [
        ("ios", "iPhone 16 Pro", None),
        ("ios", "My phone", Some("com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro")),
        ("ios", "iPhone SE (3rd generation)", None),
        ("ios", "iPhone 8", None),
        ("ios", "iPhone Xs Max", None),
        ("ios", "iPhone Air", None),
        ("ios", "iPhone 16e", None),
        ("ios", "iPad Air 11-inch (M2)", None),
        ("android", "Pixel 9", None),
        ("ios", "Custom", None),
        ("ios", "iPhone 11", None),
    ];
    for ((platform, name, device_type), want) in names.into_iter().zip(vectors["app"].as_array().expect("radii")) {
        let device = Device::parse(&json!({ "id": "d", "name": name, "platform": platform, "deviceType": device_type })).expect("a device");
        assert!(near(corner_share(&device), want), "{name}");
    }
}

#[test]
fn geometry_needs_a_capture_and_room() {
    let capture = Capture::DEFAULT;
    assert!(geometry(capture, 48.0, 400.0, 24.0).is_none());
    assert!(geometry(Capture { width: 0.0, ..capture }, 400.0, 400.0, 24.0).is_none());
    let g = geometry(capture, 400.0, 900.0, 0.0).expect("room");
    assert_eq!(point(-1.0, 10.0, &g, false, 0.0), None);
    assert_eq!(point(-1.0, -1.0, &g, true, 0.0), Some(Point { x: 0.0, y: 0.0 }));
}

#[test]
fn key_usages_follow_the_hid_table_and_leave_command_keys() {
    let cases = [
        ("KeyA", 4),
        ("KeyZ", 29),
        ("Digit1", 30),
        ("Digit9", 38),
        ("Digit0", 39),
        ("Enter", 40),
        ("NumpadEnter", 40),
        ("Escape", 41),
        ("Backspace", 42),
        ("Space", 44),
        ("Slash", 56),
        ("ArrowRight", 79),
        ("ArrowUp", 82),
        ("ShiftLeft", 225),
        ("AltRight", 230),
        ("MetaLeft", 0),
        ("F5", 0),
        ("", 0),
        ("constructor", 0),
        ("Keya", 0),
        ("KeyAB", 0),
    ];
    for (code, usage) in cases {
        assert_eq!(key_usage(code), usage, "{code}");
    }
}

#[test]
fn hidden_controls_follow_the_platform_and_capabilities() {
    let device =
        |platform: &str, capabilities: Value| Device::parse(&json!({ "id": "d", "platform": platform, "capabilities": capabilities }));
    let old = Device::parse(&json!({ "id": "d", "platform": "ios" })).expect("a device");
    let shown = hidden(&old, None);
    assert!(shown.back && !shown.home && !shown.rotate && !shown.repair && !shown.keyboard, "an older host offers every iOS control");
    let android = device("android", json!(["home", "back", "rotate", "repair", "keyboard"])).expect("a device");
    let shown = hidden(&android, None);
    assert!(!shown.back && shown.repair, "Android has Back and no Reset input");
    let watch = device("ios", json!(["touch", "home"])).expect("a device");
    let shown = hidden(&watch, None);
    assert!(shown.rotate && shown.repair && shown.keyboard && !shown.home);
    let status = Status::parse(&json!({ "generation": 1, "capabilities": ["home", "rotate"] })).expect("a status");
    assert!(!hidden(&watch, Some(&status)).rotate, "the status's capabilities win");
}

#[test]
fn the_queue_collapses_moves_keeps_ends_and_overflows() {
    let touch = |phase, n: usize| Input::Touch { phase, points: vec![Point { x: 0.5, y: 0.5 }; n] };
    let mut queue = InputQueue::with_limit(3);
    queue.push(touch(TouchPhase::Begin, 1)).expect("room");
    assert_eq!(queue.take(), Some(touch(TouchPhase::Begin, 1)));
    assert_eq!(queue.take(), None, "one in flight");
    queue.push(touch(TouchPhase::Move, 1)).expect("room");
    queue.push(touch(TouchPhase::Move, 1)).expect("room");
    queue.push(touch(TouchPhase::Move, 2)).expect("room");
    queue.push(touch(TouchPhase::End, 2)).expect("room");
    assert_eq!(queue.len(), 3, "the moves of one contact collapsed");
    assert_eq!(queue.push(Input::Home), Err(Overflow));
    assert!(queue.disposed() && queue.is_empty());
    queue.sent();
    assert_eq!(queue.take(), None);
}

#[test]
fn the_pill_shows_only_with_an_attached_device_and_opens_the_list() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    assert!(rt.find(super::PILL).is_none());
    assert!(rt.find("corner/simulator").is_none());
    let mut rt2 = runtime(&fixture, |s| scenes::attach(s, &[HARBOR, LANTERN]));
    std::mem::swap(&mut rt, &mut rt2);
    assert!(rt.find("corner/simulator").is_some());
    press(&mut rt, super::PILL);
    assert!(rt.state.simulator.opened && !rt.state.simulator.docked());
    assert!(rt.find("simulator/popover").is_some());
    assert!(rt.find(&format!("simulator/device/{HARBOR}")).is_some());
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.05);
    assert!(!rt.state.simulator.opened);
}

#[test]
fn attaching_and_detaching_write_to_the_chat() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |s| {
        scenes::attach(s, &[HARBOR, LANTERN]);
        super::toggle(s);
    });
    press(&mut rt, "simulator/attach");
    assert!(rt.state.simulator.attaching);
    press(&mut rt, &format!("simulator/device/{ORBIT}"));
    let attach = fixture.settings_host().calls_of("simulator:attach");
    let chat = super::unqualify_key(rt.state.open.as_deref().unwrap_or_default());
    assert_eq!(attach.last().map(|call| call.args.clone()), Some(json!([{ "chatId": chat, "deviceId": ORBIT }])));
    assert_eq!(rt.state.simulator.selected.as_ref().map(|d| d.id.as_str()), Some(ORBIT), "an attached device docks");
    assert!(rt.state.dock.is_open(PanelKind::Simulator));
    press(&mut rt, "simulator/choose");
    assert!(rt.state.simulator.picker && rt.find("simulator/picker/all").is_some() && rt.find("simulator/picker/attach").is_some());
    assert!(rt.find(&format!("simulator/picker/{ORBIT}")).is_some(), "the attached devices are in the menu");
    press(&mut rt, "simulator/picker/all");
    assert!(!rt.state.simulator.docked() && !rt.state.simulator.picker);
    press(&mut rt, &format!("simulator/detach/{LANTERN}"));
    let detach = fixture.settings_host().calls_of("simulator:detach");
    assert_eq!(detach.last().map(|call| call.args.clone()), Some(json!([{ "chatId": chat, "deviceId": LANTERN }])));
    assert_eq!(rt.state.simulator.attached(), 2);
}

#[test]
fn a_docked_device_streams_and_takes_control() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    assert!(rt.state.dock.is_open(PanelKind::Simulator));
    let v = viewer(&rt);
    assert_eq!(v.connection, Connection::Live);
    assert!(v.frames && v.controls());
    assert_eq!(v.screen.pixels.size(), (390, 844));
    assert!(rt.find("simulator/device").is_some(), "the frame draws once the stage is laid out");
    assert!(rt.find("simulator/control").is_none());
    let shown = viewer(&rt).screen.pixels.signature();
    rt.frame(0.2);
    assert_ne!(viewer(&rt).screen.pixels.signature(), shown, "frames keep coming");
}

#[test]
fn a_touch_maps_onto_the_screen_and_buttons_queue_input() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    let ([x, y, w, h], _) = rt.presented("simulator/screen").expect("the screen");
    rt.pointer_down(x + w / 2.0, y + h / 2.0);
    rt.pointer_move(x + w * 0.75, y + h / 2.0);
    rt.pointer_up(x + w * 0.75, y + h / 2.0);
    rt.frame(0.05);
    press(&mut rt, "simulator/home");
    let events = inputs(&fixture);
    let phases: Vec<&str> = events.iter().filter_map(|event| event["phase"].as_str()).collect();
    assert_eq!(phases.first(), Some(&"begin"));
    assert_eq!(phases.last(), Some(&"end"));
    let first = &events[0]["points"][0];
    assert!(near(0.5, &first["x"]) && near(0.5, &first["y"]), "{first}");
    assert_eq!(events.last().map(|event| event["kind"].clone()), Some(json!("button")));
    assert_eq!(events.last().map(|event| event["button"].clone()), Some(json!("home")));
}

#[test]
fn rotate_waits_for_the_new_display() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::landscape);
    let v = viewer(&rt);
    assert_eq!(v.status.as_ref().map(|status| status.orientation), Some(Orientation::LandscapeLeft));
    assert_eq!(v.connection, Connection::Live);
    assert_eq!(v.screen.pixels.size(), (915, 412));
    rt.frame(0.1);
    let [_, _, w, h] = rt.presented("simulator/screen").expect("the screen").0;
    assert!(w > h, "the screen lies sideways");
}

#[test]
fn view_only_offers_take_control() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::view_only);
    assert_eq!(viewer(&rt).connection, Connection::ViewOnly);
    press(&mut rt, "simulator/control");
    let controls = fixture.settings_host().calls_of("simulator:control");
    assert_eq!(controls.last().map(|call| call.args[0]["takeOver"].clone()), Some(json!(true)));
    assert_eq!(viewer(&rt).connection, Connection::Live);
    assert!(rt.find("simulator/control").is_none());
}

#[test]
fn a_failure_shows_why_and_reconnects_with_backoff() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::error);
    let v = viewer(&rt);
    assert_eq!(v.connection, Connection::Error);
    assert!(!v.extras && v.retry == Some(viewer::Retry::Retry));
    assert!(rt.find("simulator/failure").is_some() && rt.find("simulator/retry").is_some());
    let opens = fixture.settings_host().calls_of("simulator:open").len();
    rt.frame(1.1);
    rt.frame(1.2);
    assert_eq!(fixture.settings_host().calls_of("simulator:open").len(), opens + 1, "it tries again after a second");
    assert_eq!(viewer(&rt).reconnect_attempts, 2);
}

#[test]
fn a_device_without_frames_waits() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scenes::connecting);
    let v = viewer(&rt);
    assert_eq!(v.device.id, SLATE);
    assert_eq!((v.connection, v.frames), (Connection::Connecting, false));
    assert!(rt.find("simulator/device").is_some());
    assert!(v.message().starts_with("Connecting"));
}

#[test]
fn reset_input_asks_first() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::typing);
    press(&mut rt, "simulator/repair");
    assert!(viewer(&rt).confirm_repair.is_some());
    assert!(rt.find("simulator/blocked").is_some());
    assert!(fixture.settings_host().calls_of("simulator:repair").is_empty());
    press(&mut rt, "simulator/repair");
    assert_eq!(fixture.settings_host().calls_of("simulator:repair").len(), 1);
    assert!(viewer(&rt).confirm_repair.is_none());
}

#[test]
fn typing_sends_text_and_keys_while_the_screen_has_focus() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::typing);
    press(&mut rt, "simulator/type-send");
    assert_eq!(inputs(&fixture).last(), Some(&json!({ "kind": "text", "text": "hello from Milagre" })));
    assert_eq!(typing::section_note(viewer(&rt)), "Sent to the simulator.");
    assert!(viewer(&rt).typing.draft.text.is_empty());
    press(&mut rt, "simulator/copy");
    assert_eq!(viewer(&rt).typing.note, "Copied from the simulator.");
    press(&mut rt, "simulator/stage");
    assert!(viewer(&rt).typing.focused && typing::capturing(viewer(&rt)));
    assert!(rt.find("simulator/notice").is_none(), "no \"Typing goes to the simulator\" callout while keys go to the screen");
    rt.key_with(KeyEvent { key: Key::Text("a".into()), mods: Mods::default() }, PhysicalKeyCode::KeyA, Some('a'));
    rt.frame(0.1);
    let down = inputs(&fixture).last().cloned();
    assert_eq!(down.as_ref().map(|event| (event["kind"].clone(), event["usage"].clone())), Some((json!("key"), json!(4))));
    assert_eq!(viewer(&rt).typing.held.len(), 1);
    press(&mut rt, "simulator/more");
    assert!(viewer(&rt).typing.held.is_empty(), "leaving the screen lifts held keys");
    let up = inputs(&fixture).last().cloned().expect("an event");
    assert_eq!((up["phase"].clone(), up["usage"].clone()), (json!("up"), json!(4)));
    let _ = KeyPhase::Up;
}

#[test]
fn escape_closes_type_and_paste_then_the_extras_then_the_panel() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::typing);
    press(&mut rt, "simulator/more");
    press(&mut rt, "simulator/more");
    let escape = |rt: &mut Runtime<State>| {
        rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
        rt.frame(0.2);
    };
    escape(&mut rt);
    assert!(!viewer(&rt).typing.open && viewer(&rt).extras);
    escape(&mut rt);
    assert!(!viewer(&rt).extras);
    escape(&mut rt);
    assert!(!rt.state.simulator.opened && rt.state.simulator.viewer.is_none());
    assert!(fixture.settings_host().calls_of("simulator:close").len() == 1, "the host closes the viewer");
}

#[test]
fn focus_mode_fills_the_window_and_escape_leaves_it_first() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    rt.update(|s, tx| s.run_command(crate::platform::commands::Command::FocusSimulator, tx));
    rt.frame(0.05);
    assert!(rt.state.simulator.focused && !rt.state.dock.is_open(PanelKind::Simulator));
    let ([x, y, w, _], _) = rt.presented("simulator/focus-card").expect("the card");
    assert_eq!((x, y, w), (crate::workspace::GUTTER, crate::workspace::CHROME_HEIGHT, WINDOW_SIZE.0 - 24.0));
    press(&mut rt, "simulator/stage");
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.1);
    assert!(!rt.state.simulator.focused && rt.state.simulator.docked());
    assert!(rt.state.dock.is_open(PanelKind::Simulator));
    let escape = KeyEvent { key: Key::Escape, mods: Mods::default() };
    rt.update(|s, tx| assert!(!super::capture(s, &escape, tx), "the window's capture leaves Escape outside focus mode"));
    rt.update(|s, _| super::toggle_focus(s));
    rt.update(|s, tx| assert!(super::capture(s, &escape, tx)));
    assert!(!rt.state.simulator.focused && rt.state.simulator.docked());
}

#[test]
fn closing_the_dock_card_closes_the_panel() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    press(&mut rt, "simulator/close");
    assert!(!rt.state.simulator.opened && !rt.state.dock.is_open(PanelKind::Simulator));
    assert!(rt.state.simulator.viewer.is_none());
}

#[test]
fn a_chats_viewer_is_found_open_when_switching_back_to_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    let here = rt.state.open.as_deref().map(str::to_owned).expect("an open Chat");
    let elsewhere = rt
        .state
        .sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| entry.row())
        .map(|row| row.key.clone())
        .find(|key| *key != here)
        .expect("another Chat");
    rt.update(|s, _| s.open_chat(&elsewhere));
    rt.frame(0.1);
    rt.frame(0.2);
    assert!(rt.state.simulator.viewer.is_none() && !rt.state.dock.is_open(PanelKind::Simulator));
    rt.update(|s, _| s.open_chat(&here));
    rt.frame(0.3);
    rt.frame(0.4);
    assert_eq!(rt.state.simulator.viewer.as_ref().map(|v| v.device.id.as_str()), Some(HARBOR));
    assert!(rt.state.dock.is_open(PanelKind::Simulator));
}

#[test]
fn the_controls_sit_under_the_screen_and_a_duo_gets_pose_buttons_and_a_hinge_slider() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    assert!(rt.find("simulator/hinge").is_none() && rt.find("simulator/pose/book").is_none());
    let (_, stage_y) = rt.find("simulator/stage").expect("the stage");
    let (_, rail_y) = rt.find("simulator/nav").expect("the controls");
    assert!(rail_y > stage_y, "the controls are below the screen");
    assert!(rt.find("simulator/connection").is_none(), "no Live label");
    rt.poll = None;
    rt.update(|s, _| {
        if let Some(status) = s.simulator.viewer.as_mut().and_then(|v| v.status.as_mut()) {
            status.supports_hinge = true;
            status.hinge_angle = Some(120.0);
            status.hinge_pose = Some("book".into());
        }
    });
    rt.frame(0.1);
    let supported = viewer(&rt).status.as_ref().map(|status| status.supports_hinge);
    assert_eq!(supported, Some(true), "the status keeps what the test set");
    assert!(rt.find("simulator/hinge").is_some() && rt.find("simulator/pose/laptop").is_some());
    press(&mut rt, "simulator/pose/laptop");
    let inputs = inputs(&fixture);
    assert_eq!(inputs.last(), Some(&json!({ "kind": "pose", "pose": "laptop" })));
}

#[test]
fn the_hinge_slider_sends_the_angle_when_the_handle_is_let_go() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::docked);
    rt.update(|s, _| {
        if let Some(status) = s.simulator.viewer.as_mut().and_then(|v| v.status.as_mut()) {
            status.supports_hinge = true;
            status.hinge_angle = Some(180.0);
        }
        viewer::hinge(s, 90.0, true);
    });
    assert!(inputs(&fixture).iter().all(|event| event["kind"] != "hinge"), "a drag in progress sends nothing");
    assert_eq!(viewer(&rt).hinge_draft, Some((90.0, false)));
    rt.update(|s, _| viewer::hinge(s, 90.0, false));
    assert_eq!(inputs(&fixture).last(), Some(&json!({ "kind": "hinge", "angle": 90.0 })));
    assert_eq!(viewer(&rt).hinge_draft, Some((90.0, true)));
}

#[test]
fn a_failed_screen_offers_one_centred_reconnect() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scenes::error);
    assert!(rt.find("simulator/retry").is_some());
    assert!(rt.find("simulator/reconnect").is_none(), "the extras don't offer a second one while the screen is failed");
}
