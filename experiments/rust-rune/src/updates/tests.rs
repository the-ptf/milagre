use serde_json::json;

use super::offers::*;
use super::*;
use crate::data::fixture::HARBOR;
use crate::data::{DataSource, FixtureSource};
use crate::test_support::window;

fn shared(file: &str) -> String {
    crate::logic::copy::source::shared(file).unwrap_or_else(|| panic!("packages/shared/src/{file}"))
}

fn running() -> (State, FixtureSource) {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    fixture
        .settings_host()
        .call(
            LOCAL,
            "fixture:computer-updates",
            json!([LOCAL, [{ "provider": "claude", "installedVersion": "2.1.290", "version": "2.1.311" }]]),
        )
        .unwrap();
    follow(&mut s);
    crate::settings::calls::land(&mut s);
    (s, fixture)
}

fn group<'a>(groups: &'a [Group], id: &str) -> &'a Group {
    groups.iter().find(|group| group.target.id == id).unwrap_or_else(|| panic!("{id} has no updates"))
}

fn tools(group: &Group) -> Vec<Tool> {
    group.rows.iter().map(|row| row.tool).collect()
}

#[test]
fn the_words_are_main_words() {
    let ts = shared("computer-updates.ts");
    for words in [
        "milagre: \"Milagre\"",
        "claude: \"Claude CLI\"",
        "antigravity: \"Antigravity CLI\"",
        "\"Retry Failed\"",
        "\"Update All\"",
        "\"Updating…\"",
        "\"Updated\"",
        "\"Waiting for connection…\"",
        "Could not confirm the installation on ${name}. Check for updates again.",
        "Lost connection to ${name}. Check for updates when it reconnects.",
        "\"Update failed. Try again.\"",
        "48 * 60 * 60 * 1000",
    ] {
        assert!(ts.contains(words), "{words}");
    }
    let app = shared("app-update.ts");
    assert!(app.contains("hasn't come back from the restart. Open Milagre there to finish the update."));
    assert!(app.contains("6 * 60_000"));
    let button = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/components/sidebar/ComputerUpdatesButton.tsx"),
    )
    .expect("ComputerUpdatesButton.tsx");
    for words in [
        "Computers with updates",
        "Dismiss ${name} for 48 hours",
        "Close updates",
        "This computer",
        "aria-label=\"Updates\"",
        "Updates</h2>",
    ] {
        assert!(button.contains(words), "{words}");
    }
}

#[test]
fn a_computers_rows_follow_its_state_and_this_computers_never_include_milagre() {
    let app =
        HostUpdate { status: "downloaded".into(), version: Some("0.262.0".into()), progress: 0.0, error: None, current: "0.261.3".into() };
    let cli = CliOffer::read_all(&json!([
        { "provider": "antigravity", "installedVersion": "1.4.0", "version": "1.5.2" },
        { "provider": "claude", "installedVersion": "2.1.300", "version": "2.1.311", "queueState": "queued" },
        { "provider": "codex", "installedVersion": "0.1.0", "version": "0.2.0" },
    ]));
    let other = offers("harbor", Some(&app), &cli, false);
    assert_eq!(other.iter().map(|row| row.tool).collect::<Vec<_>>(), [Tool::Milagre, Tool::Claude, Tool::Antigravity]);
    assert_eq!(other[0].status, Status::Available);
    assert_eq!(other[1].status, Status::Queued);
    assert!(other[1].host_queue);
    let here = offers(LOCAL, Some(&app), &cli, true);
    assert_eq!(here.iter().map(|row| row.tool).collect::<Vec<_>>(), [Tool::Claude, Tool::Antigravity], "no Milagre row for this computer");
    let failed = HostUpdate { status: "error".into(), error: Some("Couldn't download.".into()), ..app.clone() };
    let row = &offers("harbor", Some(&failed), &[], false)[0];
    assert_eq!((row.status, row.retry_download), (Status::Failed, true));
    let downloading = HostUpdate { status: "downloading".into(), progress: 41.6, ..app };
    assert_eq!(offers("harbor", Some(&downloading), &[], false)[0].percent, Some(42));
}

