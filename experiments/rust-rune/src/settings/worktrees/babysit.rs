//! Babysit PRs (`settings/BabysitPrsSettings.tsx`, `@milagre/shared/babysit`): the row on the Worktrees page and the
//! sub-page it opens, read and saved through `babysit:settings:read` and `babysit:settings:save`.

use rune::{El, TextEdit, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::parts::{Field, SaveState, disabled_select, field, plural, save_mark};
use crate::app::State;
use crate::data::LOCAL;
use crate::data::settings_host::worktrees::babysit_defaults;
use crate::icons::{self, IconSize};
use crate::settings::rows::{check, check_box, group, group_with, page_title, row_key, select_w, setting};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_SM, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;
use rune::Icon;

pub const ROW_TITLE: &str = "Babysit PRs";
pub const ROW_HINT: &str = "Watch every PR a Chat opens and fix review comments, failed checks and conflicts.";
const READ_ERROR: &str = "Could not read the Babysit PRs settings.";
const SAVE_ERROR: &str = "Could not change this setting.";
const INTERVAL: [u64; 6] = [1, 2, 5, 10, 15, 30];
const DAYS: [u64; 5] = [1, 3, 7, 14, 30];
const FAILURES: [u64; 3] = [2, 3, 5];
const WAKE: [(&str, &str); 4] =
    [("comments", "Review comments"), ("checks", "Failed checks"), ("conflicts", "Merge conflicts"), ("behind", "Branch behind base")];

struct Level {
    level: u64,
    title: &'static str,
    description: &'static str,
    steps: &'static [&'static str],
}

const LEVELS: [Level; 5] = [
    Level { level: 1, title: "Report only", description: "Posts what's wrong in the Chat and changes nothing.", steps: &["report"] },
    Level {
        level: 2,
        title: "Fix, don't push",
        description: "Fixes it in the Worktree and stops for you to look before anything reaches GitHub.",
        steps: &["fix"],
    },
    Level { level: 3, title: "Fix and push", description: "Commits the fix and pushes the branch.", steps: &["fix", "push"] },
    Level {
        level: 4,
        title: "Fix, push and reply",
        description: "Also replies on each review thread it addressed, with the commit that fixed it.",
        steps: &["fix", "push", "reply"],
    },
    Level {
        level: 5,
        title: "Fix, push, reply and re-request review",
        description: "Then asks the reviewers who left changes to look again.",
        steps: &["fix", "push", "reply", "rerequest"],
    },
];

fn step(step: &str) -> (&'static Icon, &'static str) {
    match step {
        "report" => (&icons::FILE_01, "Report"),
        "fix" => (&icons::WRENCH_01, "Fix"),
        "push" => (&icons::UPLOAD_01, "Push"),
        "reply" => (&icons::MESSAGE_01, "Reply"),
        _ => (&icons::USER_CHECK_01, "Re-request review"),
    }
}

/// The sub-page's state: the settings as last read or saved, and the two autosaved texts.
#[derive(Clone, Debug, Default)]
pub struct Babysit {
    pub open: bool,
    pub settings: Option<Value>,
    pub error: Option<String>,
    pub own_rule: TextEdit,
    pub own_rule_state: SaveState,
    pub instructions: TextEdit,
    pub instructions_state: SaveState,
}

impl Babysit {
    fn on(&self, key: &str) -> bool {
        self.settings.as_ref().and_then(|s| s[key].as_bool()).unwrap_or(false)
    }

    fn num(&self, key: &str) -> u64 {
        self.settings.as_ref().and_then(|s| s[key].as_u64()).unwrap_or(0)
    }

    fn nested(&self, key: &str, field: &str) -> Value {
        self.settings.as_ref().map_or(Value::Null, |s| s[key][field].clone())
    }

    fn take(&mut self, settings: Value) {
        self.own_rule = TextEdit::new(settings["ownRuleText"].as_str().unwrap_or_default());
        self.instructions = TextEdit::new(settings["instructions"].as_str().unwrap_or_default());
        self.settings = Some(settings);
    }
}

fn babysit(s: &mut State) -> &mut Babysit {
    &mut s.settings.pages.worktrees.babysit
}

