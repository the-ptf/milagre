//! Settings › Church › Angelo (`settings/OrchestratorSettings.tsx` and its `Orchestrator*` parts): the header that
//! turns Angelo on, then Starting tasks, Routing, Autopilot, Sidebar and notifications, Look and shortcut, Voice
//! calls, Projects and memory, Roles and models and Computers, and the Memory page under it. Everything saves at
//! once through the daemon's `orchestrator:*` methods.

pub mod babysit;
pub mod look;
pub mod memory;
pub mod model;
pub mod pages;
pub mod projects;
pub mod roles;
#[cfg(test)]
mod tests;

use rune::{El, Key, KeyEvent, TextEdit, Tx, col, row, text, text_input};
use serde_json::json;

use super::nav::Section;
use super::rows::{Opt, check, group, select_opts, setting};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, TEXT_22, weight};
use crate::ui::button::{DISABLED_OPACITY, IconButton};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::catalog::{self, PROVIDERS, provider_name};
use model::{
    AUTOPILOT, COMPUTER_PREFERENCES, START_DELAY_MAX_SECONDS, TASK_OUTCOMES, TASK_PERMISSION_MODES, VETO_SECONDS, computer_line, save,
};
pub use model::{Model, follow, load};

pub const HEADER_HINT: &str =
    "One box for every Project: it picks the Project, role, model and account, then runs the work as a Chat. Off keeps your tasks.";
pub const OFF_NOTE: &str = "Turn Angelo on to change the settings below.";
pub const VETO_WARNING: &str = "Always asks you before merging, pushing to main, deleting, deploying, paying or messaging someone.";

fn title(look: Look, trail: &[&str], back: &str, press: fn(&mut State)) -> El {
    let t = look.t;
    let mut heading = row().gap(8.0).center_y().min_w(0.0).role("heading").level(1);
    for (index, part) in trail.iter().enumerate() {
        if index > 0 {
            heading = heading.child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3));
        }
        let ink = if index + 1 < trail.len() { t.ink3 } else { t.ink };
        heading = heading.child(text(*part).font(look.ui(weight(TEXT_22, SEMIBOLD))).color(ink).nowrap());
    }
    let back = IconButton::new("settings/church-back", &icons::ARROW_LEFT_01, back)
        .on_press(move |s: &mut State, _: &mut Tx| press(s))
        .build(look);
    crate::settings::rows::settings_title(heading, Some(back), None, false, false)
}

fn header(look: Look, s: &State) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let on = angelo.enabled();
    let toggle = row()
        .key("settings/angelo-enabled")
        .role("checkbox")
        .label("Turn on Angelo")
        .checked(on)
        .focusable(true)
        .no_window_drag()
        .child(super::rows::check_box(look, on))
        .on_press(move |s: &mut State| save(s, json!({ "enabled": !on })));
    row()
        .key("settings/angelo-header")
        .mt(16.0)
        .w_full()
        .gap(12.0)
        .center_y()
        .px(16.0)
        .py(12.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(look::mascot(look, 40.0, angelo.str("mascotColor")))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(angelo.str("name").to_string()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink))
                .child(text(HEADER_HINT).hint12(look).w_full().wrap()),
        )
        .child(toggle)
}

fn delay_keys(s: &mut State, ev: &KeyEvent, _: &mut Tx) -> bool {
    if ev.key != Key::Escape {
        return false;
    }
    let angelo = &mut s.settings.pages.angelo;
    let focused = angelo.delay.focused;
    angelo.delay = TextEdit::new((angelo.number("startDelaySeconds").round() as u64).to_string());
    angelo.delay.focused = focused;
    true
}

