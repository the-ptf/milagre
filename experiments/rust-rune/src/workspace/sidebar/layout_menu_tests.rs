use super::layout_menu::LAYOUT_MENU;
use super::tests::Run;
use crate::logic::lists::chat_display::{CHAT_LIST_MODES, CHAT_LIST_TITLE};

fn right_click_empty(run: &mut Run) {
    let footer = run.rt.presented("sidebar/footer").expect("the footer").0;
    let (x, y) = (footer[0] + footer[2] * 0.62, footer[1] + footer[3] * 0.5);
    run.rt.secondary_down(x, y);
    run.rt.secondary_up(x, y);
    run.settle();
}

#[test]
fn a_right_click_on_empty_space_offers_the_layouts_and_orders_with_the_current_ones_ticked() {
    let mut run = Run::new();
    right_click_empty(&mut run);
    assert!(run.shown_text(CHAT_LIST_TITLE));
    for (_, label, _) in CHAT_LIST_MODES {
        assert!(run.shown_text(label), "{label}");
    }
    for label in ["Chat order", "Newest Chat first", "Latest message first"] {
        assert!(run.shown_text(label), "{label}");
    }
    assert!(run.shown("layout/list") && run.shown("order/created"));
}

#[test]
fn picking_a_layout_saves_the_setting_and_regroups_the_list() {
    let mut run = Run::new();
    assert!(run.read(|s| s.sidebar.lists.entries.iter().all(|entry| entry.group().is_none())));
    right_click_empty(&mut run);
    run.press("layout/grouped");
    assert_eq!(run.read(|s| s.settings.store.chat_list.clone()), "grouped");
    assert!(run.read(|s| s.sidebar.lists.entries.iter().any(|entry| entry.group().is_some())));
    assert!(!run.shown(LAYOUT_MENU));
}

#[test]
fn picking_an_order_saves_the_setting() {
    let mut run = Run::new();
    right_click_empty(&mut run);
    run.press("order/recent");
    assert_eq!(run.read(|s| s.settings.store.chat_order.clone()), "recent");
}

#[test]
fn a_right_click_on_a_row_still_opens_the_rows_menu() {
    let mut run = Run::new();
    run.open_menu(super::tests::PLAIN);
    assert!(run.shown("menu/pin") || run.shown("menu/rename"));
    assert!(!run.shown("layout/list"));
}