/// `toggleBabysitWake`: `kind` flipped, in the fixed order.
pub fn toggle_wake(wake: &[String], kind: &str) -> Vec<String> {
    let on = |item: &str| if item == kind { !wake.iter().any(|w| w == kind) } else { wake.iter().any(|w| w == item) };
    WAKE.iter().map(|(item, _)| *item).filter(|item| on(item)).map(str::to_string).collect()
}

impl State {
    /// Reads the settings, for the row's On or Off and the sub-page.
    pub fn babysit_read(&mut self) {
        self.settings_request("babysit/read", LOCAL, "babysit:settings:read", json!([]), |s, answer| {
            let page = babysit(s);
            match answer {
                Ok(settings) => page.take(settings),
                Err(_) => page.error = Some(READ_ERROR.into()),
            }
        });
    }

    pub fn babysit_open(&mut self, open: bool) {
        babysit(self).open = open;
        if open {
            self.babysit_read();
        }
    }

    /// Saves `patch` and shows the settings the host answers with; a failed save keeps what was shown.
    pub fn babysit_change(&mut self, patch: Value) {
        self.babysit_save(patch, |_, _| {});
    }

    /// [`State::babysit_change`], then `then` with whether it saved.
    fn babysit_save(&mut self, patch: Value, then: impl FnOnce(&mut State, bool) + 'static) {
        let keys: Vec<&str> = patch.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
        let slot = format!("babysit/save/{}", keys.join(","));
        self.settings_request(slot, LOCAL, "babysit:settings:save", json!([patch]), |s, answer| {
            let page = babysit(s);
            let saved = match answer {
                Ok(settings) => {
                    let (rule, instructions) = (page.own_rule.clone(), page.instructions.clone());
                    page.take(settings);
                    page.own_rule = rule;
                    page.instructions = instructions;
                    page.error = None;
                    true
                }
                Err(_) => {
                    page.error = Some(SAVE_ERROR.into());
                    false
                }
            };
            then(s, saved);
        });
    }

    /// Saves Your own rule's text when it changed.
    pub fn babysit_commit_rule(&mut self) {
        let page = babysit(self);
        let text = page.own_rule.text.clone();
        if page.settings.as_ref().and_then(|s| s["ownRuleText"].as_str()) == Some(text.as_str()) {
            return;
        }
        self.babysit_save(json!({ "ownRuleText": text }), |s, saved| {
            babysit(s).own_rule_state = if saved { SaveState::Saved } else { SaveState::Error };
        });
    }

    /// Saves Your instructions when they changed.
    pub fn babysit_commit_instructions(&mut self) {
        let page = babysit(self);
        let text = page.instructions.text.clone();
        if page.settings.as_ref().and_then(|s| s["instructions"].as_str()) == Some(text.as_str()) {
            return;
        }
        self.babysit_save(json!({ "instructions": text }), |s, saved| {
            babysit(s).instructions_state = if saved { SaveState::Saved } else { SaveState::Error };
        });
    }

    /// Reset all to defaults.
    pub fn babysit_reset(&mut self) {
        self.babysit_save(babysit_defaults(), |s, saved| {
            if saved {
                let page = babysit(s);
                page.own_rule = TextEdit::new("");
                page.instructions = TextEdit::new("");
                page.own_rule_state = SaveState::Idle;
                page.instructions_state = SaveState::Idle;
            }
        });
    }

    pub fn babysit_toggle_wake(&mut self, kind: &str) {
        let wake: Vec<String> = babysit(self)
            .settings
            .as_ref()
            .map(|s| s["wake"].as_array().into_iter().flatten().filter_map(|w| w.as_str().map(str::to_string)).collect())
            .unwrap_or_default();
        self.babysit_change(json!({ "wake": toggle_wake(&wake, kind) }));
    }

    fn babysit_nested(&mut self, key: &str, field: &str, value: Value) {
        let mut current = babysit(self).settings.as_ref().map_or(json!({}), |s| s[key].clone());
        current[field] = value;
        self.babysit_change(json!({ key: current }));
    }
}

/// The row on the Worktrees page: On or Off, and an arrow into the sub-page.
pub fn row_button(look: Look, s: &State) -> El {
    let t = look.t;
    let page = &s.settings.pages.worktrees.babysit;
    let state = page.settings.as_ref().map(|_| if page.on("enabled") { "On" } else { "Off" });
    setting(
        look,
        s,
        ROW_TITLE,
        Some(ROW_HINT),
        row().gap(4.0).center_y().children(state.map(|w| text(w).font(look.ui(TEXT_13)).color(t.ink2))).child(icons::glyph(
            &icons::ARROW_RIGHT_01,
            IconSize::S16,
            t.ink3,
        )),
    )
    .role("button")
    .focusable(true)
    .no_window_drag()
    .hover(t.hover)
    .on_press(|s: &mut State| s.babysit_open(true))
}