/// `StartDelayField`: Enter or blur saves the whole seconds clamped to 0–600; empty puts the saved value back.
pub fn commit_delay(s: &mut State) {
    let angelo = &mut s.settings.pages.angelo;
    let saved = angelo.number("startDelaySeconds").round() as u64;
    let focused = angelo.delay.focused;
    let typed = angelo.delay.text.trim().to_string();
    let seconds =
        if typed.is_empty() { saved } else { typed.parse::<u64>().unwrap_or(START_DELAY_MAX_SECONDS).min(START_DELAY_MAX_SECONDS) };
    if seconds != saved {
        save(s, json!({ "startDelaySeconds": seconds }));
    }
    let angelo = &mut s.settings.pages.angelo;
    angelo.delay = TextEdit::new(seconds.to_string());
    angelo.delay.focused = focused;
}

fn delay_field(look: Look, s: &State) -> El {
    let t = look.t;
    let style = look.ui(weight(TEXT_13, REGULAR)).features("'tnum' 1");
    let input = text_input(&s.settings.pages.angelo.delay, style)
        .key("settings/angelo-start-delay")
        .label("Seconds before a task starts")
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .align(rune::Align::End)
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.settings.pages.angelo.delay)
        .on_input_change(|s: &mut State, _: &mut Tx| {
            let delay = &mut s.settings.pages.angelo.delay;
            if delay.text.chars().any(|c| !c.is_ascii_digit()) {
                let digits: String = delay.text.chars().filter(char::is_ascii_digit).collect();
                let focused = delay.focused;
                *delay = TextEdit::new(digits);
                delay.focused = focused;
            }
        })
        .on_input_key(delay_keys)
        .on_submit(|s: &mut State, _: &mut Tx| commit_delay(s))
        .on_focus_change(|s: &mut State, focused, _: &mut Tx| {
            if !focused {
                commit_delay(s);
            }
        });
    row()
        .key("settings/angelo-start-delay-box")
        .w(96.0)
        .h(CONTROL_MD)
        .px(10.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
        .child(text("s").quiet13(look))
}

fn options<T>(list: &[T], label: impl Fn(&T) -> String) -> Vec<Opt> {
    list.iter().map(|item| Opt::new(label(item))).collect()
}

pub(super) fn starting(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let outcome = TASK_OUTCOMES.iter().position(|(value, _, _)| *value == angelo.str("outcome")).unwrap_or(0);
    let permission = TASK_PERMISSION_MODES.iter().position(|(value, _, _)| *value == angelo.str("permissionMode")).unwrap_or(0);
    let mut rows = vec![check(
        look,
        s,
        "Start tasks on their own",
        Some("Off, every task waits after its brief until you choose Start now or Cancel"),
        angelo.flag("autoStart"),
        |s, on| save(s, json!({ "autoStart": on })),
    )];
    if angelo.flag("autoStart") {
        rows.push(setting(
            look,
            s,
            "Wait before starting",
            Some("Seconds to read the brief and Start now or Cancel; 0 starts at once"),
            delay_field(look, s),
        ));
    }
    let outcome_select = select_opts(
        look,
        s,
        "settings/angelo-outcome",
        "Required outcome",
        options(&TASK_OUTCOMES, |o| o.1.into()),
        outcome,
        180.0,
        layer,
        |s, i, _| save(s, json!({ "outcome": TASK_OUTCOMES[i].0 })),
    );
    rows.push(setting(look, s, "Required outcome", Some(TASK_OUTCOMES[outcome].2), outcome_select));
    let permission_select = select_opts(
        look,
        s,
        "settings/angelo-permission",
        "Permission mode",
        options(&TASK_PERMISSION_MODES, |o| o.1.into()),
        permission,
        180.0,
        layer,
        |s, i, _| save(s, json!({ "permissionMode": TASK_PERMISSION_MODES[i].0 })),
    );
    rows.push(setting(look, s, "Permission mode", Some(TASK_PERMISSION_MODES[permission].2), permission_select));
    group(look, s, None, Some("Outcome and permission mode apply to new tasks."), rows)
}

