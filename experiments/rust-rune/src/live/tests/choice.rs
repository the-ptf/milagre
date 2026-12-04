use std::path::PathBuf;

use crate::live::{Choice, bare_key};

#[test]
fn the_daemon_is_the_default_and_fixture_opts_out() {
    assert_eq!(Choice::from_vars(None, None), Choice::Daemon(None));
    assert_eq!(Choice::from_vars(Some("daemon"), Some("/tmp/p")), Choice::Daemon(Some(PathBuf::from("/tmp/p"))));
    assert_eq!(Choice::from_vars(Some("FIXTURE"), Some("/tmp/p")), Choice::Fixture);
    assert_eq!(Choice::from_vars(None, Some("")), Choice::Daemon(None));
}

#[test]
fn bare_keys_drop_only_their_own_computer() {
    assert_eq!(bare_key("box-1", "box-1|/work/app"), "/work/app");
    assert_eq!(bare_key("box-1", "/work/app"), "/work/app");
    assert_eq!(bare_key("box-1", "box-2|/work/app"), "box-2|/work/app");
    assert_eq!(bare_key("box", "box-1|/work/app"), "box-1|/work/app");
}
