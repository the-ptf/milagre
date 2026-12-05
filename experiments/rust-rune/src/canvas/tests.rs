use rune::{Env, Key, KeyEvent, Mods, Runtime, Tx};

use super::scenes;
use crate::app::{State, WINDOW_SIZE};
use crate::data::canvas_fixture::{NEGOTIATION_LINK, PAIRING, SHARED_LINK};
use crate::data::link_scope;
use crate::logic::canvas::CanvasFilter;
use crate::logic::canvas::layout::Side;
use crate::platform::commands::Command;
use crate::workspace::sidebar_right;

fn runtime(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    state.canvas.clock = Some(crate::data::fixture::NOW);
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt.frame(0.1);
    rt
}

thread_local! {
    static CLOCK: std::cell::Cell<f64> = const { std::cell::Cell::new(1.0) };
}

/// The next frame, a second after the last.
fn tick(rt: &mut Runtime<State>) {
    let at = CLOCK.with(|clock| {
        clock.set(clock.get() + 1.0);
        clock.get()
    });
    rt.frame(at);
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    tick(rt);
}

fn escape(rt: &mut Runtime<State>) -> bool {
    let handled = std::rc::Rc::new(std::cell::Cell::new(false));
    let seen = handled.clone();
    rt.update(move |s, tx| seen.set(super::escape_key(s, &KeyEvent { key: Key::Escape, mods: Mods::default() }, tx)));
    tick(rt);
    handled.get()
}

/// Where a canvas point shows in the window.
fn screen(rt: &Runtime<State>, point: [f32; 2]) -> (f32, f32) {
    let view = rt.state.canvas_view();
    (sidebar_right(&rt.state) + view.x + point[0] * view.zoom, view.y + point[1] * view.zoom)
}

fn on_screen(rt: &Runtime<State>, (x, y): (f32, f32)) -> bool {
    x > sidebar_right(&rt.state) + 8.0 && x < WINDOW_SIZE.0 - 8.0 && y > 60.0 && y < WINDOW_SIZE.1 - 80.0
}

fn drag(rt: &mut Runtime<State>, from: (f32, f32), to: (f32, f32)) {
    rt.pointer_move(from.0, from.1);
    tick(rt);
    rt.pointer_down(from.0, from.1);
    tick(rt);
    for step in 1..=6 {
        let k = step as f32 / 6.0;
        rt.pointer_move(from.0 + (to.0 - from.0) * k, from.1 + (to.1 - from.1) * k);
        tick(rt);
    }
    rt.pointer_up(to.0, to.1);
    tick(rt);
}

#[test]
fn the_canvas_button_opens_the_canvas_in_place_of_the_chat_and_takes_it_back() {
    let mut rt = runtime(|_| {});
    assert!(rt.find("canvas").is_none());
    press(&mut rt, "corner/canvas");
    assert!(rt.state.canvas.open);
    assert!(rt.find("canvas").is_some());
    assert!(rt.find("main/chat").is_none());
    assert!(rt.find("corner/details").is_none(), "only Canvas shows in the corner");
    assert!(rt.find("canvas/bar").is_some());
    assert!(rt.find("canvas/zoom-bar").is_some());
    press(&mut rt, "corner/canvas");
    assert!(!rt.state.canvas.open);
    assert!(rt.find("main/chat").is_some());
}

#[test]
fn back_and_escape_leave_the_canvas() {
    let mut rt = runtime(scenes::canvas);
    press(&mut rt, "canvas/back");
    assert!(!rt.state.canvas.open);
    rt.update(|s, _| s.open_canvas());
    tick(&mut rt);
    assert!(escape(&mut rt));
    assert!(!rt.state.canvas.open);
    assert!(!escape(&mut rt), "Escape belongs to others once the canvas is closed");
}

#[test]
fn the_open_canvas_command_is_bound_to_command_shift_l() {
    assert_eq!(Command::from_id("canvas.open"), Some(Command::OpenCanvas));
    let entry = crate::logic::keybindings::catalog::KEYBINDING_COMMANDS.iter().find(|command| command.id == "canvas.open").expect("listed");
    assert_eq!(entry.defaults, &["mod+shift+l"]);
    let mut rt = runtime(|_| {});
    rt.state.run_command(Command::OpenCanvas, &mut Tx::default());
    assert!(rt.state.canvas.open);
}

