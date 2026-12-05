use rune::{Key, KeyEvent, Mods, Runtime};

use super::provider::{Channel, Pill, Progress, ProviderUpdate, Status, download_percent, installed_line, progress_line, update_pill};
use super::scenes::{self, VERSION};
use super::{Mode, NOTICE_SECONDS, update};
use crate::app::State;
use crate::platform::updates::UpdateStatus;
use crate::test_support::app_window as runtime;

fn read<T>(rt: &mut Runtime<State>, f: impl FnOnce(&State) -> T) -> T {
    let mut out = None;
    rt.update(|s, _| out = Some(f(s)));
    out.expect("update ran")
}

fn codex() -> ProviderUpdate {
    ProviderUpdate::available("codex", "0.170.0", "0.171.0", Some(Channel::HomebrewCask))
}

fn claude() -> ProviderUpdate {
    ProviderUpdate::available("claude", "2.1.300", "2.1.311", Some(Channel::Installer))
}

fn with(item: ProviderUpdate, status: Status, progress: Option<Progress>) -> ProviderUpdate {
    ProviderUpdate { status, progress, ..item }
}

fn label(pill: Option<Pill>) -> String {
    match pill.expect("a pill") {
        Pill::Updating { label, .. } | Pill::Failed { label, .. } | Pill::Done { label } | Pill::Available { label, .. } => label,
    }
}

#[test]
fn the_pill_names_one_update_counts_several_and_counts_milagres_own() {
    assert_eq!(update_pill(&[codex()], 0), Some(Pill::Available { providers: vec!["codex"], label: "Codex 0.171.0".into() }));
    assert_eq!(label(update_pill(&[claude(), codex()], 0)), "2 updates");
    assert_eq!(label(update_pill(&[codex()], 1)), "2 updates");
    assert_eq!(update_pill(&[], 0), None);
}

#[test]
fn the_pill_follows_an_install_to_failed_or_installed() {
    let download = Some(Progress::Download { received: 42.0, total: 100.0 });
    assert_eq!(
        update_pill(&[with(codex(), Status::Updating, download), claude()], 0),
        Some(Pill::Updating { provider: "codex", label: "Updating Codex".into(), percent: Some(42) })
    );
    assert_eq!(label(update_pill(&[with(codex(), Status::Updating, Some(Progress::Install))], 0)), "Installing Codex…");
    assert_eq!(label(update_pill(&[with(codex(), Status::Failed, None)], 0)), "Codex update failed");
    assert_eq!(label(update_pill(&[with(codex(), Status::Done, None)], 0)), "Codex 0.171.0 installed");
    assert_eq!(label(update_pill(&[with(codex(), Status::Done, None), with(claude(), Status::Done, None)], 0)), "2 updates installed");
}

#[test]
fn progress_reads_in_whole_percent_and_megabytes() {
    assert_eq!(download_percent(Some(Progress::Download { received: 999.0, total: 1000.0 })), Some(99));
    assert_eq!(download_percent(Some(Progress::Download { received: 5.0, total: 0.0 })), None);
    assert_eq!(download_percent(Some(Progress::Install)), None);
    assert_eq!(progress_line(Some(Progress::Download { received: 14_200_000.0, total: 38_400_000.0 })), "Downloading · 14.2 of 38.4 MB");
    assert_eq!(progress_line(None), "Installing…");
    assert_eq!(installed_line(&codex(), None), "You have 0.170.0, installed with Homebrew.");
    assert_eq!(installed_line(&ProviderUpdate { channel: Some(Channel::Other), ..codex() }, Some("Studio")), "You have 0.170.0 on Studio.");
}

#[test]
fn a_downloaded_update_opens_the_card_once_and_close_folds_it_to_the_pill() {
    let mut state = State::fixture();
    assert!(!state.notices.shown(state.host.updates.state()));
    scenes::update_card(&mut state);
    let update = state.host.updates.state().clone();
    assert!(state.notices.open(&update));
    assert_eq!(update::title(&state.notices, &update), "Update available");
    state.update_close();
    assert!(!state.notices.open(&update));
    assert!(state.notices.shown(&update));
    assert_eq!(state.notices.presentation.version, VERSION);
    state.update_expand();
    assert!(state.notices.open(&update));
}

