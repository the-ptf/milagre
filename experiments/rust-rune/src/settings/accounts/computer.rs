//! A computer's saved accounts (`AccountsSettings.tsx`): one card per provider with its accounts as radios, sign in,
//! re-authenticate and remove, the Add account form, the sign-in code form, Antigravity's install state and Pi's
//! install offer.

use rune::{El, Tx, col, row, text};

use super::code_key;
use super::model::{Account, AccountState, Group};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::capabilities::provider_capabilities;
use crate::logic::usage::limit::account_type;
use crate::settings::rows::{light, row_key};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

pub const FOOTER: &str = "Accounts belong to the computer that runs the agents. Manage another paired computer's with the Computer menu above. Remove keeps the local profile; removing the active account selects the connected CLI account.";
pub const REMOVE_HINT: &str =
    "Remove from Milagre. The local profile remains. Removing the active account selects the connected CLI account.";

/// `INSTALL_OFFERS.pi`.
pub const PI_OFFER: [&str; 4] = [
    "Run more models with Pi",
    "Pi runs your local Ollama models and the providers you connect to it: OpenRouter, Groq, xAI, DeepSeek, Mistral and more.",
    "npm install -g @earendil-works/pi-coding-agent",
    "Then connect a provider with pi auth login <provider> in a terminal, or start Ollama.",
];

/// The plan's type glyph (`AccountIcon`): Business, Team or Personal, named "<type> account".
pub fn type_glyph(look: Look, plan: Option<&str>) -> Option<El> {
    let kind = account_type(plan)?;
    let icon = match kind {
        "Business" => &icons::BRIEFCASE_01,
        "Team" => &icons::USER_MULTIPLE,
        _ => &icons::USER,
    };
    let name = format!("{kind} account");
    Some(row().role("img").label(name.clone()).help(name).child(icons::glyph(icon, IconSize::S14, look.t.ink3)))
}

pub fn inline_error(look: Look, words: &str, size: rune::TextStyle) -> El {
    text(words.to_string()).font(look.ui(weight(size, REGULAR))).color(look.t.red_ink).role("alert").min_w(0.0).wrap()
}

/// `SignInCode`: the sign-in link, a field for the code it shows and Sign in. `project` sends it from the Project
/// switch, on this computer.
pub fn sign_in_code(look: Look, s: &State, provider: &str, account: &str, url: &str, project: bool) -> El {
    let key = code_key(provider, account);
    let base = format!("settings/{}/{key}", if project { "project-accounts" } else { "accounts" });
    let edit = s.settings.pages.accounts.codes.get(&key).cloned().unwrap_or_default();
    let empty = edit.text.trim().is_empty();
    let url = url.to_string();
    let link = Button::new(format!("{base}/code-link"), "Open the sign-in link")
        .variant(Variant::Link)
        .size(Size::Sm)
        .on_press(move |_: &mut State, tx: &mut Tx| {
            let _ = tx.open_url(&url);
        })
        .build(look);
    let stored = key.clone();
    let input = field(
        look,
        &format!("{base}/code"),
        &edit,
        FieldSize::Sm,
        FieldLook { label: "Sign-in code", placeholder: "Paste the code", invalid: false },
        move |s: &mut State| s.settings.pages.accounts.codes.entry(stored.clone()).or_default(),
    )
    .grow(1.0)
    .min_w(0.0);
    let (p, a) = (provider.to_string(), account.to_string());
    let send = Button::new(format!("{base}/code-send"), "Sign in")
        .size(Size::Sm)
        .disabled(empty)
        .on_press(move |s: &mut State, _: &mut Tx| s.accounts_send_code(&p, &a, project))
        .build(look);
    col()
        .gap(8.0)
        .child(row().child(link))
        .child(row().max_w(390.0).gap(8.0).child(input).child(send))
        .children(s.settings.pages.accounts.code_errors.get(&key).map(|error| inline_error(look, error, TEXT_12).w_full()))
}

