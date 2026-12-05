//! What the app gives back of its memory. Rune frees the renderer's spare targets and its own caches once the window
//! has drawn nothing for 10 s or can't be seen, then calls `App::on_rest` ([`rest`]) for the app's caches of what
//! isn't on screen. A window with a spinner turning never rests, so the same sweep runs every 30 s from the poll while
//! it draws, without building the view (OpenCode's `shell/memory_reclaim.rs`).

use rune::Tx;

use crate::app::State;

/// How often the sweep runs while the window keeps drawing.
pub const SWEEP_EVERY: f64 = 30.0;

/// When the next sweep runs.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Sweep {
    /// The window rested and swept: the next frame it draws arms the next sweep.
    #[default]
    Rested,
    Due(f64),
}

/// The poll at `clock`: sweeps once one is due. Nothing on screen changes, so it never asks for a build.
pub fn poll(s: &mut State, clock: f64) {
    match s.sweep {
        Sweep::Due(due) if clock < due => {}
        Sweep::Due(_) => {
            sweep(s);
            s.sweep = Sweep::Due(clock + SWEEP_EVERY);
        }
        Sweep::Rested => s.sweep = Sweep::Due(clock + SWEEP_EVERY),
    }
}

/// `App::on_rest`: the sweep, the parses of what isn't drawn, and the heap's free pages back to the system.
pub fn rest(s: &mut State, _: &mut Tx) -> bool {
    sweep(s);
    crate::genui::forget_parses();
    s.sweep = Sweep::Rested;
    relieve_heap();
    false
}

fn sweep(s: &State) {
    crate::workspace::chat::transcript::images::sweep(s);
}

#[cfg(target_os = "macos")]
fn relieve_heap() {
    unsafe extern "C" {
        fn malloc_zone_pressure_relief(zone: *mut std::ffi::c_void, goal: usize) -> usize;
    }
    unsafe {
        malloc_zone_pressure_relief(std::ptr::null_mut(), 0);
    }
}

#[cfg(not(target_os = "macos"))]
fn relieve_heap() {}

#[cfg(test)]
mod tests {
    use rune::{Env, Runtime};

    use super::*;
    use crate::app::WINDOW_SIZE;
    use crate::workspace::chat::transcript::images;

    #[test]
    fn a_sweep_runs_every_thirty_seconds_of_drawing_and_starts_over_after_a_rest() {
        let mut s = State::fixture();
        images::pixels("not in this Chat");
        poll(&mut s, 5.0);
        assert_eq!(s.sweep, Sweep::Due(5.0 + SWEEP_EVERY), "the first frame arms it");
        poll(&mut s, 30.0);
        assert!(images::kept().contains(&"not in this Chat".to_owned()), "not due yet");
        poll(&mut s, 35.0);
        assert!(!images::kept().contains(&"not in this Chat".to_owned()), "an image no Chat shows went");
        assert_eq!(s.sweep, Sweep::Due(35.0 + SWEEP_EVERY));
        let mut rt = Runtime::new(s, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
        rt.frame(0.0);
        let stale = rt.update_if(rest);
        assert!(!stale, "nothing on screen changes");
        assert_eq!(rt.state.sweep, Sweep::Rested);
    }

    #[test]
    fn the_open_chats_images_stay_through_a_sweep() {
        let mut s = State::fixture();
        let shown: Vec<String> =
            s.model.chat.thread.messages.iter().flat_map(|message| message.images.iter().map(|image| image.name.to_string())).collect();
        assert!(!shown.is_empty(), "the fixture's Chat shows images");
        for name in &shown {
            images::pixels(name);
        }
        s.sweep = Sweep::Due(0.0);
        poll(&mut s, 1.0);
        let kept = images::kept();
        assert!(shown.iter().all(|name| kept.contains(name)), "{shown:?} kept as {kept:?}");
    }

    #[test]
    fn a_sweep_builds_nothing() {
        let mut state = State::fixture();
        state.sweep = Sweep::Due(5.0);
        let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
        rt.poll = crate::app::spec().poll;
        rt.frame(0.0);
        rt.update(|s, _| s.open_settings(None));
        rt.frame(0.016);
        rt.frame(1.0);
        images::pixels("not in this Chat");
        let rebuilds = rt.stats.rebuilds;
        for _ in 0..7 {
            rt.frame(1.0);
        }
        assert!(!images::kept().contains(&"not in this Chat".to_owned()), "the sweep ran");
        assert!(matches!(rt.state.sweep, Sweep::Due(due) if due > SWEEP_EVERY), "the next one armed: {:?}", rt.state.sweep);
        assert_eq!(rt.stats.rebuilds, rebuilds, "from the poll, without a build");
    }
}