#[test]
fn the_filter_keeps_the_cards_that_need_you() {
    let mut rt = runtime(scenes::canvas);
    let counts = rt.state.canvas_model().expect("model").counts;
    assert!(counts[1] > 0 && counts[1] < counts[0]);
    press(&mut rt, "canvas/filter/1");
    assert_eq!(rt.state.canvas.filter, CanvasFilter::NeedsYou);
    let model = rt.state.canvas_model().expect("model");
    let lit = model.graph.sections.iter().flat_map(|section| &section.cards).filter(|card| !card.dimmed).count();
    assert!(lit > 0);
    assert!(model.graph.sections.iter().flat_map(|section| &section.cards).any(|card| card.dimmed));
}

#[test]
fn a_press_on_a_line_selects_its_link_and_remove_link_deletes_it() {
    let mut rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let sections: Vec<_> =
        model.graph.nodes().into_iter().filter(|(id, _)| model.graph.section(id).is_some()).map(|(_, rect)| rect).collect();
    let point = model
        .edges
        .iter()
        .filter(|edge| edge.id == NEGOTIATION_LINK)
        .flat_map(|edge| edge.points.windows(2).map(|pair| [(pair[0][0] + pair[1][0]) / 2.0, (pair[0][1] + pair[1][1]) / 2.0]))
        .find(|p| {
            !sections.iter().any(|rect| p[0] >= rect.x && p[0] <= rect.x + rect.w && p[1] >= rect.y && p[1] <= rect.y + rect.h)
                && on_screen(&rt, screen(&rt, *p))
        })
        .expect("a stretch of the line outside every section");
    assert_eq!(model.link_at(point).map(|edge| edge.id.as_str()), Some(NEGOTIATION_LINK));
    let (x, y) = screen(&rt, point);
    rt.pointer_down(x, y);
    tick(&mut rt);
    rt.pointer_up(x, y);
    tick(&mut rt);
    assert_eq!(rt.state.canvas.selected.as_deref(), Some(NEGOTIATION_LINK));
    assert!(rt.find("canvas/remove-link").is_some());
    assert!(rt.find("canvas/chat-mode").is_some(), "both ends are Worktrees");
    let before = rt.state.canvas.links().len();
    press(&mut rt, "canvas/remove-link");
    assert_eq!(rt.state.canvas.links().len(), before - 1);
    assert!(rt.state.canvas.link(NEGOTIATION_LINK).is_none());
    assert_eq!(rt.state.canvas.selected, None);
}

#[test]
fn a_press_on_the_background_clears_the_selection() {
    let mut rt = runtime(scenes::selected);
    let model = rt.state.canvas_model().expect("model");
    let bounds = model.graph.bounds().expect("bounds");
    let (x, y) = screen(&rt, [bounds.x + bounds.w + 60.0, bounds.y + 40.0]);
    let (x, y) = (x.min(WINDOW_SIZE.0 - 20.0), y.max(70.0));
    rt.pointer_down(x, y);
    tick(&mut rt);
    rt.pointer_up(x, y);
    tick(&mut rt);
    assert_eq!(rt.state.canvas.selected, None);
}

#[test]
fn dragging_between_two_handles_draws_a_link() {
    let mut rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let linked = |s: &State, a: &str, b: &str| {
        s.canvas.links().iter().any(|link| {
            let (x, y) = (crate::logic::canvas::layout::end_node_id(&link.a), crate::logic::canvas::layout::end_node_id(&link.b));
            (x == a && y == b) || (x == b && y == a)
        })
    };
    let cards: Vec<String> = model
        .graph
        .sections
        .iter()
        .flat_map(|section| &section.cards)
        .map(|card| card.id.clone())
        .filter(|id| {
            [Side::Left, Side::Right]
                .into_iter()
                .all(|side| model.graph.handle(id, side).is_some_and(|point| on_screen(&rt, screen(&rt, point))))
        })
        .collect();
    let (from, to) = cards
        .iter()
        .flat_map(|a| cards.iter().map(move |b| (a, b)))
        .find(|(a, b)| {
            a != b && !linked(&rt.state, a, b) && model.graph.card(a).map(|c| c.0.id.clone()) != model.graph.card(b).map(|c| c.0.id.clone())
        })
        .map(|(a, b)| (a.clone(), b.clone()))
        .expect("two unlinked cards in different sections");
    let start = rt.find(&format!("canvas/handle/{from}/right")).expect("source handle");
    let end = rt.find(&format!("canvas/handle/{to}/left")).expect("target handle");
    let before = rt.state.canvas.links().len();
    rt.pointer_move(start.0 - 20.0, start.1);
    tick(&mut rt);
    assert_eq!(rt.state.canvas.hovered.as_deref(), Some(from.as_str()), "the pointer on the card shows its handles");
    drag(&mut rt, start, end);
    assert_eq!(rt.state.canvas.connecting, None);
    assert_eq!(rt.state.canvas.links().len(), before + 1, "the Link was added");
    assert!(linked(&rt.state, &from, &to));
}