#[test]
fn the_action_names_what_the_rows_can_do() {
    let row = |status| Offer {
        host: "h".into(),
        tool: Tool::Claude,
        from: "1".into(),
        version: "2".into(),
        status,
        percent: None,
        error: None,
        retry_download: false,
        host_queue: false,
    };
    assert_eq!(update_action(&[row(Status::Available)]).label, "Update All");
    assert_eq!(update_action(&[row(Status::Failed)]).label, "Retry Failed");
    assert_eq!(update_action(&[row(Status::Updating)]).label, "Updating\u{2026}");
    assert_eq!(update_action(&[row(Status::Done)]).label, "Updated");
    assert_eq!(group_action(&[]).label, "Waiting for connection\u{2026}");
}

#[test]
fn the_popover_lists_this_computer_and_each_online_computer_with_its_updates() {
    let (s, _) = running();
    let groups = s.updates_groups();
    assert_eq!(tools(group(&groups, LOCAL)), [Tool::Claude]);
    let harbor = group(&groups, HARBOR);
    assert_eq!(tools(harbor), [Tool::Milagre, Tool::Claude, Tool::Antigravity]);
    assert!(groups.iter().all(|group| group.target.id != crate::data::fixture::ATLAS), "an offline computer with nothing read has none");
}

#[test]
fn this_computers_own_milagre_never_installs_restarts_or_joins_update_all() {
    let (mut s, fixture) = running();
    s.host.updates.check();
    s.host.updates.found("9.9.9");
    s.host.updates.progress(100.0);
    s.host.updates.downloaded();
    let groups = s.updates_groups();
    assert!(group(&groups, LOCAL).rows.iter().all(|row| row.tool != Tool::Milagre));
    let forced = Offer {
        host: LOCAL.into(),
        tool: Tool::Milagre,
        from: "0.1.0".into(),
        version: "9.9.9".into(),
        status: Status::Available,
        percent: None,
        error: None,
        retry_download: false,
        host_queue: false,
    };
    s.updates_update(vec![forced]);
    let action = group_action(&s.updates_groups());
    s.updates_update(action.pending);
    for _ in 0..8 {
        crate::settings::calls::land(&mut s);
    }
    let host = fixture.settings_host();
    for method in ["app-update:install", "app-update:install-version", "app-update:check", "update:install", "update:install-version"] {
        assert!(host.calls_of(method).iter().all(|call| call.computer != LOCAL), "{method} was sent for this computer");
    }
    assert!(host.calls_of("agent:install-offer").iter().any(|call| call.computer == LOCAL), "its CLI still updates");
    assert_eq!(s.host.updates.state().status, crate::platform::updates::UpdateStatus::Downloaded, "Rune's own update wasn't touched");
}

#[test]
fn update_all_installs_each_computers_tools_with_its_milagre_last_and_reports_each() {
    let (mut s, fixture) = running();
    let action = group_action(&s.updates_groups());
    assert_eq!(action.label, "Update All");
    s.updates_update(action.pending);
    for _ in 0..8 {
        crate::settings::calls::land(&mut s);
    }
    let host = fixture.settings_host();
    let order: Vec<(String, String)> = host
        .calls()
        .into_iter()
        .filter(|call| matches!(call.method.as_str(), "agent:install-offer" | "app-update:install-version"))
        .map(|call| (call.computer, call.method))
        .collect();
    let harbor: Vec<&str> = order.iter().filter(|(computer, _)| computer == HARBOR).map(|(_, method)| method.as_str()).collect();
    assert_eq!(harbor, ["agent:install-offer", "agent:install-offer", "app-update:install-version"], "its CLIs, then its Milagre");
    assert!(order.contains(&(LOCAL.to_owned(), "agent:install-offer".to_owned())));
    let groups = s.updates_groups();
    assert!(group(&groups, HARBOR).rows.iter().all(|row| matches!(row.status, Status::Done | Status::Updating)), "a result per row");
}