fn wake_chip(look: Look, kind: &'static str, label: &str, on: bool) -> El {
    let t = look.t;
    let ink = if on { t.on_ink } else { t.ink2 };
    let chip = row()
        .key(format!("settings/babysit/wake/{kind}"))
        .role("button")
        .label(label)
        .checked(on)
        .focusable(true)
        .h(CONTROL_SM)
        .pl(8.0)
        .pr(10.0)
        .gap(6.0)
        .center_y()
        .radius(14.0)
        .no_window_drag()
        .child(icons::glyph(if on { &icons::TICK_02 } else { &icons::ADD_01 }, IconSize::S14, ink))
        .child(text(label.to_string()).font(look.ui(weight(TEXT_12, if on { SEMIBOLD } else { MEDIUM }))).color(ink).nowrap())
        .on_press(move |s: &mut State| s.babysit_toggle_wake(kind));
    if on { chip.fill(t.ink) } else { with_shadows(chip.fill(t.surface), shadow_btn(t)) }
}

fn step_pill(look: Look, steps: &[&str], selected: bool) -> El {
    let t = look.t;
    let names: Vec<&str> = steps.iter().map(|s| step(s).1).collect();
    let mut pill = row().role("img").label(names.join(" → ")).h(24.0).px(6.0).gap(2.0).center_y().radius(12.0).fill(t.field);
    for (i, name) in steps.iter().enumerate() {
        if i > 0 {
            pill = pill.child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S12, t.ink3));
        }
        pill = pill.child(icons::glyph(step(name).0, IconSize::S14, if selected { t.ink } else { t.ink2 }));
    }
    pill
}

fn radio_dot(look: Look, on: bool) -> El {
    let t = look.t;
    let b = el().size(16.0, 16.0).radius(8.0).center().a11y_hidden();
    if on { b.fill(t.ink).child(el().size(8.0, 8.0).radius(4.0).fill(t.on_ink)) } else { b.fill(t.surface).border(1.0, t.ink3) }
}

fn levels(look: Look, page: &Babysit) -> El {
    let t = look.t;
    let current = page.num("level");
    let mut list = col().key("settings/babysit/levels").role("radiogroup").label("When something needs fixing").focus_group().padding(6.0);
    for entry in &LEVELS {
        let on = entry.level == current;
        let level = entry.level;
        let mut title = row().gap(8.0).center_y().child(text(entry.title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink));
        if level == 3 {
            title = title.child(
                el().px(6.0)
                    .py(1.0)
                    .radius(RADIUS_INLINE)
                    .fill(t.field)
                    .child(text("Default").font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2)),
            );
        }
        list = list.child(
            row()
                .key(format!("settings/babysit/level/{level}"))
                .role("radio")
                .label(entry.title)
                .description(entry.description)
                .checked(on)
                .focusable(true)
                .focus_selected(on)
                .px(8.0)
                .py(6.0)
                .gap(12.0)
                .center_y()
                .radius(RADIUS_INLINE)
                .hover(t.hover)
                .no_window_drag()
                .child(radio_dot(look, on))
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .gap(2.0)
                        .child(title)
                        .child(text(entry.description).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
                )
                .child(step_pill(look, entry.steps, on))
                .on_press(move |s: &mut State| {
                    s.babysit_change(json!({ "level": level }));
                }),
        );
    }
    list
}

/// `StopRow`: a checkbox, its label and description, and what sits at its right edge; anything under it below.
fn stop_row(
    look: Look,
    title: &str,
    description: Option<&str>,
    on: bool,
    toggle: Option<fn(&mut State, bool)>,
    trailing: Option<El>,
) -> El {
    let t = look.t;
    let mut r = row()
        .key(row_key(title))
        .role("checkbox")
        .label(title)
        .checked(on)
        .min_h(24.0)
        .w_full()
        .gap(12.0)
        .center_y()
        .no_window_drag()
        .child(check_box(look, on))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(title.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w_full().wrap())
                .children(description.map(|d| text(d.to_string()).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap())),
        )
        .children(trailing);
    r = match toggle {
        Some(toggle) => r.focusable(true).on_press(move |s: &mut State| toggle(s, !on)),
        None => r.disabled(true),
    };
    r
}