#[test]
fn dismissing_hides_milagres_update_until_the_next_version() {
    let mut state = State::fixture();
    scenes::update_card(&mut state);
    state.update_dismiss();
    let update = state.host.updates.state().clone();
    assert!(!state.notices.shown(&update));
    assert!(state.notices.presentation.dismissed);
}

#[test]
fn install_and_restart_moves_the_update_to_installing_and_the_card_stays() {
    let mut state = State::fixture();
    scenes::update_card(&mut state);
    state.update_act();
    let update = state.host.updates.state().clone();
    assert_eq!(update.status, UpdateStatus::Installing);
    state.update_close();
    state.update_dismiss();
    assert!(state.notices.open(&update));
    assert_eq!(update::title(&state.notices, &update), "Restarting Milagre");
}

#[test]
fn a_failed_download_opens_its_card_and_try_again_downloads_again() {
    let mut state = State::fixture();
    scenes::update_failed(&mut state);
    let update = state.host.updates.state().clone();
    assert!(state.notices.open(&update));
    assert_eq!(update::title(&state.notices, &update), "Update failed");
    state.update_act();
    assert_eq!(state.host.updates.state().status, UpdateStatus::Downloading);
}

#[test]
fn the_card_holds_one_cli_or_a_list_with_milagre_first() {
    let mut state = State::fixture();
    scenes::provider_update(&mut state);
    let update = state.host.updates.state().clone();
    assert_eq!(state.notices.mode(&update), Mode::Cli);
    assert_eq!(update::title(&state.notices, &update), "Codex 0.171.0");
    let mut state = State::fixture();
    scenes::updates_list(&mut state);
    let update = state.host.updates.state().clone();
    assert_eq!(state.notices.mode(&update), Mode::List);
    assert_eq!(update::title(&state.notices, &update), "3 updates");
    assert_eq!(state.notices.providers.iter().map(|item| item.provider).collect::<Vec<_>>(), ["claude", "codex"]);
}

fn offering_cli_updates() -> (crate::data::FixtureSource, State) {
    let fixture = crate::data::FixtureSource::new();
    let list = serde_json::json!([
        { "provider": "codex", "installedVersion": "0.40.0", "version": "0.41.0", "channel": "npm" },
        { "provider": "claude", "installedVersion": "2.0.1", "version": "2.0.2", "channel": "installer", "command": null },
    ]);
    fixture.settings_host().call(crate::data::LOCAL, "fixture:cli-updates", serde_json::json!([list])).unwrap();
    let mut state = State::on_fixture(fixture.clone());
    state.provider_updates_read();
    (fixture, state)
}

#[test]
fn update_all_installs_each_cli_in_turn_through_the_host() {
    let (fixture, mut state) = offering_cli_updates();
    assert_eq!(state.notices.providers.iter().map(|item| item.provider).collect::<Vec<_>>(), ["claude", "codex"]);
    assert_eq!(state.notices.providers[1].channel, Some(Channel::Npm));
    state.provider_update_all();
    let asked: Vec<_> = fixture.settings_host().calls_of("agent:update-cli").into_iter().map(|call| call.args).collect();
    assert_eq!(asked, [serde_json::json!(["claude", "2.0.2"]), serde_json::json!(["codex", "0.41.0"])]);
    assert!(state.notices.providers.iter().all(|item| item.status == Status::Done), "installed ones stay listed as done");
}

#[test]
fn a_cli_installing_shows_its_download_and_a_refusal_says_why() {
    let (fixture, mut state) = offering_cli_updates();
    fixture.settings_host().hold("agent:update-cli");
    state.provider_update_install("codex");
    assert!(state.notices.cli_busy());
    state.provider_update_install("claude");
    assert_eq!(state.notices.providers[0].status, Status::Available, "one installs at a time");
    let download = serde_json::json!({ "provider": "codex", "phase": "download", "received": 5_000_000, "total": 10_000_000 });
    fixture.recorder().push_with("agent:cli-progress", download);
    assert!(super::cli::follow(&mut state));
    assert_eq!(state.notices.providers[1].progress, Some(Progress::Download { received: 5e6, total: 1e7 }));
    fixture.settings_host().release("agent:update-cli");
    assert!(crate::settings::calls::land(&mut state));
    assert_eq!(state.notices.providers[1].status, Status::Done);
    fixture.settings_host().call(crate::data::LOCAL, "fixture:fail", serde_json::json!(["agent:update-cli"])).unwrap();
    state.provider_update_install("claude");
    assert_eq!(state.notices.providers[0].status, Status::Failed);
    assert_eq!(state.notices.providers[0].error.as_deref(), Some("The host didn't answer."));
}

