//! The usage limit switches (`LimitAutoSwitchSetting.tsx`) and the Project account switch
//! (`ProjectAccountsSettings.tsx`): which saved account each Project or Link uses on this computer.

use rune::{El, Tx, col, el, row, text};

use super::computer::{inline_error, sign_in_code, type_glyph};
use super::model::{AccountState, Scope, ScopeGroup};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::capabilities::provider_capabilities;
use crate::settings::rows::{Opt, check, group, row_key, select_menu, select_opts};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;
use crate::ui::project_tile;
use crate::workspace::chat::composer::catalog::{logo, provider_name};

pub const SWITCH_TITLE: &str = "Switch accounts at usage limits";
pub const SWITCH_DESCRIPTION: &str =
    "When a Chat hits its plan's usage limit, move its Project to the next signed-in account and continue.";
pub const RESUME_TITLE: &str = "Continue when the limit resets";
pub const RESUME_DESCRIPTION: &str =
    "When a Chat hits its plan's usage limit and no other account can take over, continue it at the reset time, up to a day later.";
pub const INTRO: &str = "Choose which saved accounts a Project or Link uses on this computer.";
pub const LINK_NOTE: &str = "This Link's accounts are independent of its member Projects.";
/// `CHATS_ACCOUNT_DETAIL`.
pub const CHATS_NOTE: &str = "Every quick Chat on this computer.";
pub const FOOTNOTE: &str = "Running replies keep their original account. The next turn uses the one chosen here.";
pub const MISSING: &str = "The assigned account is unavailable. Choose another saved account.";

fn with_error(description: &str, error: Option<&String>) -> String {
    match error {
        Some(error) => format!("{description} Could not save: {error}"),
        None => description.to_string(),
    }
}

/// The "Usage limits" group, once the switch has been read.
pub fn limits(s: &State, look: Look) -> Option<El> {
    let page = &s.settings.pages.accounts;
    let on = page.auto_switch?;
    let switch = with_error(SWITCH_DESCRIPTION, page.switch_error.as_ref());
    let mut rows = vec![check(look, s, SWITCH_TITLE, Some(&switch), on, |s, next| s.accounts_set_auto_switch(next))];
    if let Some(resume) = page.resume {
        let description = with_error(RESUME_DESCRIPTION, page.resume_error.as_ref());
        rows.push(check(look, s, RESUME_TITLE, Some(&description), resume, |s, next| s.accounts_set_resume(next)));
    }
    Some(group(look, s, Some("Usage limits"), None, rows))
}

fn chats_home_mark(look: Look) -> El {
    let t = look.t;
    el().size(24.0, 24.0).radius(RADIUS_CHIP).fill(t.ink).center().a11y_hidden().child(icons::glyph(
        &icons::BUBBLE_CHAT,
        IconSize::S14,
        t.on_ink,
    ))
}

fn avatar_stack(look: Look, scope: &Scope) -> El {
    scope.projects.iter().take(3).fold(row().gap(2.0).a11y_hidden(), |stack, name| {
        let initial: String = name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
        stack.child(project_tile(look, &initial, None, 18.0))
    })
}

fn retry(look: Look, key: &str, press: impl Fn(&mut State) + 'static) -> El {
    Button::new(key, "Retry").variant(Variant::Link).size(Size::Sm).on_press(move |s: &mut State, _: &mut Tx| press(s)).build(look)
}