fn padded(rows: El) -> El {
    col().w_full().gap(8.0).px(16.0).py(12.0).child(rows)
}

#[allow(clippy::too_many_arguments)]
fn count_select(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    on: bool,
    value: u64,
    values: &[u64],
    unit: &str,
    layer: &mut Layer,
    set: fn(&mut State, u64),
) -> El {
    let labels: Vec<String> = values.iter().map(|v| plural(*v, unit)).collect();
    let selected = values.iter().position(|v| *v == value).unwrap_or(0);
    if !on {
        return disabled_select(look, key, label, &labels[selected]);
    }
    let options: Vec<&str> = labels.iter().map(String::as_str).collect();
    let values = values.to_vec();
    select_w(look, s, key, label, &options, selected, 120.0, layer, move |s: &mut State, i, _: &mut Tx| set(s, values[i]))
}

fn stop_group(look: Look, s: &State, page: &Babysit, layer: &mut Layer) -> El {
    let t = look.t;
    let days_on = page.nested("stopAfterDays", "on").as_bool().unwrap_or(false);
    let fails_on = page.nested("stopAfterFailures", "on").as_bool().unwrap_or(false);
    let days = count_select(
        look,
        s,
        "settings/babysit/days",
        "Watch the PR for",
        days_on,
        page.nested("stopAfterDays", "days").as_u64().unwrap_or(7),
        &DAYS,
        "day",
        layer,
        |s, v| s.babysit_nested("stopAfterDays", "days", json!(v)),
    );
    let fails = count_select(
        look,
        s,
        "settings/babysit/failures",
        "Failed to fix the same problem",
        fails_on,
        page.nested("stopAfterFailures", "times").as_u64().unwrap_or(3),
        &FAILURES,
        "time",
        layer,
        |s, v| s.babysit_nested("stopAfterFailures", "times", json!(v)),
    );
    let own = page.on("ownRule");
    let mut own_rule = col().w_full().gap(8.0).child(stop_row(
        look,
        "Your own rule",
        Some("The agent checks it each time it wakes and ends the Heartbeat when it holds."),
        own,
        Some(|s, on| {
            s.babysit_change(json!({ "ownRule": on }));
        }),
        None,
    ));
    if own {
        let spec = Field { key: "settings/babysit/own-rule", label: "Your own rule", max_len: Some(300), ..Field::default() };
        own_rule = own_rule
            .child(field(look, spec, &page.own_rule, |s: &mut State| &mut babysit(s).own_rule, State::babysit_commit_rule))
            .children(
                (page.own_rule_state == SaveState::Error).then(|| text("Not saved").font(look.ui(TEXT_12)).color(t.red_ink).role("alert")),
            );
    }
    let rows = vec![
        padded(stop_row(look, "The PR is merged or closed", None, true, None, Some(text("Always").font(look.ui(TEXT_13)).color(t.ink3)))),
        padded(stop_row(
            look,
            "Checks pass and the PR is approved",
            Some("Nothing left to address. A comment that lands after this goes unwatched."),
            page.on("stopWhenGreen"),
            Some(|s, on| {
                s.babysit_change(json!({ "stopWhenGreen": on }));
            }),
            None,
        )),
        padded(stop_row(
            look,
            "It has watched the PR for",
            None,
            days_on,
            Some(|s, on| s.babysit_nested("stopAfterDays", "on", json!(on))),
            Some(days),
        )),
        padded(stop_row(
            look,
            "It failed to fix the same problem",
            None,
            fails_on,
            Some(|s, on| s.babysit_nested("stopAfterFailures", "on", json!(on))),
            Some(fails),
        )),
        padded(own_rule),
    ];
    group(look, s, Some("Stop babysitting when"), None, rows)
}