fn claude_models(state: &State) -> Vec<&'static str> {
    state.composer.models.iter().filter(|model| model.provider == "claude").map(|model| model.name).collect()
}

fn staging_opus_6(fixture: &crate::data::FixtureSource) {
    let opus = crate::data::ReportedModel { id: "claude-opus-6".into(), name: "Opus 6".into(), recommended: true, ..Default::default() };
    fixture.stage_models(vec![("claude".into(), vec![opus])]);
}

#[test]
fn an_installed_cli_has_the_model_picker_read_its_models_again() {
    let (fixture, mut state) = offering_cli_updates();
    assert!(!claude_models(&state).contains(&"Opus 6"));
    staging_opus_6(&fixture);
    state.provider_update_install("claude");
    assert_eq!(state.notices.providers[0].status, Status::Done);
    assert_eq!(claude_models(&state), ["Opus 6"]);
}

#[test]
fn a_failed_cli_update_reads_no_models_again() {
    let (fixture, mut state) = offering_cli_updates();
    staging_opus_6(&fixture);
    fixture.settings_host().call(crate::data::LOCAL, "fixture:fail", serde_json::json!(["agent:update-cli"])).unwrap();
    state.provider_update_install("claude");
    assert_eq!(state.notices.providers[0].status, Status::Failed);
    assert!(!claude_models(&state).contains(&"Opus 6"));
}

#[test]
fn a_dismissed_release_stays_hidden_when_the_list_is_read_again() {
    let (_, mut state) = offering_cli_updates();
    state.update_dismiss();
    assert!(state.notices.providers.is_empty());
    state.provider_updates_read();
    assert!(state.notices.providers.is_empty());
}

#[test]
fn installed_cli_updates_leave_the_pill_after_a_while() {
    let mut rt = runtime();
    rt.update(|s, _| s.notices.set_providers(vec![with(codex(), Status::Done, None)]));
    rt.frame(1.0 / 60.0);
    assert_eq!(read(&mut rt, |s| s.notices.providers.len()), 1);
    rt.frame(super::DONE_LINGER + 0.5);
    rt.frame(super::DONE_LINGER + 1.0);
    assert!(read(&mut rt, |s| s.notices.providers.is_empty()));
}

#[test]
fn the_notice_over_the_composer_goes_after_twelve_seconds_or_on_dismiss() {
    let mut rt = runtime();
    rt.update(|s, tx| s.notify("Studio is offline.", tx));
    rt.frame(1.0 / 60.0);
    assert!(rt.presented(super::update::NOTICE_KEY).is_some());
    rt.frame(NOTICE_SECONDS + 1.0);
    assert!(read(&mut rt, |s| s.notices.notice.is_none()));
    rt.update(|s, tx| s.notify("again", tx));
    rt.update(|s, _| s.notice_dismiss());
    assert!(read(&mut rt, |s| s.notices.notice.is_none()));
}

#[test]
fn escape_folds_the_card_and_the_pill_opens_it_again() {
    let mut rt = runtime();
    rt.update(|s, _| scenes::update_card(s));
    rt.frame(1.0 / 60.0);
    assert!(rt.presented("update/card").is_some());
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(2.0 / 60.0);
    assert!(!read(&mut rt, |s| s.notices.open(s.host.updates.state())));
    rt.frame(1.0);
    assert!(rt.presented("update/pill").is_some());
}

#[test]
fn save_failures_show_a_card_per_project_and_retry_asks_the_host_to_save_again() {
    let mut state = State::fixture();
    scenes::save_failure(&mut state);
    let unsaved = super::save::unsaved(&state);
    assert_eq!(unsaved.len(), 1);
    state.save_retry(&unsaved[0].scope);
    assert!(state.notices.retries.is_empty());
    assert!(state.notices.save_errors.is_empty());
}

#[test]
fn this_computers_projects_cannot_retry_saving_while_the_host_is_away() {
    let fixture = crate::data::FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    scenes::save_failure(&mut state);
    assert!(!super::save::unsaved(&state)[0].offline);
    fixture.recorder().lose_host(Some("Milagre's daemon isn't running.".into()));
    assert!(super::save::unsaved(&state)[0].offline);
}
