use std::path::PathBuf;

use rune::{El, Env, Runtime, col, row, text};

use super::*;
use crate::theme::{Appearance, ColorMode, Look};
use crate::workspace::GUTTER;
use crate::workspace::layout::SIDEBAR_MIN_WIDTH;

/// The room `panelsToClose` measures: the window right of the sidebar card and its gutters.
fn room(window: f32) -> f32 {
    window - (GUTTER + SIDEBAR_MIN_WIDTH + GUTTER)
}

fn store(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("milagre-rune-dock-{}-{name}.json", std::process::id()))
}

#[test]
fn widths_keep_to_each_rule() {
    assert_eq!(PanelKind::Changes.rule().clamp(1000.0), 640.0);
    assert_eq!(PanelKind::Artifacts.rule().clamp(10.0), 440.0);
    assert_eq!(PanelKind::Browser.storage_key(), "milagre.panelWidth.browser");
}

#[test]
fn at_1440_two_panels_fit_and_a_third_closes_the_oldest() {
    let mut dock = Dock::new(None);
    dock.open(PanelKind::Changes, room(1440.0));
    dock.open(PanelKind::Simulator, room(1440.0));
    let widths = dock.widths(room(1440.0));
    assert_eq!(widths.iter().map(|(kind, _)| *kind).collect::<Vec<_>>(), vec![PanelKind::Simulator, PanelKind::Changes]);
    let chat = dock.chat_width(room(1440.0));
    assert!(chat >= MIN_CHAT_WIDTH, "{chat}");
    assert_eq!(chat + widths.iter().map(|(_, w)| w).sum::<f32>(), room(1440.0));
    let closed = dock.open(PanelKind::Browser, room(1440.0));
    assert_eq!(closed, vec![PanelKind::Changes]);
    assert_eq!(dock.open_panels(), vec![PanelKind::Browser, PanelKind::Simulator]);
}

#[test]
fn at_2560_all_four_fit() {
    let mut dock = Dock::new(None);
    for kind in [PanelKind::Changes, PanelKind::Simulator, PanelKind::Browser, PanelKind::Artifacts] {
        assert!(dock.open(kind, room(2560.0)).is_empty());
    }
    assert_eq!(dock.open_panels().len(), 4);
    assert_eq!(dock.chat_width(room(2560.0)), room(2560.0) - 1720.0);
}

#[test]
fn at_980_two_panels_stay_at_their_minimums() {
    let mut dock = Dock::new(None);
    dock.open(PanelKind::Changes, room(980.0));
    assert_eq!(dock.chat_width(room(980.0)), MIN_CHAT_WIDTH, "the Chat keeps 420 and the panel gives way");
    dock.open(PanelKind::Simulator, room(980.0));
    assert_eq!(dock.widths(room(980.0)), vec![(PanelKind::Simulator, 320.0), (PanelKind::Changes, 280.0)]);
    dock.open(PanelKind::Artifacts, room(980.0));
    assert_eq!(dock.open_panels(), vec![PanelKind::Artifacts, PanelKind::Simulator]);
}

#[test]
fn widths_persist_and_reset() {
    let path = store("persist");
    let mut dock = Dock::new(Some(path.clone()));
    dock.set_width(PanelKind::Changes, 401.4);
    let again = Dock::new(Some(path.clone()));
    assert_eq!(again.saved_width(PanelKind::Changes), 401.0);
    let json = std::fs::read_to_string(&path).expect("saved");
    assert!(json.contains("milagre.panelWidth.changes"), "{json}");
    dock.reset_width(PanelKind::Changes);
    assert_eq!(Dock::new(Some(path.clone())).saved_width(PanelKind::Changes), 320.0);
    let _ = std::fs::remove_file(path);
}

struct Window {
    dock: Dock,
}

fn dock(s: &mut Window) -> &mut Dock {
    &mut s.dock
}

fn look() -> Look {
    Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
}

const ROOM: f32 = 1136.0;

fn shell(s: &Window, _: &mut rune::Cx<Window>) -> El {
    let look = look();
    let chat = col().fill(look.t.page).child(text("Chat"));
    col().w_full().h_full().child(row().h(46.0).child(toggles(look, &s.dock, ROOM, dock))).child(row().w(ROOM).grow(1.0).child(view(
        look,
        &s.dock,
        ROOM,
        chat,
        |kind| text(kind.label()),
        dock,
    )))
}

fn runtime(path: &str) -> Runtime<Window> {
    let mut rt = Runtime::new(Window { dock: Dock::new(Some(store(path))) }, shell, (ROOM, 700.0), Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn click(rt: &mut Runtime<Window>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    rt.frame(0.016);
}

#[test]
fn toggles_open_and_close_panels() {
    let mut rt = runtime("toggles");
    click(&mut rt, "toggle/changes");
    assert!(rt.state.dock.is_open(PanelKind::Changes));
    let (rect, _) = rt.presented("dock/changes").expect("drawn");
    assert!((rect[2] - 320.0).abs() < 1.5, "{rect:?}");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Resize Changes") && tree.contains("Details"), "{tree}");
    click(&mut rt, "dock-tab/pr");
    assert_eq!(rt.state.dock.tab, DockTab::PullRequest);
    click(&mut rt, "dock/changes/close");
    assert!(!rt.state.dock.is_open(PanelKind::Changes));
    let _ = std::fs::remove_file(store("toggles"));
}

#[test]
fn dragging_the_edge_saves_the_width() {
    let mut rt = runtime("drag");
    click(&mut rt, "toggle/changes");
    let ([x, y, _, h], _) = rt.presented("dock/changes").expect("drawn");
    let (gx, gy) = (x - DIVIDER / 2.0, y + h / 2.0);
    rt.pointer_down(gx, gy);
    rt.pointer_move(gx - 40.0, gy);
    rt.frame(0.016);
    rt.pointer_up(gx - 40.0, gy);
    rt.frame(0.016);
    let saved = rt.state.dock.saved_width(PanelKind::Changes);
    assert!((saved - 360.0).abs() <= 2.0, "saved {saved}");
    assert!((Dock::new(Some(store("drag"))).saved_width(PanelKind::Changes) - saved).abs() < 0.5);
    let ([x, ..], _) = rt.presented("dock/changes").expect("drawn");
    for _ in 0..2 {
        rt.pointer_down(x - DIVIDER / 2.0, gy);
        rt.pointer_up(x - DIVIDER / 2.0, gy);
    }
    rt.frame(0.016);
    assert_eq!(rt.state.dock.saved_width(PanelKind::Changes), 320.0, "a double press resets it");
    let _ = std::fs::remove_file(store("drag"));
}