fn antigravity_row(look: Look, s: &State, remote: Option<&str>) -> El {
    let t = look.t;
    let state = s.settings.pages.accounts.antigravity.as_deref();
    let missing = matches!(state, Some("missing" | "broken"));
    let detail = if missing {
        match remote {
            Some(name) => format!("Not installed on {name}. Install it from Milagre on that computer."),
            None => "Not installed. Milagre downloads Antigravity for you.".into(),
        }
    } else if state == Some("outdated") {
        "A newer Antigravity is available.".into()
    } else if state.is_some() {
        "Installed.".into()
    } else {
        "Checking…".into()
    };
    col()
        .key("settings/accounts/antigravity")
        .mx(12.0)
        .mt(12.0)
        .padding(12.0)
        .gap(4.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .child(text("Antigravity").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(text(detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).role("status"))
}

fn pi_offer(look: Look, s: &State, provider: &str) -> El {
    let t = look.t;
    let [title, detail, command, after] = PI_OFFER;
    col()
        .key(format!("settings/accounts/{provider}/offer"))
        .mx(12.0)
        .mt(12.0)
        .padding(12.0)
        .gap(8.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(crate::workspace::chat::composer::catalog::logo_mono(provider, 16.0, t.ink))
                .child(text(title).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink)),
        )
        .child(text(detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap())
        .child(
            row()
                .radius(RADIUS_CONTROL)
                .fill(t.inset)
                .py(4.0)
                .pl(8.0)
                .pr(4.0)
                .gap(8.0)
                .center_y()
                .child(
                    text(command)
                        .font(look.ui(TEXT_11).family(look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named)))
                        .color(t.ink)
                        .grow(1.0)
                        .min_w(0.0)
                        .wrap(),
                )
                .child(
                    Button::new(
                        format!("settings/accounts/{provider}/offer/copy"),
                        if s.settings.pages.accounts.pi_copied { "Copied" } else { "Copy" },
                    )
                    .variant(Variant::Secondary)
                    .size(Size::Xs)
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        crate::platform::clipboard::copy_rich_text(tx, command, None);
                        s.settings.pages.accounts.pi_copied = true;
                    })
                    .build(look),
                ),
        )
        .child(text(after).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).w_full().wrap())
}

fn sub_line(account: &Account) -> String {
    let label = account.email.as_ref().filter(|email| **email != account.label).map(|_| account.label.as_str());
    let state = match account.state {
        AccountState::SignedOut => Some("Not signed in"),
        AccountState::Unknown => Some("Not checked"),
        _ => None,
    };
    [label, state].into_iter().flatten().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" · ")
}

fn account_actions(look: Look, group: &Group, account: &Account, remote: Option<&str>, signing_in: bool) -> Option<El> {
    let add = provider_capabilities(Some(&group.provider)).add_accounts;
    let shown = account.id != "default"
        || group.provider == "antigravity"
        || (add && matches!(account.state, AccountState::SignedOut | AccountState::SigningIn));
    if !shown {
        return None;
    }
    let base = format!("settings/accounts/{}/{}", group.provider, account.id);
    let (p, a) = (group.provider.clone(), account.id.clone());
    let first = if account.state == AccountState::SigningIn {
        Button::new(format!("{base}/cancel"), "Cancel")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("cancel", &p, &a))
            .build(look)
    } else {
        let words = if account.state == AccountState::SignedOut { "Sign in" } else { "Re-authenticate" };
        Button::new(format!("{base}/login"), words)
            .variant(Variant::Ghost)
            .size(Size::Sm)
            .icon(&icons::REFRESH)
            .disabled(signing_in)
            .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("login", &p, &a))
            .build(look)
            .help(format!("Sign in again in {}'s browser, or with a link and code", remote.unwrap_or("this computer")))
    };
    let (p, a) = (group.provider.clone(), account.id.clone());
    let remove = (account.id != "default").then(|| {
        Button::new(format!("{base}/remove"), "Remove")
            .variant(Variant::DangerGhost)
            .size(Size::Sm)
            .icon(&icons::DELETE_02)
            .on_press(move |s: &mut State, _: &mut Tx| s.accounts_act("remove", &p, &a))
            .build(look)
            .help(REMOVE_HINT)
    });
    Some(row().gap(8.0).child(first).children(remove))
}

