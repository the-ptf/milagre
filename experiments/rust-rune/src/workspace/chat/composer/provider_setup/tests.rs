use serde_json::json;

use super::*;
use crate::data::FixtureSource;
use crate::test_support::{scene_window, window};

#[test]
fn the_card_words_are_main_words() {
    let view = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/components/composer/ProviderSetupBar.tsx"),
    )
    .expect("ProviderSetupBar.tsx");
    for words in ["Check again", "Set up account", "Installing…", "`Install ${cliName(provider)}`"] {
        assert!(view.contains(words), "{words}");
    }
}

#[test]
fn the_card_sits_above_the_whole_composer_and_goes_when_the_provider_is_ready() {
    let mut rt = scene_window(scenes::signed_out);
    let (_, card_y) = rt.find("composer/provider-setup").expect("the card");
    let (_, input_y) = rt.find(crate::workspace::chat::composer::INPUT).expect("the prompt");
    assert!(card_y < input_y);
    assert!(rt.find("composer/provider-setup/accounts").is_some());
    assert!(rt.find("composer/provider-setup/install").is_none(), "Claude's CLI isn't installed by Milagre");
    rt.update(|s, _| {
        s.settings_request("t", crate::data::LOCAL, "fixture:cli-status", json!([{ "claude": { "state": "ready" } }]), |_, _| {});
        s.provider_cli_read(0.0);
    });
    rt.frame(0.0);
    assert!(rt.find("composer/provider-setup").is_none());
}

#[test]
fn a_new_chat_shows_the_card_above_its_pickers_and_installs_from_it() {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    scenes::missing_new_chat(&mut state);
    let mut rt = window(state);
    let (_, card_y) = rt.find("composer/provider-setup").expect("the card");
    let (_, chips_y) = rt.find("new-chat/chips").expect("the pickers");
    assert!(card_y < chips_y);
    let (x, y) = rt.find("composer/provider-setup/install").expect("Install Antigravity");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
    let asked: Vec<_> = fixture.settings_host().calls_of("agent:update-cli").into_iter().map(|call| call.args).collect();
    assert_eq!(asked, [json!(["antigravity", null])]);
    assert!(rt.find("composer/provider-setup").is_none(), "installed: the CLI is ready");
}

#[test]
fn check_again_reads_the_status_for_the_chats_computer_and_project() {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    state.provider_setup_check_again(0.0);
    let calls = fixture.settings_host().calls_of("agent:cli-status");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].args.as_array().map(Vec::len), Some(1));
}

#[test]
fn a_read_stays_for_a_minute_and_the_accounts_changing_clears_it() {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    assert!(!follow(&mut state, 0.0));
    assert_eq!(fixture.settings_host().calls_of("agent:cli-status").len(), 1);
    assert!(!follow(&mut state, 10.0), "the same target isn't read again");
    assert_eq!(fixture.settings_host().calls_of("agent:cli-status").len(), 1);
    fixture.recorder().push_with(ACCOUNTS, json!(null));
    follow(&mut state, 20.0);
    assert_eq!(fixture.settings_host().calls_of("agent:cli-status").len(), 2);
}
