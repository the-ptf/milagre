use super::tests::{CHILD, PARENT, Run};

fn collapse(run: &mut Run) {
    run.act(|s, _| *s.sidebar_open = false);
}

#[test]
fn the_rail_has_one_tile_per_listed_chat_and_none_for_its_subchats() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.grouped_around(PARENT);
    assert!(run.read(|s| s.sidebar.lists.entries.iter().any(|entry| matches!(entry, super::list::Entry::Chat { depth: 1, .. }))));
    collapse(&mut run);
    let tiles = run.read(|s| super::rail::items(s));
    assert!(tiles.iter().all(|(row, _)| row.parent.is_none()), "no Subchat has a tile");
    assert!(!run.shown(&super::rail::tile_key(CHILD)));
    let parent = tiles.iter().find(|(row, _)| row.key == PARENT).expect("the parent's tile");
    assert!(parent.1.iter().any(|sub| sub.key == CHILD), "its Subchats are folded into it");
}

#[test]
fn resting_on_a_tile_opens_its_card_with_the_subchats_which_open_one() {
    let mut run = Run::new();
    run.apart(CHILD);
    collapse(&mut run);
    let (x, y) = run.at(&super::rail::tile_key(PARENT));
    run.rt.pointer_move(x, y);
    for _ in 0..10 {
        run.wait(0.1);
    }
    assert!(run.shown_text("Sub-Chats ·"), "the card lists the Subchats");
    run.press(&format!("rail/subchat/{CHILD}"));
    assert_eq!(run.read(|s| s.open.as_deref().map(str::to_owned)), Some(CHILD.to_owned()));
}

#[test]
fn a_tile_without_subchats_has_a_card_without_the_list() {
    let mut run = Run::new();
    collapse(&mut run);
    run.act(|s, _| super::rail::open_card(s, super::tests::PLAIN));
    run.settle();
    assert!(run.shown(&super::rail::card_key(super::tests::PLAIN)));
    assert!(!run.shown_text("Sub-Chats"));
}

#[test]
fn the_card_closes_when_the_pointer_leaves() {
    let mut run = Run::new();
    collapse(&mut run);
    let (x, y) = run.at(&super::rail::tile_key(super::tests::PLAIN));
    run.rt.pointer_move(x, y);
    run.wait(0.6);
    let card = super::rail::card_key(super::tests::PLAIN);
    assert!(run.shown(&card));
    run.rt.pointer_move(600.0, 500.0);
    run.wait(0.3);
    run.wait(0.3);
    assert!(!run.shown(&card));
}

#[test]
fn the_jump_keys_skip_subchats_on_the_rail() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.grouped_around(PARENT);
    collapse(&mut run);
    let tiles: Vec<String> = run.read(|s| super::rail::items(s).into_iter().map(|(row, _)| row.key).collect());
    run.act(|s, tx| s.run_command(crate::platform::commands::Command::JumpToChat(tiles.len() as u8 - 1), tx));
    assert_eq!(run.read(|s| s.open.as_deref().map(str::to_owned)), tiles.last().cloned());
}
