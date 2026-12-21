//! One account's detail (`accounts/AccountDetail.tsx`): its name, sign-in, default, plan usage, Projects and Remove.

use rune::{El, Tx, col, row, text};
use rune_kit::TextInput;

use super::computer::{antigravity_install, sign_in_code};
use super::list::{account_name, account_status, account_title, is_cli_login, plan_label, terminal_command as terminal_login};
use super::model::{Account, AccountState, Group};
use super::parts::{default_chip, detail, detail_header, detail_row, provider_tile, status_line, terminal_command};
use super::{State, projects, usage};
use crate::icons;
use crate::settings::rows::secondary;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_INLINE;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_17, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::chat::composer::catalog::provider_name;

pub const RENAME: &str = "settings/accounts/rename";

fn name_field(s: &State, look: Look, provider: &str, account: &Account) -> El {
    let t = look.t;
    let edit = s.settings.pages.accounts.renaming.clone().unwrap_or_default();
    let built_in =
        if account.id == "default" { account_name(provider, &Account { renamed: false, ..account.clone() }) } else { String::new() };
    row().min_w(0.0).radius(RADIUS_INLINE).border(1.0, t.line_strong).px(4.0).child(
        TextInput::new(&edit)
            .label("Account name")
            .plain()
            .width(None)
            .height(24.0)
            .placeholder(built_in)
            .text_style(look.ui(weight(TEXT_17, SEMIBOLD)))
            .on_edit(|s: &mut State| s.settings.pages.accounts.renaming.get_or_insert_with(Default::default))
            .on_submit(|s: &mut State, _| s.accounts_commit_rename())
            .on_key(|s: &mut State, key: &rune::KeyEvent, _| {
                if key.key == rune::Key::Escape {
                    s.settings.pages.accounts.renaming = None;
                    return true;
                }
                false
            })
            .on_blur(|s: &mut State, _| s.accounts_commit_rename())
            .build(&crate::theme::kit(look)),
    )
}

fn title(s: &State, look: Look, provider: &str, account: &Account, busy: bool) -> El {
    let t = look.t;
    let name = account_name(provider, account);
    let editing = s.settings.pages.accounts.renaming.is_some();
    let font = look.ui(weight(TEXT_17, SEMIBOLD));
    let lead = text(format!("{} ·", provider_name(provider))).font(font).color(t.ink);
    let tail = if editing {
        name_field(s, look, provider, account)
    } else {
        let current = name.clone();
        let b = row()
            .key("settings/accounts/name")
            .role("button")
            .label(format!("Rename {name}"))
            .help("Rename")
            .min_w(0.0)
            .px(4.0)
            .radius(RADIUS_INLINE)
            .no_window_drag()
            .child(text(name).font(font).color(t.ink).truncate().min_w(0.0));
        if busy {
            b.disabled(true)
        } else {
            b.focusable(true).hover(t.hover).on_press_tx(move |s: &mut State, tx: &mut Tx| s.accounts_start_rename(&current, tx))
        }
    };
    row().min_w(0.0).gap(2.0).center_y().role("heading").level(2).label(account_title(provider, account)).child(lead).child(tail)
}

fn sign_in_action(s: &State, look: Look, group: &Group, account: &Account, busy: bool, computer: &str) -> El {
    let (provider, id) = (group.provider.clone(), account.id.clone());
    if is_cli_login(&provider, &id) {
        return terminal_command(look, terminal_login(&provider).unwrap_or_default(), "Switch it from a terminal");
    }
    let base = format!("settings/accounts/{provider}/{id}");
    if account.state == AccountState::SigningIn {
        let cancel = secondary(format!("{base}/cancel"), "Cancel")
            .disabled(busy)
            .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("cancel", &provider, &id))
            .build(look);
        let line = row()
            .gap(8.0)
            .center_y()
            .flex_wrap()
            .child(text(format!("Finish signing in in {computer}'s browser")).hint12(look))
            .child(cancel);
        let code = account.sign_in_url.as_ref().map(|url| sign_in_code(look, s, &group.provider, &account.id, url));
        return col().gap(12.0).child(line).children(code);
    }
    let ready = account.state == AccountState::Ready;
    let login = Button::new(format!("{base}/login"), if ready { "Re-authenticate" } else { "Sign in" })
        .variant(if ready { Variant::Ghost } else { Variant::Primary })
        .size(Size::Sm)
        .icon(&icons::REFRESH)
        .disabled(busy)
        .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("login", &provider, &id))
        .build(look);
    row().justify_end().child(login)
}

