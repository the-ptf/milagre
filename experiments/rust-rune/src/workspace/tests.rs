use rune::{Env, Runtime};

use super::sidebar::{CLASSIC_HEIGHT, ROW_INSET};
use super::top_bar::BAR_END;
use super::*;
use crate::app::{State, WINDOW_SIZE};
use crate::logic::marks::ChatMark;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    change(&mut state);
    let mut rt = Runtime::new(state, view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

#[test]
fn the_fixture_fills_the_shell() {
    let rt = runtime(|_| {});
    let model = &rt.state.model;
    assert!(model.rows.len() > 20, "{} rows", model.rows.len());
    assert!(model.done > 0);
    assert!(!model.usage.is_empty());
    assert!(!model.chat.title.is_empty());
    assert!(!model.chat.items.is_empty());
    assert!(model.chat.details.iter().any(|d| d.title == "Environment"));
    assert!(model.rows.iter().any(|r| r.mark != ChatMark::Idle));
    assert_eq!(rt.state.open.as_deref(), Some(model.chat.key.as_str()));
}

#[test]
fn design_a_geometry() {
    let rt = runtime(|_| {});
    assert_eq!(rect(&rt, "top-row"), [0.0, 0.0, WINDOW_SIZE.0, TOP_ROW]);
    assert_eq!(rect(&rt, "sidebar"), [0.0, TOP_ROW, SIDEBAR_WIDTH, WINDOW_SIZE.1 - TOP_ROW]);
    let card = rect(&rt, "card");
    assert_eq!([card[0], card[1]], [SIDEBAR_WIDTH, TOP_ROW]);
    assert_eq!(card[0] + card[2], WINDOW_SIZE.0 - PANEL_WIDTH - CARD_GAP / 2.0);
    assert_eq!(card[1] + card[3], WINDOW_SIZE.1);
    let panel = rect(&rt, "panel");
    assert_eq!(panel[0] + panel[2], WINDOW_SIZE.0);
    let column = rect(&rt, "chat/column");
    assert_eq!(column[2], crate::theme::appearance::DEFAULT_COLUMN);
    assert!((column[0] + column[2] / 2.0 - (card[0] + card[2] / 2.0)).abs() < 1.0, "the column centres in the card");
}

#[test]
fn bar_buttons_centre_on_the_traffic_lights() {
    let rt = runtime(|_| {});
    for key in ["bar/sidebar", "bar/routines", "bar/link", "bar/search", "bar/new-chat"] {
        let r = rect(&rt, key);
        assert_eq!(r[1] + r[3] / 2.0, TOP_ROW_CENTRE, "{key}");
    }
    assert_eq!(rect(&rt, "bar/sidebar")[0], top_bar::BAR_LEFT);
    let new_chat = rect(&rt, "bar/new-chat");
    assert!(new_chat[0] + new_chat[2] <= SIDEBAR_WIDTH);
    let toggle = rect(&rt, "bar/panel");
    assert_eq!(toggle[0] + toggle[2], rect(&rt, "card")[0] + rect(&rt, "card")[2]);
}

#[test]
fn rows_sit_inset_in_the_sidebar() {
    let rt = runtime(|_| {});
    let first = rt.state.model.rows[0].key.clone();
    let r = rect(&rt, &first);
    assert_eq!([r[0], r[2], r[3]], [ROW_INSET, SIDEBAR_WIDTH - 2.0 * ROW_INSET, CLASSIC_HEIGHT]);
}

#[test]
fn the_sidebar_collapses_to_the_rail() {
    let mut rt = runtime(|_| {});
    let (x, y) = rt.find("bar/sidebar").expect("sidebar button");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    assert!(!rt.state.sidebar_open);
    assert_eq!(rect(&rt, "rail")[2], RAIL_WIDTH);
    assert_eq!(rect(&rt, "card")[0], RAIL_WIDTH);
    assert!(rt.presented("bar/new-chat").is_none());
    assert_eq!(rect(&rt, "bar/title")[0], BAR_END, "the title starts right after the bar buttons");
}

#[test]
fn the_panel_toggle_gives_the_card_the_width() {
    let mut rt = runtime(|_| {});
    let (x, y) = rt.find("bar/panel").expect("panel toggle");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    assert!(!rt.state.panel_open);
    assert!(rt.presented("panel").is_none());
    let card = rect(&rt, "card");
    assert_eq!(card[0] + card[2], WINDOW_SIZE.0 - CARD_GAP);
}

#[test]
fn a_drag_selects_across_messages() {
    let mut rt = runtime(|_| {});
    let texts: Vec<String> = rt
        .state
        .model
        .chat
        .items
        .iter()
        .enumerate()
        .filter(|(_, it)| !matches!(it, super::model::TranscriptItem::Activity { .. }))
        .map(|(i, _)| format!("chat/item/{i}"))
        .collect();
    let [.., from, to] = texts.as_slice() else { panic!("two messages") };
    let (a, b) = (rect(&rt, from), rect(&rt, to));
    rt.pointer_down(a[0] + 1.0, a[1] + 4.0);
    rt.frame(0.016);
    rt.pointer_move(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.016);
    rt.pointer_up(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.016);
    let selected = rt.selected_text().expect("a selection");
    assert!(selected.lines().filter(|l| !l.trim().is_empty()).count() >= 2, "{selected:?}");
}

#[test]
fn pressing_a_row_opens_it() {
    let mut rt = runtime(|_| {});
    let second = rt.state.model.rows[1].key.clone();
    let (x, y) = rt.find(&second).expect("second row");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    assert_eq!(rt.state.open.as_deref(), Some(second.as_str()));
}
