use std::time::{Duration, Instant};

use crate::live::Live;

#[test]
fn starting_returns_before_the_sync_and_the_store_fills_in_behind_it() {
    let profile = std::env::temp_dir().join(format!("rune-boot-{}-no-daemon", std::process::id()));
    let live = Live::start(Some(profile));
    let deadline = Instant::now() + Duration::from_secs(20);
    while live.store.read(|reducer| reducer.booting()) {
        assert!(Instant::now() < deadline, "the sync never answered");
        std::thread::yield_now();
    }
    assert!(live.store.read(|reducer| reducer.notice.is_some()), "no daemon there: the window says so");
    live.stop();
}
