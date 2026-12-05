use std::path::PathBuf;

use rune::{App, Env, Key, KeyEvent, Mods, Runtime};

use super::scenes::first_launch_fixture;
use super::{AgentState, Form, FormKind, Onboarding, Step, agent_rows, first_chat_starters, home_path, intro};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::{DataSource, FixtureSource, LOCAL, Polled, poll_once};
use crate::test_support::light_look as look;

fn runtime() -> Runtime<State> {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, _| first_launch_fixture(s));
    rt.frame(0.0);
    rt
}

fn read<T>(rt: &mut Runtime<State>, f: impl FnOnce(&State) -> T) -> T {
    let mut out = None;
    rt.update(|s, _| out = Some(f(s)));
    out.expect("update ran")
}

fn press(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(1.0 / 60.0);
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("rune-onboarding-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("scratch folder");
    let file = dir.join(super::INTRO_SEEN_FILE);
    let _ = std::fs::remove_file(&file);
    file
}

fn first_launch() -> State {
    let mut state = State::fixture();
    first_launch_fixture(&mut state);
    state
}

#[test]
fn a_computer_with_a_project_open_skips_onboarding() {
    let state = State::fixture();
    assert!(!state.onboarding.active);
    let none = Onboarding::read(&FixtureSource::without_project());
    assert!(none.active);
    assert_eq!(none.step, Step::Agent);
    assert_eq!(none.rows.len(), super::PROVIDERS.len());
}

#[test]
fn the_intro_plays_once_and_remembers_it_played() {
    let file = scratch("once");
    let mut state = first_launch();
    state.onboarding.remember_in(file.clone());
    assert!(state.onboarding.intro);
    state.onboarding_begin();
    assert!(!state.onboarding.intro);
    assert!(file.exists());
    let mut again = Onboarding::first_launch(Vec::new());
    again.remember_in(file.clone());
    assert!(!again.intro && !again.intro_shown);
    let _ = std::fs::remove_file(file);
}

#[test]
fn enter_on_the_intro_begins_and_later_keys_pass_through() {
    let mut rt = runtime();
    assert!(read(&mut rt, |s| s.onboarding.active && s.onboarding.intro));
    press(&mut rt, Key::Enter);
    assert!(!read(&mut rt, |s| s.onboarding.intro));
    assert!(read(&mut rt, |s| s.onboarding.active));
    press(&mut rt, Key::Escape);
    assert_eq!(read(&mut rt, |s| s.onboarding.step), Step::Agent);
}

#[test]
fn command_k_stays_shut_while_onboarding_is_on() {
    let mut rt = runtime();
    press(&mut rt, Key::Enter);
    rt.key(KeyEvent { key: Key::Command('k'), mods: Mods { cmd: true, ..Mods::default() } });
    rt.frame(2.0 / 60.0);
    assert!(!read(&mut rt, |s| s.palette.open));
}

#[test]
fn agent_rows_read_installed_and_signed_in_from_the_plan_reads() {
    let state = first_launch();
    let rows = &state.onboarding.rows;
    let state_of = |id: &str| rows.iter().find(|row| row.provider == id).map(|row| row.state);
    assert_eq!(rows.iter().map(|row| row.provider).collect::<Vec<_>>(), super::PROVIDERS);
    assert_eq!(state_of("codex"), Some(AgentState::Ready));
    assert_eq!(state_of("claude"), Some(AgentState::SignedOut));
    assert_eq!(state_of("pi"), Some(AgentState::Missing));
    let codex = rows.iter().find(|row| row.provider == "codex").expect("codex row");
    assert!(codex.detail.starts_with("Signed in · "), "{}", codex.detail);
    assert_eq!(state.onboarding.ready().map(|row| row.provider), Some("codex"));
    assert!(agent_rows(None).iter().all(|row| row.state == AgentState::Missing));
}

#[test]
fn steps_move_and_clear_their_form_and_error() {
    let mut state = first_launch();
    state.onboarding_step(Step::Project);
    state.onboarding.form = Some(Form { kind: FormKind::Create, value: rune::TextEdit::new("weekend-app") });
    state.onboarding_submit();
    assert!(state.onboarding.error.as_deref().is_some_and(|error| error.contains("weekend-app")));
    state.onboarding_step(Step::Agent);
    assert!(state.onboarding.form.is_none() && state.onboarding.error.is_none());
    state.onboarding.form = Some(Form { kind: FormKind::Clone, value: rune::TextEdit::new("  ") });
    state.onboarding_submit();
    assert!(state.onboarding.error.is_none());
}

#[test]
fn skip_ends_onboarding_on_a_new_chat() {
    let mut rt = runtime();
    rt.update(|s, tx| s.onboarding_skip(tx));
    rt.frame(1.0 / 60.0);
    assert!(!read(&mut rt, |s| s.onboarding.active));
    assert!(read(&mut rt, |s| s.composer.new_chat.is_some()));
    assert!(read(&mut rt, |s| s.onboarding.first_chat.is_none()));
}

#[test]
fn an_opened_folder_ends_onboarding_and_offers_starters_that_send() {
    let mut rt = runtime();
    let folder = read(&mut rt, |_| match poll_once(FixtureSource::new().recent_projects(LOCAL.into())) {
        Polled::Ready(Ok(projects)) => PathBuf::from(projects[0].path.as_ref()),
        _ => panic!("the fixture has recent Projects"),
    });
    rt.update(|s, _| s.onboarding_open(folder.clone()));
    rt.frame(1.0 / 60.0);
    assert!(!read(&mut rt, |s| s.onboarding.active));
    assert!(read(&mut rt, |s| s.onboarding.first_chat.is_some()));
    assert!(read(&mut rt, |s| super::starters::view(s, look()).is_some()));
    rt.update(|s, _| s.composer.edit = rune::TextEdit::new("typed"));
    assert!(read(&mut rt, |s| super::starters::view(s, look()).is_none()));
    rt.update(|s, _| s.composer.edit = rune::TextEdit::default());
    let prompt = read(&mut rt, |s| first_chat_starters(s.onboarding.first_chat.as_deref().unwrap_or_default())[1].2.clone());
    rt.update(|s, tx| s.onboarding_start(&prompt, tx));
    assert!(read(&mut rt, |s| s.onboarding.first_chat.is_none()));
    assert!(read(&mut rt, |s| super::starters::view(s, look()).is_none()));
}

#[test]
fn a_folder_the_host_refuses_keeps_onboarding_and_says_why() {
    let mut state = first_launch();
    state.onboarding_open(PathBuf::from("/nowhere/at/all"));
    assert!(state.onboarding.active);
    assert!(state.onboarding.error.is_some());
    assert!(state.onboarding.first_chat.is_none());
}

#[test]
fn starters_name_the_project_and_home_paths_shorten() {
    let starters = first_chat_starters("weekend-app");
    assert_eq!(starters.iter().map(|(id, _, _)| *id).collect::<Vec<_>>(), ["explain", "bug", "tests"]);
    assert_eq!(starters[0].1, "Explain how weekend-app is put together");
    assert_eq!(home_path("/Users/ana/Code/app"), "~/Code/app");
    assert_eq!(home_path("/home/ana"), "~");
    assert_eq!(home_path("/opt/app"), "/opt/app");
}

#[test]
fn the_sky_is_the_same_every_launch_and_the_tail_points_back_up() {
    let mut a = intro::seeded(7);
    let mut b = intro::seeded(7);
    let first: Vec<f32> = (0..20).map(|_| a()).collect();
    assert_eq!(first, (0..20).map(|_| b()).collect::<Vec<f32>>());
    assert!(first.iter().all(|value| (0.0..1.0).contains(value)));
    let window = [1240.0, 820.0];
    let angle = intro::tail_angle(window);
    assert!(angle < 0.0 && angle > -std::f32::consts::FRAC_PI_2);
    assert!(((-angle).tan() - (0.62 * 820.0) / (0.34 * 1240.0)).abs() < 1e-3);
}

#[test]
fn install_and_sign_in_ask_the_host_and_a_refusal_shows_on_the_step() {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    s.onboarding.rows = agent_rows(None);
    s.onboarding.rows.iter_mut().filter(|row| row.provider == "claude").for_each(|row| row.state = AgentState::SignedOut);
    s.onboarding_act("codex");
    let installs = fixture.settings_host().calls_of("agent:update-cli");
    assert_eq!(installs.iter().map(|call| call.args.clone()).collect::<Vec<_>>(), [serde_json::json!(["codex"])]);
    assert!(s.onboarding.error.is_none());
    assert!(s.onboarding.working.is_none());
    s.onboarding.rows.iter_mut().filter(|row| row.provider == "claude").for_each(|row| row.state = AgentState::SignedOut);
    s.onboarding_act("claude");
    let logins = fixture.settings_host().calls_of("accounts:login");
    assert_eq!(logins.iter().map(|call| call.args.clone()).collect::<Vec<_>>(), [serde_json::json!(["claude", "default"])]);
    fixture.settings_host().call(LOCAL, "fixture:fail", serde_json::json!(["agent:update-cli"])).unwrap();
    s.onboarding.rows = agent_rows(None);
    s.onboarding_act("codex");
    assert_eq!(s.onboarding.error.as_deref(), Some("The host didn't answer."));
}

#[test]
fn the_splash_covers_the_window_until_the_first_snapshot_lands_then_fades() {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, _| s.boot.waiting = true);
    rt.frame(0.0);
    let (rect, _) = rt.presented("splash").expect("splash drawn");
    assert_eq!([rect[2], rect[3]], [WINDOW_SIZE.0, WINDOW_SIZE.1]);
    let (mark, _) = rt.presented("splash/mark").expect("mark drawn");
    assert_eq!([mark[2], mark[3]], [crate::ui::splash::MARK, crate::ui::splash::MARK]);
    assert!((mark[0] + mark[2] / 2.0 - WINDOW_SIZE.0 / 2.0).abs() < 0.5, "centred: {mark:?}");
    assert!(format!("{:?}", rt.accessibility_tree()).contains("Loading workspace"));
    rt.update(|s, tx| {
        tx.animated();
        s.boot_done();
    });
    rt.frame(0.05);
    assert!(rt.presented("splash").is_some(), "the splash fades rather than cutting");
    rt.frame(0.05 + crate::ui::splash::LEAVE as f64 + 0.1);
    assert!(rt.presented("splash").is_none());
}