fn scope_row(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let page = &s.settings.pages.accounts;
    let mut scopes: Vec<&Scope> = page.scopes.iter().flatten().collect();
    scopes.sort_by_key(|scope| scope.link);
    let chosen = scopes.iter().find(|scope| scope.key == page.scope).copied();
    let note = chosen.and_then(|scope| {
        if scope.link {
            Some(LINK_NOTE)
        } else if scope.chats_home {
            Some(CHATS_NOTE)
        } else {
            None
        }
    });
    let selected = scopes.iter().position(|scope| scope.key == page.scope).unwrap_or(0);
    let keys: Vec<String> = scopes.iter().map(|scope| scope.key.clone()).collect();
    let options = scopes
        .iter()
        .map(|scope| Opt {
            label: scope.name.clone(),
            group: Some(if scope.link { "Links" } else { "Projects" }),
            lead: Some(if scope.chats_home { chats_home_mark(look) } else { avatar_stack(look, scope) }),
            ..Opt::default()
        })
        .collect();
    let menu =
        select_opts(look, s, "settings/project-accounts/scope", "Project or Link", options, selected, 300.0, layer, move |s, i, _| {
            if let Some(key) = keys.get(i) {
                s.accounts_set_scope(key);
            }
        });
    row()
        .key(row_key("Project or Link"))
        .min_h(56.0)
        .px(16.0)
        .py(12.0)
        .gap(16.0)
        .center_y()
        .justify_between()
        .child(
            col()
                .min_w(0.0)
                .gap(2.0)
                .child(text("Project or Link").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .children(note.map(|note| text(note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap())),
        )
        .child(menu)
}

fn default_label(group: &ScopeGroup) -> Option<String> {
    group.default_account().map(|account| account.name().to_string())
}

fn account_options(look: Look, group: &ScopeGroup) -> (Vec<Opt>, Vec<Option<String>>) {
    let default = group.default_account();
    let mut options = vec![Opt {
        label: "Use computer default".into(),
        description: Some(default_label(group).unwrap_or_else(|| "No computer default".into())),
        lead: default.and_then(|account| type_glyph(look, account.plan.as_deref())),
        ..Opt::default()
    }];
    let mut ids = vec![None];
    if group.missing() && group.effective().is_none() {
        options.push(Opt { label: "Unavailable account".into(), disabled: true, ..Opt::default() });
        ids.push(group.account_id.clone());
    }
    for account in &group.accounts {
        options.push(Opt {
            label: if account.missing { "Unavailable account".into() } else { account.name().to_string() },
            description: if account.missing {
                Some("Removed account".into())
            } else if account.state == AccountState::Ready {
                None
            } else {
                Some(account.state.status_label().into())
            },
            disabled: account.missing || account.state != AccountState::Ready,
            lead: type_glyph(look, account.plan.as_deref()),
            ..Opt::default()
        });
        ids.push(Some(account.id.clone()));
    }
    (options, ids)
}

fn account_trigger(look: Look, key: String, label: String, words: String, chip: bool) -> impl FnOnce(bool) -> El {
    let t = look.t;
    move |open: bool| {
        let trigger = row()
            .key(format!("{key}-value"))
            .role("button")
            .label(format!("{label}: {words}"))
            .focusable(true)
            .h(CONTROL_MD)
            .pl(12.0)
            .pr(8.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .child(text(words).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).truncate())
            .children(chip.then(|| {
                el().radius(RADIUS_CHIP)
                    .fill(t.field)
                    .px(6.0)
                    .py(2.0)
                    .child(text("Default").font(look.ui(weight(TEXT_10, MEDIUM))).color(t.ink2))
            }))
            .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
        let trigger = if open { trigger.fill(t.hover2) } else { trigger.fill(t.surface).hover(t.hover) };
        with_shadows(trigger, shadow_btn(t))
    }
}

fn provider_row(s: &State, look: Look, layer: &mut Layer, group: &ScopeGroup, signing_in: bool) -> El {
    let t = look.t;
    let name = provider_name(&group.provider);
    let label = format!("{name} account");
    let effective = group.effective();
    let missing = group.missing();
    let needs_sign_in = effective.is_some_and(|account| !missing && account.state != AccountState::Ready);
    let (options, ids) = account_options(look, group);
    let selected = ids.iter().position(|id| *id == group.account_id).unwrap_or(0);
    let words = match group.account_id {
        None => default_label(group).unwrap_or_else(|| "Use computer default".into()),
        Some(_) => options.get(selected).map(|option| option.label.clone()).unwrap_or_default(),
    };
    let key = format!("settings/project-accounts/{}", group.provider);
    let trigger = account_trigger(look, key.clone(), label.clone(), words, group.account_id.is_none());
    let provider = group.provider.clone();
    let menu = select_menu(look, s, &key, &label, options, selected, 340.0, layer, trigger, move |s, i, _| {
        if let Some(id) = ids.get(i) {
            s.accounts_assign(&provider, id.clone());
        }
    });
    let mut warning = None;
    if missing || needs_sign_in {
        let words = match (missing, effective) {
            (false, Some(account)) => format!("{} · {}", account.name(), account.state.status_label()),
            _ => MISSING.into(),
        };
        let login = effective
            .filter(|account| needs_sign_in && (account.id != "default" || provider_capabilities(Some(&group.provider)).add_accounts))
            .map(|account| {
                let (p, a) = (group.provider.clone(), account.id.clone());
                Button::new(format!("{key}/login"), "Re-authenticate")
                    .variant(Variant::Link)
                    .size(Size::Sm)
                    .disabled(signing_in)
                    .on_press(move |s: &mut State, _: &mut Tx| s.accounts_project_login(&p, &a))
                    .build(look)
            });
        warning = Some(
            row()
                .pl(28.0)
                .gap(12.0)
                .center_y()
                .justify_between()
                .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).min_w(0.0).wrap())
                .children(login),
        );
    }
    let code = effective
        .filter(|account| account.state == AccountState::SigningIn)
        .and_then(|account| account.sign_in_url.as_ref().map(|url| (account, url)))
        .map(|(account, url)| sign_in_code(look, s, &group.provider, &account.id, url, true).pl(28.0));
    let message = effective
        .filter(|_| !missing)
        .and_then(|account| account.message.clone())
        .map(|message| text(message).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).pl(28.0).role("status").wrap());
    col()
        .key(format!("{key}/row"))
        .px(16.0)
        .py(12.0)
        .gap(6.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(
            row()
                .min_h(32.0)
                .gap(16.0)
                .center_y()
                .justify_between()
                .child(
                    row()
                        .gap(8.0)
                        .center_y()
                        .role("heading")
                        .level(3)
                        .label(name)
                        .child(logo(&group.provider, 18.0, t.ink))
                        .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)),
                )
                .child(menu),
        )
        .children(warning)
        .children(code)
        .children(message)
}

