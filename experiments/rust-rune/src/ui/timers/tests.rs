use rune::{Cx, El, Env, Runtime, Tx, text};

use super::{Timers, poll};

#[derive(Default)]
struct Clock {
    timers: Timers<Clock>,
    log: Vec<&'static str>,
    ticks: u32,
}

fn timers(s: &mut Clock) -> &mut Timers<Clock> {
    &mut s.timers
}

fn view(s: &Clock, _: &mut Cx<Clock>) -> El {
    text(s.log.join(","))
}

fn runtime() -> Runtime<Clock> {
    let mut rt = Runtime::new(Clock::default(), view, (200.0, 100.0), Env::new(true, 1.0));
    rt.poll = Some(|s: &mut Clock, clock: f64, tx: &mut Tx| poll(s, timers, clock, tx));
    rt.frame(0.0);
    rt
}

#[test]
fn a_timer_fires_once_at_its_deadline_and_the_window_sleeps_after() {
    let mut rt = runtime();
    assert_eq!(rt.wake_deadline(), None, "nothing armed asks for no wake");
    rt.state.timers.after("a", 2.0, |s| s.log.push("a"));
    rt.frame(0.0);
    assert_eq!(rt.wake_deadline(), Some(2.0));
    rt.frame(1.9);
    assert!(rt.state.log.is_empty());
    rt.frame(0.2);
    assert_eq!(rt.state.log, ["a"]);
    rt.frame(5.0);
    assert_eq!(rt.state.log, ["a"]);
    assert_eq!(rt.wake_deadline(), None);
}

#[test]
fn arming_a_key_again_pushes_it_back_as_a_debounce() {
    let mut rt = runtime();
    rt.state.timers.after("save", 0.6, |s| s.log.push("save"));
    rt.frame(0.4);
    rt.state.timers.after("save", 0.6, |s| s.log.push("save"));
    rt.frame(0.4);
    assert!(rt.state.log.is_empty(), "the second keystroke restarted the wait");
    rt.frame(0.3);
    assert_eq!(rt.state.log, ["save"]);
}

#[test]
fn a_ticking_timer_repeats_keeps_its_schedule_when_armed_again_and_stops_when_asked() {
    let mut rt = runtime();
    let tick = |s: &mut Clock| {
        s.ticks += 1;
        s.ticks < 3
    };
    rt.state.timers.every("tick", 1.0, tick);
    rt.frame(0.5);
    rt.state.timers.every("tick", 1.0, tick);
    rt.frame(0.6);
    assert_eq!(rt.state.ticks, 1, "arming the same period again kept the first deadline");
    rt.frame(1.0);
    rt.frame(1.0);
    assert_eq!(rt.state.ticks, 3);
    assert!(!rt.state.timers.pending("tick"), "a tick that returns false stops");
    rt.frame(5.0);
    assert_eq!(rt.state.ticks, 3);
}

#[test]
fn cancelling_by_key_or_prefix_drops_the_timer() {
    let mut rt = runtime();
    rt.state.timers.after("page/a", 1.0, |s| s.log.push("a"));
    rt.state.timers.after("page/b", 1.0, |s| s.log.push("b"));
    rt.state.timers.after("other", 1.0, |s| s.log.push("other"));
    rt.state.timers.cancel("other");
    rt.state.timers.cancel_prefix("page/");
    rt.frame(2.0);
    assert!(rt.state.log.is_empty());
}

#[test]
fn due_timers_fire_in_deadline_order() {
    let mut rt = runtime();
    rt.state.timers.after("late", 2.0, |s| s.log.push("late"));
    rt.state.timers.after("early", 1.0, |s| s.log.push("early"));
    rt.frame(3.0);
    assert_eq!(rt.state.log, ["early", "late"]);
}