/// The detail of `account`.
pub fn view(s: &State, look: Look, provider: &str, id: &str) -> Option<El> {
    let page = &s.settings.pages.accounts;
    let snapshot = page.snapshot.as_ref()?;
    let group = snapshot.providers.iter().find(|group| group.provider == provider)?;
    let account = group.accounts.iter().find(|account| account.id == id)?;
    let busy = page.busy;
    let remote = s.accounts_computer_name();
    let computer = s.accounts_computer_label();
    let installed = group.installed;
    let is_default = group.selected_id == account.id;
    let default_account = group.accounts.iter().find(|entry| entry.id == group.selected_id);
    let (status, tone) = account_status(provider, account, installed);
    let name = provider_name(provider);
    let cli = is_cli_login(provider, &account.id);
    let plan = plan_label(account.plan.as_deref());
    let base = format!("settings/accounts/{provider}/{id}");
    let header =
        detail_header(look, provider_tile(look, provider, 40.0), title(s, look, provider, account, busy), status_line(look, tone, &status));
    let key = format!("settings/accounts/detail/{provider}/{id}");
    let label = account_title(provider, account);
    let mut rows = Vec::new();
    if !installed && provider == "antigravity" {
        rows.push(detail_row(
            look,
            &format!("{base}/install"),
            "Install",
            Some(format!("Milagre downloads Antigravity on {computer}.")),
            Some(antigravity_install(s, look, remote.as_deref())),
            true,
        ));
        return Some(detail(look, &key, &label, header, rows));
    }
    let where_ = match (&account.email, &account.message) {
        (Some(email), _) if cli => format!("{email}, the login your terminal's {provider} uses"),
        (Some(email), _) => email.clone(),
        (None, Some(message)) => message.clone(),
        (None, None) => status.clone(),
    };
    let mut control = col().gap(8.0).w_full().child(sign_in_action(s, look, group, account, busy, &computer));
    if let Some(message) = account.message.as_ref().filter(|_| account.email.is_some()) {
        control = control.child(
            text(message.clone())
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(look.t.ink3)
                .role(if account.state == AccountState::Error { "alert" } else { "status" })
                .wrap(),
        );
    }
    rows.push(detail_row(
        look,
        &format!("{base}/account"),
        "Account",
        Some(where_),
        Some(control),
        cli || account.state == AccountState::SigningIn,
    ));
    let default_words = if is_default {
        format!("New Projects on {computer} use it for {name}.")
    } else {
        format!(
            "New Projects on {computer} use {}.",
            default_account.map_or_else(|| "another account".to_string(), |entry| account_title(provider, entry))
        )
    };
    let default_control = if is_default {
        row().justify_end().center_y().child(default_chip(look))
    } else {
        let (p, a) = (provider.to_string(), account.id.clone());
        row().justify_end().child(
            secondary(format!("{base}/make-default"), "Make default")
                .disabled(busy || account.state != AccountState::Ready)
                .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("select", &p, &a))
                .build(look),
        )
    };
    rows.push(detail_row(look, &format!("{base}/default"), "Default", Some(default_words), Some(default_control), false));
    if account.state == AccountState::Ready {
        rows.push(usage::section(s, look, provider, &account.id, &plan));
    }
    rows.push(projects::section(s, look, provider, &account.id));
    if account.id != "default" {
        let (p, a) = (provider.to_string(), account.id.clone());
        let remove = Button::new(format!("{base}/remove"), "Remove")
            .variant(Variant::DangerGhost)
            .size(Size::Sm)
            .icon(&icons::DELETE_02)
            .disabled(busy)
            .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("remove", &p, &a))
            .build(look);
        rows.push(detail_row(
            look,
            &format!("{base}/remove-row"),
            "Remove",
            Some("Takes it out of Milagre; its local profile stays. Projects on it will need another account.".into()),
            Some(row().justify_end().child(remove)),
            false,
        ));
    }
    Some(detail(look, &key, &label, header, rows))
}