fn status(look: Look, words: &str) -> El {
    text(words.to_string())
        .font(look.ui(weight(TEXT_13, REGULAR)))
        .color(look.t.ink3)
        .role("status")
        .px(16.0)
        .py(12.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], look.t.line)
}

fn rows(s: &State, look: Look, layer: &mut Layer) -> Vec<El> {
    let page = &s.settings.pages.accounts;
    let bordered = |e: El| e.px(16.0).py(12.0).border_sides([1.0, 0.0, 0.0, 0.0], look.t.line);
    if let Some(error) = &page.scope_error {
        let line = row().gap(4.0).center_y().child(inline_error(look, error, TEXT_13)).child(retry(
            look,
            "settings/project-accounts/scopes-retry",
            |s| s.accounts_read_scopes(""),
        ));
        return vec![bordered(line)];
    }
    if page.scopes.is_none() {
        return vec![status(look, "Checking accounts…")];
    }
    if let Some(error) = &page.project_error {
        let line = row().gap(4.0).center_y().child(inline_error(look, error, TEXT_13)).child(retry(
            look,
            "settings/project-accounts/retry",
            State::accounts_read_scope,
        ));
        return vec![bordered(line)];
    }
    match &page.project {
        None if page.scope.is_empty() => vec![status(look, "Open a Project to choose its accounts.")],
        None => vec![status(look, "Checking accounts…")],
        Some(snapshot) => {
            let signing_in = snapshot.signing_in();
            snapshot.providers.iter().map(|group| provider_row(s, look, layer, group, signing_in)).collect()
        }
    }
}

/// The switch: the Project or Link select, then an account select per provider.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let card = col()
        .key("settings/project-accounts")
        .w_full()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(scope_row(s, look, layer))
        .children(rows(s, look, layer));
    col().w_full().mt(12.0).child(text(INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).wrap()).child(
        col()
            .mt(24.0)
            .w_full()
            .child(card)
            .child(text(FOOTNOTE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(8.0).px(4.0).w_full().wrap()),
    )
}
