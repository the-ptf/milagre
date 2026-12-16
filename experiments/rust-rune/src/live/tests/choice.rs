use std::path::PathBuf;

use crate::live::{Choice, bare_key};

#[test]
fn the_daemon_is_the_default_and_fixture_opts_out() {
    assert_eq!(Choice::from_vars(None, None, false), Choice::Daemon(None));
    assert_eq!(Choice::from_vars(Some("daemon"), Some("/tmp/p"), false), Choice::Daemon(Some(PathBuf::from("/tmp/p"))));
    assert_eq!(Choice::from_vars(Some("FIXTURE"), Some("/tmp/p"), false), Choice::Fixture);
    assert_eq!(Choice::from_vars(None, Some(""), false), Choice::Daemon(None));
}

#[test]
fn a_headless_run_reads_a_daemon_only_when_one_is_named() {
    assert_eq!(Choice::from_vars(None, None, true), Choice::Fixture);
    assert_eq!(Choice::from_vars(Some(""), Some(""), true), Choice::Fixture);
    assert_eq!(Choice::from_vars(Some("daemon"), None, true), Choice::Daemon(None));
    assert_eq!(Choice::from_vars(None, Some("/tmp/p"), true), Choice::Daemon(Some(PathBuf::from("/tmp/p"))));
}

#[test]
fn bare_keys_drop_only_their_own_computer() {
    assert_eq!(bare_key("box-1", "box-1|/work/app"), "/work/app");
    assert_eq!(bare_key("box-1", "/work/app"), "/work/app");
    assert_eq!(bare_key("box-1", "box-2|/work/app"), "box-2|/work/app");
    assert_eq!(bare_key("box", "box-1|/work/app"), "box-1|/work/app");
}
