//! The pieces of Accounts that more than one view draws (`AccountsSettings.tsx`): the sign-in code form,
//! Antigravity's install state and Pi's install offer.

use rune::{El, Tx, col, row, text};

use super::code_key;
use crate::app::State;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};

/// `INSTALL_OFFERS.pi`.
pub const PI_OFFER: [&str; 4] = [
    "Run more models with Pi",
    "Pi runs your local Ollama models and the providers you connect to it: OpenRouter, Groq, xAI, DeepSeek, Mistral and more.",
    "npm install -g @earendil-works/pi-coding-agent",
    "Then connect a provider with pi auth login <provider> in a terminal, or start Ollama.",
];

pub fn inline_error(look: Look, words: &str, size: rune::TextStyle) -> El {
    text(words.to_string()).font(look.ui(weight(size, REGULAR))).color(look.t.red_ink).role("alert").min_w(0.0).wrap()
}

/// `SignInCode`: the sign-in link, a field for the code it shows and Sign in.
pub fn sign_in_code(look: Look, s: &State, provider: &str, account: &str, url: &str) -> El {
    let key = code_key(provider, account);
    let base = format!("settings/accounts/{key}");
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
        .on_press(move |s: &mut State, _: &mut Tx| s.accounts_send_code(&p, &a))
        .build(look);
    col()
        .gap(8.0)
        .child(row().child(link))
        .child(row().max_w(390.0).gap(8.0).child(input).child(send))
        .children(s.settings.pages.accounts.code_errors.get(&key).map(|error| inline_error(look, error, TEXT_12).w_full()))
}

/// `AntigravityInstall`: the CLI's state on the computer.
pub fn antigravity_install(s: &State, look: Look, remote: Option<&str>) -> El {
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
        .w_full()
        .padding(12.0)
        .gap(4.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .child(text("Antigravity").medium13(look))
        .child(text(detail).hint12(look).role("status"))
}

pub fn pi_offer(look: Look, s: &State, provider: &str) -> El {
    let t = look.t;
    let [title, detail, command, after] = PI_OFFER;
    col()
        .key(format!("settings/accounts/{provider}/offer"))
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(crate::workspace::chat::composer::catalog::logo_mono(provider, 16.0, t.ink))
                .child(text(title).strong13(look)),
        )
        .child(text(detail).body12(look).w_full().wrap())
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
        .child(text(after).hint11(look).w_full().wrap())
}