#[test]
fn a_drag_that_ends_away_from_every_handle_draws_nothing() {
    let mut rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let (id, _) = model
        .graph
        .nodes()
        .into_iter()
        .find(|(id, _)| model.graph.handle(id, Side::Right).is_some_and(|point| on_screen(&rt, screen(&rt, point))))
        .expect("a node on screen");
    let start = rt.find(&format!("canvas/handle/{id}/right")).expect("handle");
    let before = rt.state.canvas.links().len();
    drag(&mut rt, start, (start.0 + 6.0, start.1 + 30.0));
    assert_eq!(rt.state.canvas.links().len(), before);
}

#[test]
fn snapping_finds_the_nearest_handle_within_reach_on_another_node() {
    let rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let nodes = model.graph.nodes();
    let (a, b) = (&nodes[1].0, &nodes[2].0);
    let target = model.graph.handle(b, Side::Left).expect("handle");
    assert_eq!(rt.state.canvas_snap(a, [target[0] + 12.0, target[1] - 9.0]).as_deref(), Some(b.as_str()));
    assert_eq!(rt.state.canvas_snap(a, [target[0] + 30.0, target[1]]), None);
    let own = model.graph.handle(a, Side::Right).expect("handle");
    assert_ne!(rt.state.canvas_snap(a, own).as_deref(), Some(a.as_str()), "never its own node");
}

#[test]
fn dragging_a_card_moves_it_and_saves_its_place() {
    let mut rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let (section, card) = model
        .graph
        .sections
        .iter()
        .flat_map(|section| section.cards.iter().map(move |card| (section, card)))
        .find(|(section, card)| on_screen(&rt, screen(&rt, [section.x + card.x + 60.0, section.y + card.y + 8.0])))
        .expect("a card on screen");
    let (id, path, x, y) = (card.id.clone(), card.worktree.path.clone(), card.x, card.y);
    let from = screen(&rt, [section.x + card.x + 60.0, section.y + card.y + 6.0]);
    let zoom = rt.state.canvas_view().zoom;
    drag(&mut rt, from, (from.0 + 40.0 * zoom, from.1 + 30.0 * zoom));
    let moved = rt.state.canvas.moved.get(&id).copied().expect("moved this session");
    assert!((moved.x - (x as f64 + 40.0)).abs() < 1.5 && (moved.y - (y as f64 + 30.0)).abs() < 1.5, "{moved:?}");
    rt.state.canvas_refresh();
    let snapshot = rt.state.canvas.snapshot.ok().expect("snapshot");
    let saved = snapshot.worktree_position(&card_project(&rt, &id), &path).expect("saved");
    assert_eq!(saved, moved);
}

fn card_project(rt: &Runtime<State>, id: &str) -> String {
    rt.state.canvas_model().and_then(|model| model.graph.card(id).map(|(_, card)| card.project_id.clone())).expect("card")
}

#[test]
fn chat_mode_switches_a_shared_link_to_separate_chats() {
    let mut rt = runtime(scenes::canvas);
    rt.update(|s, _| s.canvas_select(Some(SHARED_LINK.to_owned())));
    tick(&mut rt);
    press(&mut rt, "canvas/chat-mode");
    assert!(rt.find("canvas/mode").is_some());
    assert!(rt.find("canvas/mode/shared").is_none(), "already shared");
    assert!(escape(&mut rt), "Escape closes the dialog first");
    assert!(rt.state.canvas.mode.is_none() && rt.state.canvas.open);
    tick(&mut rt);
    press(&mut rt, "canvas/chat-mode");
    press(&mut rt, "canvas/mode/separate");
    assert!(rt.state.canvas.mode.is_none());
    assert!(rt.state.canvas.link(SHARED_LINK).expect("link").shared_chat.is_none());
}

