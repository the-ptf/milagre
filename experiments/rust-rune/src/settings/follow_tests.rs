use super::follow::follow;
use super::nav::Section;
use crate::app::State;
use crate::data::FixtureSource;

#[test]
fn a_push_reads_the_page_showing_again_and_waits_for_a_page_that_isnt() {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    s.open_settings(Some(Section::Secrets));
    let reads = || fixture.settings_host().calls_of("secrets:status").len();
    let before = reads();
    assert!(!follow(&mut s), "nothing moved yet");
    fixture.recorder().push("secrets:changed");
    assert!(follow(&mut s));
    assert_eq!(reads(), before + 1);
    assert!(!follow(&mut s), "one push, one read");
    let connectors = fixture.settings_host().calls_of("connectors:list").len();
    fixture.recorder().push("connectors:changed");
    assert!(!follow(&mut s), "Connectors reads everything when it opens");
    assert_eq!(fixture.settings_host().calls_of("connectors:list").len(), connectors);
}
