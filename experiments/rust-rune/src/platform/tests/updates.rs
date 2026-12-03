use super::TempDir;
use crate::platform::updates::{AppVersion, ChannelStore, ReleaseChannel, UpdateMachine, UpdateStatus, fixture_run};

#[test]
fn a_real_update_walks_every_state() {
    let run = fixture_run("0.2.0");
    let statuses: Vec<_> = run.iter().map(|state| state.status).collect();
    assert_eq!(
        statuses,
        [
            UpdateStatus::Idle,
            UpdateStatus::Checking,
            UpdateStatus::Downloading,
            UpdateStatus::Downloading,
            UpdateStatus::Downloading,
            UpdateStatus::Downloading,
            UpdateStatus::Downloaded,
            UpdateStatus::Installing,
        ]
    );
    assert_eq!(run[5].percent(), 90);
    assert_eq!(run[6].version.as_deref(), Some("0.2.0"));
}

#[test]
fn events_out_of_order_are_ignored() {
    let mut machine = UpdateMachine::default();
    machine.found("1.0.0");
    machine.downloaded();
    assert!(!machine.install());
    assert_eq!(machine.state().status, UpdateStatus::Idle);

    machine.check();
    machine.found("1.0.0");
    machine.progress(50.0);
    machine.progress(20.0);
    assert_eq!(machine.state().percent(), 50);
    machine.check();
    assert_eq!(machine.state().status, UpdateStatus::Downloading);
}

#[test]
fn a_failure_keeps_the_version_and_try_again_resumes() {
    let mut machine = UpdateMachine::default();
    machine.check();
    machine.found("1.0.0");
    machine.fail("network");
    assert!(machine.state().failed());
    assert_eq!(machine.state().version.as_deref(), Some("1.0.0"));
    machine.retry();
    assert_eq!(machine.state().status, UpdateStatus::Downloading);

    let mut checking = UpdateMachine::default();
    checking.check();
    checking.fail("offline");
    checking.retry();
    assert_eq!(checking.state().status, UpdateStatus::Checking);
}

#[test]
fn an_install_that_fails_stays_downloaded() {
    let mut machine = UpdateMachine::default();
    machine.check();
    machine.found("1.0.0");
    machine.downloaded();
    assert!(machine.install());
    machine.install_failed("busy");
    assert!(machine.state().ready());
    assert_eq!(machine.state().error.as_deref(), Some("busy"));
}

#[test]
fn the_auto_setting_survives_every_reset() {
    let mut machine = UpdateMachine::default();
    machine.set_auto(true);
    machine.check();
    machine.up_to_date();
    assert_eq!(machine.state().status, UpdateStatus::UpToDate);
    assert!(machine.state().auto);
    machine.unavailable();
    assert!(machine.state().auto);
    assert_eq!(machine.state().to_json()["status"], "unavailable");
}

#[test]
fn the_version_names_the_build() {
    let version = AppVersion { version: "0.0.1", build: Some("0b10316e") };
    assert_eq!(version.display(), "0.0.1 (0b10316e)");
    assert_eq!(AppVersion { build: None, ..version }.display(), "0.0.1");
    assert_eq!(AppVersion::current().version, env!("CARGO_PKG_VERSION"));
}

#[test]
fn the_release_channel_is_kept_and_checked() {
    let dir = TempDir::new("channel");
    let store = ChannelStore::new(dir.path().join("release-channel.json"));
    assert_eq!(store.get(), ReleaseChannel::Stable);
    assert_eq!(store.set("beta"), Ok(ReleaseChannel::Beta));
    assert_eq!(store.get(), ReleaseChannel::Beta);
    assert_eq!(store.set("nightly"), Err("Unknown release channel: nightly; one of stable, beta".into()));
    assert_eq!(store.get(), ReleaseChannel::Beta);
    std::fs::write(store.path(), "not json").expect("write");
    assert_eq!(store.get(), ReleaseChannel::Stable);
}

#[test]
fn check_for_updates_says_this_bundle_has_none() {
    let state = crate::app::State::fixture();
    let mut rt = rune::Runtime::new(state, crate::workspace::view, crate::app::WINDOW_SIZE, rune::Env::new(true, 2.0));
    rt.update(|s, tx| s.run_command(crate::platform::commands::Command::CheckForUpdates, tx));
    let mut status = None;
    rt.update(|s, _| status = Some(s.host.updates.state().status));
    assert_eq!(status, Some(UpdateStatus::Unavailable));
}
