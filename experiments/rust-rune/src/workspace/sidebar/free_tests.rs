use rune::{Key, KeyEvent, Mods};

use super::list::Entry;
use super::tests::{PINNED, Run, plain};

fn free(run: &mut Run) {
    run.act(|s, _| s.settings_change(|store| store.chat_order = "free".into()));
}

fn rect(run: &Run, key: &str) -> [f32; 4] {
    run.rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn chats(run: &mut Run) -> Vec<String> {
    run.read(|s| s.sidebar.lists.entries.iter().filter_map(|entry| entry.row()).map(|row| row.key.clone()).collect())
}

fn hold_over(run: &mut Run, from: &str, onto: &str, fraction: f32) {
    let (x, y) = run.at(from);
    let target = rect(run, onto);
    let (tx, ty) = (target[0] + target[2] / 2.0, target[1] + target[3] * fraction);
    run.rt.pointer_move(x, y);
    run.rt.pointer_down(x, y);
    run.frame();
    for step in 1..=8 {
        let f = step as f32 / 8.0;
        run.rt.pointer_move(x + (tx - x) * f, y + (ty - y) * f);
        run.frame();
    }
}

#[test]
fn free_is_a_chat_order_in_settings_and_the_sidebar_follows_it() {
    let mut run = Run::new();
    assert!(!run.read(|s| s.sidebar_free()));
    free(&mut run);
    assert!(run.read(|s| s.sidebar_free()));
    assert!(crate::settings::general::CHAT_ORDERS.contains(&("free", "Free")));
}

#[test]
fn a_chat_dropped_between_others_keeps_the_place_it_was_dropped_in() {
    let mut run = Run::new();
    free(&mut run);
    let rows = chats(&mut run);
    let (moving, above) = (rows[6].clone(), rows[3].clone());
    hold_over(&mut run, &moving, &above, 0.2);
    run.rt.pointer_up(run.at(&above).0, rect(&run, &above)[1] + 4.0);
    run.settle();
    let after = chats(&mut run);
    let at = |key: &str| after.iter().position(|row| row == key).expect("listed");
    assert_eq!(at(&moving) + 1, at(&above), "it sits right above the row it was dropped before");
    assert!(run.read(|s| s.sidebar.prefs.free.contains_key(&moving)), "this device keeps its rank");
    assert!(run.read(|s| s.sidebar.gap.is_none()));
}

#[test]
fn the_rows_slide_aside_while_a_chat_is_held_over_a_place() {
    let mut run = Run::new();
    free(&mut run);
    let rows = chats(&mut run);
    let (moving, above, below) = (rows[6].clone(), rows[3].clone(), rows[4].clone());
    let before = rect(&run, &below)[1];
    hold_over(&mut run, &moving, &above, 0.2);
    assert!(run.read(|s| s.sidebar.lists.entries.iter().any(|entry| matches!(entry, Entry::Gap))), "a gap is open");
    assert!(rect(&run, &below)[1] > before, "the rows below the gap moved down");
    assert!(run.shown("sidebar/gap"));
    run.rt.pointer_up(run.at(&above).0, rect(&run, &above)[1] + 4.0);
    run.settle();
}

#[test]
fn without_free_order_no_gap_opens() {
    let mut run = Run::new();
    let rows = chats(&mut run);
    let (moving, above) = (rows[6].clone(), rows[3].clone());
    hold_over(&mut run, &moving, &above, 0.2);
    assert!(run.read(|s| s.sidebar.gap.is_none()));
    run.rt.pointer_up(run.at(&above).0, rect(&run, &above)[1] + 4.0);
    run.settle();
    assert_eq!(chats(&mut run)[6], moving, "Newest Chat first keeps the order");
}

#[test]
fn a_pinned_chat_dropped_among_the_others_leaves_the_pins() {
    let mut run = Run::new();
    free(&mut run);
    let rows = chats(&mut run);
    let target = rows[5].clone();
    hold_over(&mut run, PINNED, &target, 0.8);
    run.rt.pointer_up(run.at(&target).0, rect(&run, &target)[1] + rect(&run, &target)[3] * 0.8);
    run.settle();
    assert!(run.read(|s| s.sidebar.pin_of(PINNED).is_none()));
    let after = chats(&mut run);
    let at = |key: &str| after.iter().position(|row| row == key).expect("listed");
    assert_eq!(at(PINNED), at(&target) + 1);
}

#[test]
fn the_ranks_are_kept_and_read_again() {
    let mut run = Run::new();
    free(&mut run);
    run.act(|s, _| s.sidebar_place_chats(vec![("/fixture/milagre-ade#999".into(), 5.0)]));
    let saved = run.read(|s| super::kept::encode(&s.sidebar));
    assert_eq!(saved["freeOrder"]["/fixture/milagre-ade#999"], 5.0);
    run.act(|s, _| super::kept::apply(&mut s.sidebar, &saved));
    assert_eq!(run.read(|s| s.sidebar.prefs.free.get("/fixture/milagre-ade#999").copied()), Some(5.0));
    let junk = serde_json::json!({ "freeOrder": { "nope": 1.0, "/p#x": 2.0, "/p#7": "high", "/p#8": 3.0 } });
    run.act(|s, _| super::kept::apply(&mut s.sidebar, &junk));
    assert_eq!(run.read(|s| s.sidebar.prefs.free.keys().cloned().collect::<Vec<_>>()), ["/p#8"]);
}

#[test]
fn in_free_order_space_picks_up_any_row_and_the_arrows_move_it() {
    let mut run = Run::new();
    free(&mut run);
    let rows = chats(&mut run);
    let moving = rows[4].clone();
    let moving_for_focus = moving.clone();
    run.act(move |_, tx| tx.focus(&moving_for_focus, true));
    run.key(KeyEvent { key: Key::Text(" ".into()), mods: Mods::default() });
    assert!(run.read(|s| s.sidebar.drag.as_ref().is_some_and(|drag| drag.keyboard)));
    run.key(plain(Key::Down));
    let said = run.read(|s| s.sidebar.announcement.clone());
    assert!(said.starts_with("Chats, position") || said.starts_with("Pinned"), "{said}");
}
