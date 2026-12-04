//! The Project page's Branches group (`ProjectGitSettings.tsx`): the branch name template and its example, the
//! username, dashes only, the base branch, tracking and the agent's instructions. Fields the repository sets show
//! read only.

use rune::{El, TextEdit, Tx, col, row, text};
use serde_json::{Map, Value, json};

use super::Model;
use super::branch_policy::{self as policy, Policy};
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::rows::{check_box, group, group_with, row_key, setting};
use crate::settings::worktrees::parts::{Field, field, mono12};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_LG, CONTROL_XS, RADIUS_CHIP};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};

/// What the group shows: what the host keeps and the draft being edited.
#[derive(Clone, Debug, Default)]
pub struct Branches {
    /// `BranchPolicySettings`: `effective`, `local` and `repository`.
    pub saved: Option<Value>,
    pub template: TextEdit,
    pub username: TextEdit,
    pub base: TextEdit,
    pub instructions: TextEdit,
    pub dashes_only: bool,
    pub track_base: bool,
    pub error: String,
}

impl Branches {
    pub fn read(answer: anyhow::Result<Value>) -> Branches {
        match answer {
            Ok(saved) => {
                let mut read = Branches::default();
                read.adopt(saved);
                read
            }
            Err(error) => Branches { error: format!("Couldn't read branch settings: {error}"), ..Branches::default() },
        }
    }

    fn adopt(&mut self, saved: Value) {
        let effective = Policy::of(&saved["effective"]);
        self.template = TextEdit::new(effective.template);
        self.username = TextEdit::new(effective.username);
        self.base = TextEdit::new(effective.base_branch);
        self.instructions = TextEdit::new(effective.instructions);
        self.dashes_only = effective.dashes_only;
        self.track_base = effective.track_base;
        self.saved = Some(saved);
    }

    /// The draft as typed.
    pub fn draft(&self) -> Policy {
        Policy {
            template: self.template.text.clone(),
            username: self.username.text.clone(),
            dashes_only: self.dashes_only,
            base_branch: self.base.text.clone(),
            track_base: self.track_base,
            instructions: self.instructions.text.clone(),
        }
    }

    fn saved_answer(&mut self, answer: anyhow::Result<Value>, adopt: bool) {
        match answer {
            Ok(saved) if adopt => {
                self.adopt(saved);
                self.error.clear();
            }
            Ok(saved) => {
                self.saved = Some(saved);
                self.error.clear();
            }
            Err(error) => self.error = format!("Couldn't save: {error}"),
        }
    }

    fn part(&self, which: &str) -> Map<String, Value> {
        self.saved.as_ref().and_then(|s| s[which].as_object().cloned()).unwrap_or_default()
    }

    fn repo_sets(&self, field: &str) -> bool {
        self.saved.as_ref().is_some_and(|s| s["repository"].get(field).is_some())
    }
}

fn page(s: &mut State) -> &mut Model {
    &mut s.settings.pages.projects
}

impl State {
    /// Saves the draft's overrides when they are valid and differ from what this computer keeps.
    pub fn branches_commit(&mut self) {
        let branches = &page(self).branches;
        if branches.saved.is_none() {
            return;
        }
        let draft = branches.draft();
        let problems = policy::check(&draft);
        if !problems.template.is_empty() || !problems.base_branch.is_empty() {
            return;
        }
        let local = policy::overrides(&branches.part("local"), &branches.part("repository"), &draft);
        if local == branches.part("local") {
            return;
        }
        self.branches_persist(Value::Object(local), false);
    }

    fn branches_persist(&mut self, local: Value, adopt: bool) {
        let path = page(self).path.clone();
        let shown = path.clone();
        self.settings_request("project/branches-save", LOCAL, "project-git:save", json!([path, local]), move |s, answer| {
            if page(s).path == shown {
                page(s).branches.saved_answer(answer, adopt);
            }
        });
    }

    pub fn branches_dashes(&mut self, on: bool) {
        page(self).branches.dashes_only = on;
        self.branches_commit();
    }

    pub fn branches_track(&mut self, on: bool) {
        page(self).branches.track_base = on;
        self.branches_commit();
    }