/// `modelOptions`: every model grouped by provider, with the saved one kept when no list has it.
fn model_select(look: Look, s: &State, key: &'static str, label: &'static str, setting_key: &'static str, layer: &mut Layer) -> El {
    let t = look.t;
    let list = roles::models(s);
    let (provider, model) = s.settings.pages.angelo.route(setting_key);
    let mut values: Vec<(&'static str, String)> = Vec::new();
    let mut opts = Vec::new();
    for known in PROVIDERS {
        for option in list.iter().filter(|option| option.provider == known) {
            values.push((known, option.id.to_string()));
            opts.push(Opt { group: Some(provider_name(known)), lead: Some(catalog::logo(known, 14.0, t.ink2)), ..Opt::new(option.name) });
        }
    }
    if !provider.is_empty() && !model.is_empty() && !values.iter().any(|(p, m)| *p == provider && *m == model) {
        let known = PROVIDERS.into_iter().find(|p| *p == provider).unwrap_or("claude");
        values.push((known, model.clone()));
        opts.push(Opt {
            group: Some(provider_name(known)),
            lead: Some(catalog::logo(known, 14.0, t.ink2)),
            ..Opt::new(roles::model_name(&list, &model))
        });
    }
    let selected = values.iter().position(|(p, m)| *p == provider && *m == model).unwrap_or(0);
    select_opts(look, s, key, label, opts, selected, 240.0, layer, move |s, i, _| {
        if let Some((provider, model)) = values.get(i) {
            save(s, json!({ setting_key: { "provider": provider, "model": model } }));
        }
    })
}

pub(super) fn routing(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let unsure = [("ask", "Ask me"), ("guess", "Best guess")];
    let accounts = [("least-used", "Least used today"), ("project", "The Project's account")];
    let unsure_index = usize::from(angelo.str("whenUnsure") == "guess");
    let account_index = usize::from(angelo.str("account") == "project");
    let unsure_select = select_opts(
        look,
        s,
        "settings/angelo-unsure",
        "When no Project fits",
        options(&unsure, |o| o.1.into()),
        unsure_index,
        180.0,
        layer,
        move |s, i, _| save(s, json!({ "whenUnsure": unsure[i].0 })),
    );
    let account_select = select_opts(
        look,
        s,
        "settings/angelo-account",
        "Account",
        options(&accounts, |o| o.1.into()),
        account_index,
        180.0,
        layer,
        move |s, i, _| save(s, json!({ "account": accounts[i].0 })),
    );
    group(
        look,
        s,
        None,
        None,
        vec![
            setting(
                look,
                s,
                "Router model",
                Some("Reads your prompt, notes and Project hints, on your account"),
                model_select(look, s, "settings/angelo-router", "Router model", "router", layer),
            ),
            setting(
                look,
                s,
                "Assistant model",
                Some("Answers with your Connectors, the web or files"),
                model_select(look, s, "settings/angelo-assistant", "Assistant model", "assistant", layer),
            ),
            setting(
                look,
                s,
                "When no Project fits",
                Some(if unsure_index == 0 {
                    "The task waits in Needs you until you pick"
                } else {
                    "Runs in the closest match; you can re-route it"
                }),
                unsure_select,
            ),
            setting(
                look,
                s,
                "Account",
                Some(if account_index == 0 {
                    "Spreads work and skips an account at its limit"
                } else {
                    "Uses the account each Project already picked"
                }),
                account_select,
            ),
        ],
    )
}

pub(super) fn autopilot(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let mode = angelo.str("autopilot");
    let index = AUTOPILOT.iter().position(|(value, _)| *value == mode).unwrap_or(0);
    let description = match AUTOPILOT[index].0 {
        "answer" => "Answers in the tasks it started and notes why. You can undo any answer.",
        "ask" => "Proposes an answer and waits for your OK.",
        _ => "Every question and approval waits for you.",
    };
    let select = select_opts(
        look,
        s,
        "settings/angelo-autopilot",
        "Answer threads for me",
        options(&AUTOPILOT, |o| o.1.into()),
        index,
        180.0,
        layer,
        |s, i, _| save(s, json!({ "autopilot": AUTOPILOT[i].0 })),
    );
    let mut rows = vec![setting(look, s, "Answer threads for me", Some(description), select)];
    let on = AUTOPILOT[index].0 != "off";
    if on {
        let seconds = angelo.number("vetoSeconds").round() as u64;
        let veto = VETO_SECONDS.iter().position(|(value, _)| *value == seconds).unwrap_or(1);
        let select = select_opts(
            look,
            s,
            "settings/angelo-veto",
            "Time to veto",
            options(&VETO_SECONDS, |o| o.1.into()),
            veto,
            180.0,
            layer,
            |s, i, _| save(s, json!({ "vetoSeconds": VETO_SECONDS[i].0 })),
        );
        rows.push(setting(look, s, "Time to veto", Some("How long it waits when unsure, so you can step in"), select));
    }
    let warning = on.then(|| {
        row()
            .key("settings/angelo-veto-warning")
            .mt(8.0)
            .px(4.0)
            .gap(8.0)
            .items_start()
            .child(icons::glyph(&icons::SHIELD_ALERT, IconSize::S14, t.orange).mt(1.0))
            .child(text(VETO_WARNING).hint12(look).grow(1.0).min_w(0.0).wrap())
    });
    group(look, s, None, None, rows).children(warning)
}

pub(super) fn sidebar(look: Look, s: &State) -> El {
    let angelo = &s.settings.pages.angelo;
    group(
        look,
        s,
        None,
        None,
        vec![
            check(
                look,
                s,
                "Notify me when a task needs me",
                Some("Approvals and questions from any task"),
                angelo.flag("notify"),
                |s, on| save(s, json!({ "notify": on })),
            ),
            check(
                look,
                s,
                "Keep task Chats out of the sidebar",
                Some("Move one there from its card or its Chat"),
                angelo.flag("hideTaskChats"),
                |s, on| save(s, json!({ "hideTaskChats": on })),
            ),
            check(
                look,
                s,
                "Open Today links on GitHub",
                Some("Open pull requests and GitHub issues in your default browser"),
                angelo.flag("todayOpenOnGithub"),
                |s, on| save(s, json!({ "todayOpenOnGithub": on })),
            ),
            check(
                look,
                s,
                "Show the board",
                Some("Adds a Chat and Board switch to Angelo's page"),
                !angelo.flag("boardHidden"),
                |s, on| save(s, json!({ "boardHidden": !on })),
            ),
        ],
    )
}

pub(super) fn computers(look: Look, s: &State, layer: &mut Layer) -> Option<El> {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let list = angelo.computers.as_deref().unwrap_or_default();
    if angelo.computers.as_ref().is_some_and(Vec::is_empty) {
        return None;
    }
    let use_others = angelo.flag("useOtherComputers");
    let preferences = angelo.object("computerPreferences");
    let mut rows = vec![check(
        look,
        s,
        "Use other computers",
        Some("When a Project is on several computers, a task runs where there is the most room"),
        use_others,
        |s, on| save(s, json!({ "useOtherComputers": on })),
    )];
    for computer in list {
        let current = preferences.get(&computer.id).and_then(|value| value.as_str()).unwrap_or("normal");
        let index = COMPUTER_PREFERENCES.iter().position(|(value, _)| *value == current).unwrap_or(1);
        let label = format!("How often to use {}", computer.name);
        let key = format!("settings/angelo-computer/{}", computer.id);
        let control = if use_others {
            let id = computer.id.clone();
            select_opts(look, s, &key, &label, options(&COMPUTER_PREFERENCES, |o| o.1.into()), index, 180.0, layer, move |s, i, _| {
                let mut preferences = s.settings.pages.angelo.object("computerPreferences");
                preferences.insert(id.clone(), json!(COMPUTER_PREFERENCES[i].0));
                save(s, json!({ "computerPreferences": preferences }));
            })
        } else {
            row()
                .key(format!("{key}-value"))
                .label(format!("{label}: {}", COMPUTER_PREFERENCES[index].1))
                .h(CONTROL_MD)
                .pl(12.0)
                .pr(8.0)
                .gap(8.0)
                .center_y()
                .radius(RADIUS_CONTROL)
                .fill(t.surface)
                .border(1.0, t.line)
                .child(text(COMPUTER_PREFERENCES[index].1).regular13(look))
                .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3))
                .disabled(true)
        };
        rows.push(
            row()
                .key(format!("settings/angelo-computer-row/{}", computer.id))
                .min_h(48.0)
                .w_full()
                .px(16.0)
                .py(8.0)
                .gap(12.0)
                .center_y()
                .opacity(if use_others { 1.0 } else { DISABLED_OPACITY })
                .child(icons::glyph(&icons::COMPUTER, IconSize::S16, t.ink3))
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .gap(2.0)
                        .child(text(computer.name.clone()).medium13(look))
                        .child(text(computer_line(computer)).hint12(look)),
                )
                .child(control),
        );
    }
    Some(group(look, s, None, None, rows))
}

