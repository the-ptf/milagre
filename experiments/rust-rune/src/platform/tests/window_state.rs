use rune::WindowPlacement;

use super::TempDir;
use crate::app::MIN_WINDOW;
use crate::platform::window_state::{Mode, SavedWindow, WindowStateFile};

const DISPLAY: ((i32, i32), (u32, u32)) = ((0, 0), (3024, 1964));

fn saved() -> SavedWindow {
    SavedWindow { position: (200, 120), size: (2880, 1800), scale: 2.0, mode: Mode::Windowed, sidebar_collapsed: true }
}

#[test]
fn it_round_trips_through_the_file() {
    let dir = TempDir::new("window-state");
    let file = WindowStateFile::new(dir.path().join("window-state.json"));
    assert_eq!(file.load(), None);
    file.save(&saved()).expect("save");
    assert_eq!(file.load(), Some(saved()));
    let maximized = SavedWindow { mode: Mode::Maximized, ..saved() };
    file.save(&maximized).expect("save");
    assert_eq!(file.load(), Some(maximized));
}

#[test]
fn a_broken_file_restores_nothing() {
    assert_eq!(SavedWindow::parse("{"), None);
    assert_eq!(SavedWindow::parse(r#"{"x": 1, "y": 2, "width": 0, "height": 10}"#), None);
    let defaults = SavedWindow::parse(r#"{"x": -10, "y": 2, "width": 900, "height": 700}"#).expect("parse");
    assert_eq!(defaults.scale, 1.0);
    assert_eq!(defaults.mode, Mode::Windowed);
    assert!(!defaults.sidebar_collapsed);
}

#[test]
fn the_restored_frame_is_the_one_before_maximizing() {
    let placement = WindowPlacement {
        position: (0, 0),
        content_size: (3024, 1900),
        scale: 2.0,
        maximized: true,
        restore: Some(((200, 120), (2880, 1800))),
        ..WindowPlacement::default()
    };
    let saved = SavedWindow::from_placement(&placement, false);
    assert_eq!(saved.mode, Mode::Maximized);
    assert_eq!((saved.position, saved.size), ((200, 120), (2880, 1800)));
    let reopened = saved.placement();
    assert!(reopened.maximized && !reopened.full_screen);
    assert_eq!(reopened.content_size, (2880, 1800));
}

#[test]
fn a_frame_off_every_display_or_too_small_isnt_restored() {
    assert!(saved().restorable(&[DISPLAY], MIN_WINDOW).is_some());
    let gone = SavedWindow { position: (5000, 5000), ..saved() };
    assert!(gone.restorable(&[DISPLAY], MIN_WINDOW).is_none());
    let edge = SavedWindow { position: (3024 - 150, 100), ..saved() };
    assert!(edge.restorable(&[DISPLAY], MIN_WINDOW).is_none());
    let reachable = SavedWindow { position: (3024 - 250, 100), ..saved() };
    assert!(reachable.restorable(&[DISPLAY], MIN_WINDOW).is_some());
    let tiny = SavedWindow { size: (800, 600), ..saved() };
    assert!(!tiny.fits(MIN_WINDOW));
    assert!(tiny.restorable(&[DISPLAY], MIN_WINDOW).is_none());
    let second = ((3024, 0), (5120, 2880));
    let on_second = SavedWindow { position: (4000, 200), ..saved() };
    assert!(on_second.restorable(&[DISPLAY], MIN_WINDOW).is_none());
    assert!(on_second.restorable(&[DISPLAY, second], MIN_WINDOW).is_some());
}
