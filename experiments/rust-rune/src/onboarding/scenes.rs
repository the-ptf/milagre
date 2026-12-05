//! Onboarding's snapshot scenes: the intro at rest, both steps, and the first Chat's starters.

use std::sync::Arc;

use super::{Form, FormKind, Onboarding, Step};
use crate::app::State;
use crate::data::FixtureSource;

/// The fixture of a first launch, as `MILAGRE_RUNE_FIXTURE=first-launch` starts the window.
pub fn first_launch_fixture(s: &mut State) {
    s.source = Arc::new(FixtureSource::without_project());
    let seen = s.onboarding.seen_file.take();
    *s.onboarding = Onboarding::first_launch(Onboarding::read(s.source.as_ref()).rows);
    if let Some(file) = seen {
        s.onboarding.remember_in(file);
    }
}

fn steps(s: &mut State, step: Step) {
    first_launch_fixture(s);
    s.onboarding.intro = false;
    s.onboarding.intro_shown = false;
    s.onboarding.step = step;
}

pub fn intro(s: &mut State) {
    first_launch_fixture(s);
    *s.onboarding = Onboarding { still: true, ..Onboarding::first_launch(s.onboarding.rows.clone()) };
}

pub fn agent(s: &mut State) {
    steps(s, Step::Agent);
}

pub fn project(s: &mut State) {
    steps(s, Step::Project);
}

pub fn project_create(s: &mut State) {
    steps(s, Step::Project);
    s.onboarding.form = Some(Form { kind: FormKind::Create, value: rune::TextEdit::new("weekend-app") });
}

pub fn first_chat(s: &mut State) {
    s.composer_open_new_chat();
    s.onboarding.first_chat = Some("milagre-ade".into());
    s.onboarding.still = true;
}

/// The startup splash at rest, as the live window draws it while its first snapshot is on its way.
pub fn splash(s: &mut State) {
    *s.boot = crate::ui::splash::Boot { waiting: true, still: true };
}

/// The Agent step while Claude's browser sign-in runs: its row offers Cancel.
pub fn signing_in(s: &mut State) {
    steps(s, Step::Agent);
    if let Some(row) = s.onboarding.rows.iter_mut().find(|row| row.provider == "claude") {
        row.state = super::AgentState::SigningIn;
        row.detail = super::agent::SIGNING_IN.into();
        row.account = Some("default".into());
    }
}