#[test]
fn onboarding_waits_for_the_snapshot_and_decides_from_it() {
    let mut state = State::on_fixture(FixtureSource::without_project());
    state.onboarding.active = false;
    state.boot.waiting = true;
    let file = scratch("boot");
    std::fs::write(&file, "1").unwrap();
    state.onboarding.seen_file = Some(file.clone());
    state.boot_done();
    assert!(!state.boot.waiting);
    assert!(state.onboarding.active, "no Project after the snapshot: onboarding");
    assert!(!state.onboarding.intro, "the intro already played");
    assert_eq!(state.onboarding.seen_file.as_deref(), Some(file.as_path()));

    let mut with_project = State::fixture();
    with_project.boot.waiting = true;
    with_project.boot_done();
    assert!(!with_project.onboarding.active);
}

#[test]
fn sign_in_waits_in_the_browser_with_cancel_until_the_account_answers() {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    s.onboarding.active = true;
    s.onboarding.rows = agent_rows(None);
    s.onboarding.rows.iter_mut().filter(|row| row.provider == "claude").for_each(|row| row.state = AgentState::SignedOut);
    s.onboarding_act("claude");
    let claude = s.onboarding.rows.iter().find(|row| row.provider == "claude").unwrap().clone();
    assert_eq!(claude.state, AgentState::SigningIn);
    assert_eq!(claude.detail, super::agent::SIGNING_IN);
    assert_eq!(claude.account.as_deref(), Some("default"));
    assert!(s.onboarding.working.is_none(), "Cancel stays pressable while the browser is open");
    assert!(s.timers.pending(super::act::SIGN_IN_POLL), "the accounts are read again while it signs in");

    s.onboarding_act("claude");
    let cancels = fixture.settings_host().calls_of("accounts:cancel");
    assert_eq!(cancels.iter().map(|call| call.args.clone()).collect::<Vec<_>>(), [serde_json::json!(["claude", "default"])]);
    let claude = s.onboarding.rows.iter().find(|row| row.provider == "claude").unwrap();
    assert_eq!(claude.state, AgentState::SignedOut);
    assert_eq!(claude.detail, "Installed · not signed in");
    assert!(!s.timers.pending(super::act::SIGN_IN_POLL));
}