#[test]
fn a_failed_install_says_why_and_retries() {
    let (mut s, fixture) = running();
    fixture.settings_host().call(HARBOR, "fixture:fail", json!(["agent:install-offer"])).unwrap();
    let claude = group(&s.updates_groups(), HARBOR).rows.iter().find(|row| row.tool == Tool::Claude).cloned().unwrap();
    s.updates_update(vec![claude]);
    for _ in 0..4 {
        crate::settings::calls::land(&mut s);
    }
    let groups = s.updates_groups();
    let row = group(&groups, HARBOR).rows.iter().find(|row| row.tool == Tool::Claude).unwrap();
    assert_eq!(row.status, Status::Failed);
    assert_eq!(row.error.as_deref(), Some("The installer couldn't write to /usr/local."));
    assert_eq!(
        update_action(&group(&groups, HARBOR).rows.iter().filter(|r| r.tool == Tool::Claude).cloned().collect::<Vec<_>>()).label,
        "Retry Failed"
    );
    let retry = row.clone();
    s.updates_update(vec![retry]);
    for _ in 0..4 {
        crate::settings::calls::land(&mut s);
    }
    let groups = s.updates_groups();
    assert!(group(&groups, HARBOR).rows.iter().all(|row| row.tool != Tool::Claude || row.status == Status::Done));
}

#[test]
fn a_dismissed_row_stays_away_for_48_hours_and_is_kept() {
    let (mut s, fixture) = running();
    s.updates_snooze(HARBOR, Some(Tool::Claude));
    assert!(group(&s.updates_groups(), HARBOR).rows.iter().all(|row| row.tool != Tool::Claude));
    assert!(s.updates_groups().iter().any(|group| group.target.id == LOCAL), "another computer's row stays");
    assert!(fixture.update_snoozes().get(snooze_key(HARBOR, Some(Tool::Claude)).as_str()).is_some());
    s.updates_snooze(HARBOR, None);
    assert!(s.updates_groups().iter().all(|group| group.target.id != HARBOR), "the whole computer");
    let saved = fixture.update_snoozes();
    let now = s.updates_now();
    assert_eq!(read_snoozes(&saved, now).len(), 2);
    assert!(read_snoozes(&saved, now + SNOOZE_SECONDS * 1000 + 1).is_empty(), "48 hours later they are gone");
}

#[test]
fn a_running_row_cannot_be_dismissed() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("agent:install-offer");
    let mut s = State::on_fixture(fixture.clone());
    follow(&mut s);
    crate::settings::calls::land(&mut s);
    let claude = group(&s.updates_groups(), HARBOR).rows.iter().find(|row| row.tool == Tool::Claude).cloned().unwrap();
    s.updates_update(vec![claude]);
    assert!(group(&s.updates_groups(), HARBOR).rows.iter().any(Offer::running));
    s.updates_snooze(HARBOR, None);
    assert!(s.updates_groups().iter().any(|group| group.target.id == HARBOR));
}

#[test]
fn the_button_shows_only_with_updates_and_opens_the_popover() {
    let mut rt = crate::test_support::scene_window(scenes::popover);
    rt.frame(0.0);
    assert!(rt.find(BUTTON).is_some());
    assert!(rt.find(POPOVER).is_some(), "the scene opens it");
    let words: Vec<String> = rt.elements().into_iter().filter_map(|e| e.text).collect();
    for expected in ["Updates", "Claude CLI", "Antigravity CLI", "Milagre", "This computer", "Update All"] {
        assert!(words.iter().any(|w| w == expected), "{expected}: {words:?}");
    }
    assert!(rt.find("updates/all").is_some());
    let rt = window(State::fixture());
    assert!(rt.find(BUTTON).is_none(), "nothing to update, no button");
}