fn account_row(look: Look, s: &State, group: &Group, account: &Account, remote: Option<&str>, signing_in: bool) -> El {
    let t = look.t;
    let selected = group.selected_id == account.id;
    let (p, a) = (group.provider.clone(), account.id.clone());
    let mut name_line = row()
        .gap(8.0)
        .center_y()
        .child(text(account.name().to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).truncate())
        .children(type_glyph(look, account.plan.as_deref()));
    if selected {
        name_line = name_line.child(text("Default").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2));
    }
    let sub = sub_line(account);
    let words = col()
        .min_w(0.0)
        .gap(4.0)
        .child(name_line)
        .children((!sub.is_empty()).then(|| text(sub).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)))
        .children(account.message.as_ref().map(|message| {
            text(message.clone())
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .max_w(390.0)
                .wrap()
                .role(if account.state == AccountState::Error { "alert" } else { "status" })
        }));
    let mut radio = row()
        .key(format!("settings/accounts/{}/{}", group.provider, account.id))
        .role("radio")
        .label(account.name().to_string())
        .checked(selected)
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .px(12.0)
        .py(12.0)
        .center_y()
        .no_window_drag()
        .child(icons::glyph(
            if selected { &icons::CHECKMARK_CIRCLE_02 } else { &icons::CIRCLE },
            IconSize::S18,
            if selected { t.ink } else { t.ink3 },
        ))
        .child(words);
    if account.state == AccountState::Ready {
        radio = radio.focusable(true).on_press(move |s: &mut State| {
            if !selected {
                s.accounts_act("select", &p, &a);
            }
        });
    } else {
        radio = radio.disabled(true);
    }
    col()
        .radius(RADIUS_CONTROL)
        .border(1.0, if selected { t.line_strong } else { t.line })
        .child(
            row()
                .gap(8.0)
                .pr(12.0)
                .center_y()
                .radius(RADIUS_CONTROL)
                .hover(t.hover)
                .child(radio)
                .children(account_actions(look, group, account, remote, signing_in)),
        )
        .children(
            account
                .sign_in_url
                .as_ref()
                .filter(|_| account.state == AccountState::SigningIn)
                .map(|url| sign_in_code(look, s, &group.provider, &account.id, url, false).px(12.0).pb(12.0).pl(42.0)),
        )
}

fn add_form(look: Look, s: &State, provider: &str, remote: Option<&str>) -> El {
    let t = look.t;
    let page = &s.settings.pages.accounts;
    let empty = page.label.text.trim().is_empty();
    let hint = match remote {
        Some(name) => format!("Sign-in opens in {name}'s browser. Claude also shows a link and code you can use here."),
        None => "Sign-in opens in your computer's browser. Choose the account you want to add.".into(),
    };
    let base = format!("settings/accounts/{provider}");
    let p = provider.to_string();
    let input = field(
        look,
        &format!("{base}/label"),
        &page.label,
        FieldSize::Md,
        FieldLook { label: "Account name", placeholder: "Personal or work", invalid: false },
        |s: &mut State| &mut s.settings.pages.accounts.label,
    )
    .on_submit(move |s: &mut State, _: &mut Tx| {
        let label: String = s.settings.pages.accounts.label.text.chars().take(80).collect();
        if !label.trim().is_empty() {
            s.accounts_act("add", &p, &label);
        }
    });
    let p = provider.to_string();
    col()
        .key(format!("{base}/add-form"))
        .gap(12.0)
        .px(16.0)
        .py(16.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(col().gap(4.0).child(text("Account name").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2)).child(input))
        .child(text(hint).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap())
        .child(
            row()
                .gap(8.0)
                .child(
                    Button::new(format!("{base}/continue"), "Continue to sign in")
                        .size(Size::Sm)
                        .disabled(empty)
                        .on_press(move |s: &mut State, _: &mut Tx| {
                            let label: String = s.settings.pages.accounts.label.text.chars().take(80).collect();
                            s.accounts_act("add", &p, &label);
                        })
                        .build(look),
                )
                .child(
                    Button::new(format!("{base}/add-cancel"), "Cancel")
                        .variant(Variant::Secondary)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _: &mut Tx| s.settings.pages.accounts.adding = None)
                        .build(look),
                ),
        )
}