fn form(look: Look, s: &State, page: &Babysit, layer: &mut Layer) -> Vec<El> {
    let t = look.t;
    let reset = Button::new("settings/babysit/reset", "Reset all to defaults")
        .variant(Variant::Link)
        .size(Size::Xs)
        .on_press(|s: &mut State, _: &mut Tx| s.babysit_reset())
        .build(look);
    let interval: Vec<String> = INTERVAL.iter().map(|v| plural(*v, "minute")).collect();
    let interval_labels: Vec<&str> = interval.iter().map(String::as_str).collect();
    let picked = INTERVAL.iter().position(|v| *v == page.num("intervalMinutes")).unwrap_or(0);
    let check_every = select_w(
        look,
        s,
        "settings/babysit/interval",
        "Check every",
        &interval_labels,
        picked,
        140.0,
        layer,
        |s: &mut State, i, _: &mut Tx| {
            s.babysit_change(json!({ "intervalMinutes": INTERVAL[i] }));
        },
    );
    let wake: Vec<String> = page
        .settings
        .as_ref()
        .map(|v| v["wake"].as_array().into_iter().flatten().filter_map(|w| w.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let chips = WAKE.iter().fold(row().role("group").label("Wake the agent for").gap(6.0).flex_wrap(), |r, (kind, label)| {
        r.child(wake_chip(look, kind, label, wake.iter().any(|w| w == kind)))
    });
    let first = group_with(
        look,
        s,
        Some("Babysit PRs"),
        Some(reset),
        None,
        vec![
            check(
                look,
                s,
                "Babysit new PRs",
                Some(
                    "Off by default. When a Chat opens a PR, Milagre adds a Heartbeat to that Chat and watches the PR until it's done. Angelo task Chats still on the board are always babysat.",
                ),
                page.on("enabled"),
                |s, on| {
                    s.babysit_change(json!({ "enabled": on }));
                },
            ),
            setting(
                look,
                s,
                "Check every",
                Some(
                    "Milagre asks GitHub itself on this interval. The agent only wakes when something new shows up, so idle PRs cost nothing.",
                ),
                check_every,
            ),
            col()
                .key(row_key("Wake the agent for"))
                .w_full()
                .gap(8.0)
                .px(16.0)
                .py(12.0)
                .child(text("Wake the agent for").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(chips),
        ],
    );
    let second = group(
        look,
        s,
        Some("When something needs fixing"),
        Some("Each PR keeps the settings it started with: changes here apply to PRs opened afterwards."),
        vec![
            levels(look, page),
            check(
                look,
                s,
                "Resolve threads it answered",
                Some("On by default. After replying on a thread, the agent marks it resolved."),
                page.on("resolveThreads"),
                |s, on| {
                    s.babysit_change(json!({ "resolveThreads": on }));
                },
            ),
        ],
    );
    let spec =
        Field { key: "settings/babysit/instructions", label: "Your instructions", rows: Some(5), max_len: Some(4000), ..Field::default() };
    let instructions = col()
        .w_full()
        .gap(8.0)
        .padding(16.0)
        .child(field(look, spec, &page.instructions, |s: &mut State| &mut babysit(s).instructions, State::babysit_commit_instructions))
        .child(row().min_h(16.0).w_full().justify_end().children(save_mark(
            look,
            "settings/babysit/instructions-saved",
            page.instructions_state,
        )));
    vec![first, second, stop_group(look, s, page, layer), group(look, s, Some("Your instructions"), None, vec![instructions])]
}

/// The sub-page: Worktrees › Babysit PRs.
pub fn page(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let page = &s.settings.pages.worktrees.babysit;
    let back = crate::ui::icon_button(look, "settings/babysit/back", &icons::ARROW_LEFT_01, "Back to Worktrees", CONTROL_SM)
        .on_press(|s: &mut State| s.babysit_open(false));
    let title = row()
        .gap(8.0)
        .center_y()
        .min_w(0.0)
        .role("heading")
        .level(1)
        .label("Worktrees › Babysit PRs")
        .child(text("Worktrees").font(look.ui(weight(TEXT_22, SEMIBOLD))).color(t.ink3))
        .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3))
        .child(page_title(look, ROW_TITLE).a11y_hidden());
    let mut c = col().key("settings/babysit").w_full().child(row().gap(12.0).center_y().child(back).child(title));
    if let Some(error) = &page.error {
        c = c.child(text(error.clone()).font(look.ui(TEXT_12)).color(t.red_ink).role("alert").mt(12.0).px(4.0).w_full().wrap());
    }
    if page.settings.is_some() {
        c = c.children(form(look, s, page, layer));
    }
    c
}