    /// Reset to defaults: this computer keeps nothing, and the draft shows what applies.
    pub fn branches_reset(&mut self) {
        self.branches_persist(json!({}), true);
    }

    /// A `{token}` at the template's caret.
    pub fn branches_token(&mut self, token: &str) {
        let template = &mut page(self).branches.template;
        let (value, caret) = policy::insert_token(&template.text, token, template.focus);
        let focused = template.focused;
        *template = TextEdit::new(value);
        template.anchor = caret;
        template.focus = caret;
        template.focused = focused;
        self.branches_typed();
    }

    /// A change typed into a Branches field: saved once typing pauses.
    pub fn branches_typed(&mut self) {
        self.timers.after("settings/project/branches-save", super::SAVE_AFTER, State::branches_commit);
    }
}

fn describe(branches: &Branches, field: &str, hint: &'static str) -> &'static str {
    if branches.repo_sets(field) { policy::REPOSITORY } else { hint }
}

fn error_line(look: Look, key: &str, words: &str) -> El {
    text(words.to_string()).key(key.to_string()).font(look.ui(TEXT_12)).color(look.t.red_ink).role("alert").w_full().wrap()
}

fn token_button(look: Look, token: &'static str) -> El {
    let t = look.t;
    let label = format!("{{{token}}}");
    row()
        .key(format!("settings/project/branch-token/{token}"))
        .role("button")
        .label(label.clone())
        .focusable(true)
        .h(CONTROL_XS)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .fill(t.field)
        .hover(t.hover)
        .no_window_drag()
        .on_press(move |s: &mut State| s.branches_token(token))
        .child(text(label).font(rune::TextStyle { size: 11.0, line_height: 16.0, ..look.ap.code() }).color(t.ink2).nowrap())
}

fn template_block(look: Look, branches: &Branches, check: &policy::Check) -> El {
    let t = look.t;
    let repo = branches.repo_sets("template");
    let spec = Field {
        key: "settings/project/branch-template",
        label: policy::TEMPLATE_LABEL,
        placeholder: policy::TEMPLATE_PLACEHOLDER,
        mono: true,
        locked: repo,
        invalid: !check.template.is_empty(),
        height: Some(CONTROL_LG),
        on_type: Some(State::branches_typed),
        ..Field::default()
    };
    let mut parts = row().w_full().flex_wrap().gap(8.0).center_y();
    if !repo {
        parts = parts.child(row().gap(4.0).children(policy::TOKENS.iter().map(|token| token_button(look, token))));
    }
    parts = parts.child(if check.template.is_empty() {
        row()
            .gap(8.0)
            .min_w(0.0)
            .child(text(policy::EXAMPLE).font(look.ui(TEXT_12)).color(t.ink3))
            .child(text(check.preview.clone()).key("settings/project/branch-preview").font(mono12(look)).color(t.ink).wrap())
    } else {
        error_line(look, "settings/project/branch-template-error", &check.template)
    });
    col()
        .key(row_key(policy::TEMPLATE_LABEL))
        .role("group")
        .label(policy::TEMPLATE_LABEL)
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(8.0)
        .child(
            col()
                .w_full()
                .gap(2.0)
                .child(text(policy::TEMPLATE_LABEL).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(describe(branches, "template", policy::TEMPLATE_HINT)).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
        )
        .child(field(
            look,
            spec,
            &branches.template,
            |s: &mut State| &mut s.settings.pages.projects.branches.template,
            State::branches_commit,
        ))
        .child(parts)
}

fn flag(look: Look, s: &State, title: &str, hint: &str, on: bool, locked: bool, set: fn(&mut State, bool)) -> El {
    if !locked {
        return crate::settings::rows::check(look, s, title, Some(hint), on, set);
    }
    let control = rune::el().key(format!("{}/box", row_key(title))).opacity(0.4).child(check_box(look, on));
    setting(look, s, title, Some(hint), control).role("checkbox").checked(on).disabled(true)
}

fn short_field(look: Look, branches: &Branches, key: &'static str, label: &'static str, placeholder: &'static str, invalid: bool) -> El {
    let (edit, repo) = match key {
        "username" => (&branches.username, branches.repo_sets("username")),
        _ => (&branches.base, branches.repo_sets("baseBranch")),
    };
    let full = format!("settings/project/branch-{key}");
    let spec = Field {
        key: &full,
        label,
        placeholder,
        mono: true,
        locked: repo,
        invalid,
        width: Some(240.0),
        on_type: Some(State::branches_typed),
        ..Field::default()
    };
    if key == "username" {
        field(look, spec, edit, |s: &mut State| &mut s.settings.pages.projects.branches.username, State::branches_commit)
    } else {
        field(look, spec, edit, |s: &mut State| &mut s.settings.pages.projects.branches.base, State::branches_commit)
    }
}

/// The Branches group: "Loading…" or the read error until the host answers.
pub fn view(look: Look, s: &State) -> El {
    let t = look.t;
    let branches = &s.settings.pages.projects.branches;
    if branches.saved.is_none() {
        let body = if branches.error.is_empty() {
            text("Loading…").font(look.ui(TEXT_12)).color(t.ink3)
        } else {
            error_line(look, "settings/project/branches-error", &branches.error)
        };
        return group(look, s, Some(policy::TITLE), None, vec![col().w_full().px(16.0).py(12.0).child(body)]);
    }
    let check = policy::check(&branches.draft());
    let reset = (!branches.part("local").is_empty()).then(|| {
        Button::new("settings/project/branch-reset", policy::RESET)
            .variant(Variant::Link)
            .size(Size::Xs)
            .on_press(|s: &mut State, _: &mut Tx| s.branches_reset())
            .build(look)
    });
    let username = setting(
        look,
        s,
        policy::USERNAME_LABEL,
        Some(describe(branches, "username", policy::USERNAME_HINT)),
        short_field(look, branches, "username", policy::USERNAME_LABEL, policy::USERNAME_PLACEHOLDER, false),
    );
    let base = setting(
        look,
        s,
        policy::BASE_LABEL,
        Some(describe(branches, "baseBranch", policy::BASE_HINT)),
        short_field(look, branches, "base", policy::BASE_LABEL, policy::BASE_PLACEHOLDER, !check.base_branch.is_empty()),
    );
    let base = if check.base_branch.is_empty() {
        base
    } else {
        col().w_full().child(base).child(col().w_full().px(16.0).pb(12.0).mt(-4.0).child(error_line(
            look,
            "settings/project/branch-base-error",
            &check.base_branch,
        )))
    };
    let spec = Field {
        key: "settings/project/branch-instructions",
        label: policy::INSTRUCTIONS_LABEL,
        placeholder: policy::INSTRUCTIONS_PLACEHOLDER,
        rows: Some(3),
        locked: branches.repo_sets("instructions"),
        max_len: Some(10_000),
        on_type: Some(State::branches_typed),
        ..Field::default()
    };
    let instructions = col()
        .key(row_key(policy::INSTRUCTIONS_LABEL))
        .role("group")
        .label(policy::INSTRUCTIONS_LABEL)
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(8.0)
        .child(col().w_full().gap(2.0).child(text(policy::INSTRUCTIONS_LABEL).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).child(
            text(describe(branches, "instructions", policy::INSTRUCTIONS_HINT)).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap(),
        ))
        .child(field(
            look,
            spec,
            &branches.instructions,
            |s: &mut State| &mut s.settings.pages.projects.branches.instructions,
            State::branches_commit,
        ));
    let mut rows = vec![
        template_block(look, branches, &check),
        username,
        flag(
            look,
            s,
            policy::DASHES_LABEL,
            describe(branches, "dashesOnly", policy::DASHES_HINT),
            branches.dashes_only,
            branches.repo_sets("dashesOnly"),
            State::branches_dashes,
        ),
        base,
        flag(
            look,
            s,
            policy::TRACK_LABEL,
            describe(branches, "trackBase", policy::TRACK_HINT),
            branches.track_base,
            branches.repo_sets("trackBase"),
            State::branches_track,
        ),
        instructions,
    ];
    if !branches.error.is_empty() {
        rows.push(col().w_full().px(16.0).py(12.0).child(error_line(look, "settings/project/branches-error", &branches.error)));
    }
    group_with(look, s, Some(policy::TITLE), reset, Some(policy::FOOTER), rows)
}