fn back_to_church(s: &mut State) {
    s.settings.angelo = false;
    s.settings.pages.angelo.page = None;
}

fn back_to_angelo(s: &mut State) {
    s.settings.pages.angelo.page = None;
}

fn error_line(look: Look, angelo: &Model) -> Option<El> {
    angelo.error.as_ref().map(|error| {
        text(error.clone())
            .key("settings/angelo-error")
            .font(look.ui(weight(TEXT_12, REGULAR)))
            .color(look.t.red_ink)
            .mt(12.0)
            .px(4.0)
            .w_full()
            .wrap()
    })
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    if let Some(sub) = angelo.page {
        let on = angelo.enabled() || sub.while_off();
        let mut page = col()
            .w_full()
            .key(if sub == pages::Page::Memory {
                "settings/angelo-memory-page".into()
            } else {
                format!("settings/angelo-page-{}", sub.key())
            })
            .child(title(look, &["Angelo", sub.title()], "Back to Angelo", back_to_angelo))
            .children(error_line(look, angelo));
        if !angelo.loaded {
            return page;
        }
        if !on {
            page = page.child(text(OFF_NOTE).hint12(look).px(4.0).pt(12.0));
        }
        let body = pages::body(look, s, sub, layer).opacity(if on { 1.0 } else { DISABLED_OPACITY });
        projects::hint_dialog(look, s, layer);
        return page.child(body);
    }
    let mut page = col().w_full().key("settings/angelo-page").child(title(look, &["Church", "Angelo"], "Back to Church", back_to_church));
    page = page.children(error_line(look, angelo));
    if !angelo.loaded {
        return page;
    }
    let on = angelo.enabled();
    page = page.child(header(look, s));
    if !on {
        page = page.child(text(OFF_NOTE).hint12(look).px(4.0).pt(12.0));
    }
    page.child(
        col()
            .key("settings/angelo-options")
            .w_full()
            .opacity(if on { 1.0 } else { DISABLED_OPACITY })
            .children(pages::main_groups(look, s)),
    )
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    crate::settings::scenes::open(s, Section::Experimental);
    s.settings_open_angelo();
}

/// A page under it.
pub fn scene_page(s: &mut State, page: pages::Page) {
    scene(s);
    s.settings.pages.angelo.page = Some(page);
}

/// The Memory page under it.
pub fn scene_memory(s: &mut State) {
    scene_page(s, pages::Page::Memory);
}

/// Ideas under it.
pub fn scene_ideas(s: &mut State) {
    scene_page(s, pages::Page::Ideas);
}

/// Starting tasks under it.
pub fn scene_starting(s: &mut State) {
    scene_page(s, pages::Page::Starting);
}

/// Stepping into Chats under it, with the babysit rows.
pub fn scene_stepping(s: &mut State) {
    scene_page(s, pages::Page::Stepping);
    s.babysit_read();
}

/// Babysitting under it.
pub fn scene_babysitting(s: &mut State) {
    scene_page(s, pages::Page::Babysitting);
}