#[test]
fn the_window_coming_back_to_the_front_reads_the_agents_again_while_onboarding_shows() {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    let reads = || fixture.settings_host().calls_of("accounts:list").len();
    s.onboarding.active = false;
    let before = reads();
    s.window_focused();
    assert_eq!(reads(), before, "no onboarding, nothing to read");
    s.onboarding.active = true;
    s.window_focused();
    assert_eq!(reads(), before + 1);
    assert!(s.onboarding.accounts.is_some());
}

#[test]
fn a_signing_in_row_offers_cancel() {
    let mut rt = runtime();
    rt.update(|s, _| super::scenes::signing_in(s));
    rt.frame(0.1);
    rt.frame(0.2);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Cancel"), "{tree}");
    assert!(tree.contains(super::agent::SIGNING_IN), "{tree}");
}

#[test]
fn accounts_decide_a_row_after_the_plan_reads() {
    let mut rows = agent_rows(None);
    rows.iter_mut().for_each(|row| row.state = AgentState::SignedOut);
    let accounts = serde_json::json!({ "providers": [
        { "provider": "claude", "selectedId": "work", "accounts": [
            { "id": "default", "state": "ready" },
            { "id": "work", "state": "ready", "plan": "Max" } ] },
        { "provider": "codex", "accounts": [ { "id": "default", "state": "error", "message": "Your plan ended" } ] },
    ] });
    super::agent::apply_accounts(&mut rows, &accounts);
    let row = |provider: &str| rows.iter().find(|row| row.provider == provider).unwrap().clone();
    assert_eq!((row("claude").state, row("claude").detail), (AgentState::Ready, "Signed in · Max plan".to_string()));
    assert_eq!(row("claude").account.as_deref(), Some("work"));
    assert_eq!((row("codex").state, row("codex").detail), (AgentState::SignedOut, "Your plan ended".to_string()));
    assert_eq!(row("kiro").account, None);
}