fn provider_card(look: Look, s: &State, group: &Group, first_add: bool, remote: Option<&str>, signing_in: bool) -> El {
    let t = look.t;
    let name = provider_name(&group.provider);
    let addable = group.installed && provider_capabilities(Some(&group.provider)).add_accounts;
    let p = group.provider.clone();
    let add = addable.then(|| {
        let key = if first_add { row_key("Add account") } else { format!("settings/accounts/{}/add", group.provider) };
        let b = Button::new(key, "Add account")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .disabled(signing_in)
            .on_press(move |s: &mut State, _: &mut Tx| {
                s.settings.pages.accounts.adding = Some(p.clone());
                s.settings.pages.accounts.label = rune::TextEdit::default();
            })
            .build(look);
        if first_add { light(s, "Add account", b) } else { b }
    });
    let header = row()
        .px(16.0)
        .py(16.0)
        .justify_between()
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(
            row()
                .gap(8.0)
                .center_y()
                .role("heading")
                .level(2)
                .label(name)
                .child(logo(&group.provider, 20.0, t.ink))
                .child(text(name).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink)),
        )
        .children(add);
    let mut card = col()
        .key(format!("settings/accounts/{}", group.provider))
        .w_full()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(header)
        .children((group.provider == "antigravity").then(|| antigravity_row(look, s, remote)))
        .children((!group.installed && group.provider == "pi").then(|| pi_offer(look, s, &group.provider)));
    if !group.installed {
        return card.pb(12.0);
    }
    let accounts =
        group.accounts.iter().fold(col().gap(8.0).padding(12.0).role("group").label(format!("{name} accounts")), |list, account| {
            list.child(account_row(look, s, group, account, remote, signing_in))
        });
    card = card.child(accounts);
    if s.settings.pages.accounts.adding.as_deref() == Some(group.provider.as_str()) {
        card = card.child(add_form(look, s, &group.provider, remote));
    }
    card
}

/// The computer's accounts.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.accounts;
    let remote = s.accounts_computer_name();
    let intro = match &remote {
        Some(name) => format!("Choose {name}'s default for each provider."),
        None => "Choose the computer default for each provider.".into(),
    };
    let refresh = Button::new("settings/accounts/refresh", "Refresh")
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .on_press(|s: &mut State, _: &mut Tx| s.accounts_list(true))
        .build(look);
    let mut list = col()
        .key("settings/accounts/list")
        .mt(24.0)
        .gap(20.0)
        .w_full()
        .child(
            row()
                .w_full()
                .gap(24.0)
                .justify_between()
                .child(
                    text(format!("{intro} Projects and Links can choose a different account under Per Project, below."))
                        .font(look.ui(weight(TEXT_13, REGULAR)).lh(20.0))
                        .color(t.ink3)
                        .max_w(430.0)
                        .wrap(),
                )
                .child(refresh),
        )
        .children(page.error.as_ref().map(|error| inline_error(look, error, TEXT_13).w_full()));
    if page.snapshot.is_none() && page.error.is_none() {
        list = list.child(text("Checking accounts…").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).role("status"));
    }
    if let Some(snapshot) = &page.snapshot {
        let signing_in = snapshot.signing_in();
        let first_add =
            snapshot.providers.iter().position(|group| group.installed && provider_capabilities(Some(&group.provider)).add_accounts);
        for (i, group) in snapshot.providers.iter().enumerate() {
            list = list.child(provider_card(look, s, group, first_add == Some(i), remote.as_deref(), signing_in));
        }
    }
    list.child(text(FOOTER).font(look.ui(weight(TEXT_12, REGULAR)).lh(20.0)).color(t.ink3).w_full().wrap())
}