#[test]
fn the_shared_conversation_on_a_card_opens_its_link_workspace() {
    let mut rt = runtime(scenes::canvas);
    let key = format!("canvas/chat/{}#1", link_scope(PAIRING));
    assert!(rt.find(&key).is_some());
    press(&mut rt, &key);
    assert!(!rt.state.canvas.open);
    assert!(rt.state.link_shown());
    assert_eq!(rt.state.model.info.project, "Pairing");
}

#[test]
fn a_sections_new_chat_opens_the_tray_on_its_project() {
    let mut rt = runtime(scenes::canvas);
    let model = rt.state.canvas_model().expect("model");
    let section = model.graph.sections.iter().find(|section| section.name.as_ref() == "site").expect("site");
    press(&mut rt, &format!("canvas/section/{}/new-chat", section.id));
    assert!(!rt.state.canvas.open);
    let tray = rt.state.composer.new_chat.as_ref().expect("the tray");
    assert_eq!(tray.projects[tray.project].path.as_ref(), section.path.as_ref());
}

#[test]
fn the_zoom_bar_zooms_between_the_limits_and_fits() {
    let mut rt = runtime(scenes::canvas);
    press(&mut rt, "canvas/zoom");
    assert!((rt.state.canvas_view().zoom - 1.0).abs() < 1e-4);
    for _ in 0..4 {
        press(&mut rt, "canvas/zoom-in");
    }
    assert!((rt.state.canvas_view().zoom - super::ZOOM_MAX).abs() < 1e-4);
    press(&mut rt, "canvas/fit");
    assert!(rt.state.canvas_view().zoom <= 1.0);
}

#[test]
fn the_canvas_rereads_its_snapshot_every_minute_while_open() {
    let mut rt = runtime(scenes::canvas);
    assert!(rt.state.timers.pending("canvas/refresh"));
    press(&mut rt, "canvas/back");
    assert!(!rt.state.timers.pending("canvas/refresh"));
}

#[test]
fn a_links_push_reads_the_links_again_for_the_sidebar() {
    let fixture = crate::data::FixtureSource::new();
    let mut rt = Runtime::new(State::on_fixture(fixture.clone()), crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, tx| {
        super::poll(s, 0.0, tx);
        s.sidebar.data.links.clear();
    });
    fixture.recorder().push("canvas:links-changed");
    rt.update(|s, tx| {
        super::poll(s, 0.0, tx);
    });
    assert!(!rt.state.sidebar.data.links.is_empty());
}

#[test]
fn the_canvas_chrome_keeps_off_the_corner_button_and_the_cards() {
    for width in [1100.0, 1240.0, 1440.0] {
        let mut state = State::fixture();
        state.window_resized([width, WINDOW_SIZE.1]);
        scenes::canvas(&mut state);
        let mut rt = Runtime::new(state, crate::workspace::view, (width, WINDOW_SIZE.1), Env::new(true, 2.0));
        rt.frame(0.0);
        tick(&mut rt);
        tick(&mut rt);
        let rect = |key: &str| rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0;
        let filter = rect("canvas/filter");
        let corner = rect("corner/canvas");
        assert!(filter[0] + filter[2] <= corner[0] + 0.5, "at {width}: the filter {filter:?} runs under the corner button {corner:?}");
        let bar = rect("canvas/zoom-bar");
        let cards: Vec<[f32; 4]> = rt
            .elements()
            .into_iter()
            .filter_map(|e| e.key.filter(|key| key.starts_with("canvas/card/")))
            .filter_map(|key| rt.presented(&key).map(|shown| shown.0))
            .filter(|card| card[1] < bar[1] + bar[3] && card[1] + card[3] > bar[1] && card[0] + card[2] > 0.0)
            .collect();
        for card in cards {
            assert!(card[0] >= bar[0] + bar[2], "at {width}: a card {card:?} sits under the zoom bar {bar:?}");
        }
    }
}
