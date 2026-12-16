//! A provider signed in from a terminal (`accounts/TerminalSignIn.tsx`): its login command with Copy and Check
//! again, or Pi's install offer when it isn't installed.

use rune::{El, Tx, col, row, text};

use super::State;
use super::computer::pi_offer;
use super::list::{Tone, terminal_command, terminal_rows};
use super::parts::{detail, detail_header, detail_row, header_title, mono, provider_tile, status_line};
use crate::settings::rows::secondary;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::ui::button::Size;
use crate::workspace::chat::composer::catalog::provider_name;

fn command_box(look: Look, provider: &str, command: &str, copied: bool, checking: bool) -> El {
    let t = look.t;
    let base = format!("settings/accounts/terminal/{provider}");
    let owned = command.to_string();
    let copy = secondary(format!("{base}/copy"), if copied { "Copied" } else { "Copy" })
        .size(Size::Xs)
        .on_press(move |s: &mut State, tx: &mut Tx| {
            crate::platform::clipboard::copy_rich_text(tx, &owned, None);
            s.settings.pages.accounts.copied = Some(owned.clone());
        })
        .build(look);
    let check = secondary(format!("{base}/check"), if checking { "Checking…" } else { "Check again" })
        .size(Size::Xs)
        .disabled(checking)
        .on_press(|s: &mut State, _: &mut Tx| s.accounts_check())
        .build(look);
    row()
        .key(format!("{base}/command"))
        .w_full()
        .gap(8.0)
        .center_y()
        .flex_wrap()
        .radius(RADIUS_CONTROL)
        .fill(t.inset)
        .py(4.0)
        .pr(4.0)
        .pl(10.0)
        .child(mono(look, command).grow(1.0).wrap())
        .child(copy)
        .child(check)
}

/// `TerminalHowTo`: how to sign `provider` in from a terminal, or install it.
pub fn how_to(s: &State, look: Look, provider: &str) -> Option<El> {
    let page = &s.settings.pages.accounts;
    let snapshot = page.snapshot.as_ref()?;
    let entry = terminal_rows(snapshot).into_iter().find(|entry| entry.provider == provider);
    if entry.as_ref().is_some_and(|entry| !entry.installed) {
        return Some(if provider == "pi" {
            pi_offer(look, s, provider)
        } else {
            text(format!("Install {} on {}, then check again.", provider_name(provider), s.accounts_computer_label()))
                .hint12(look)
                .w_full()
                .wrap()
        });
    }
    let command = terminal_command(provider)?;
    Some(command_box(look, provider, command, page.copied.as_deref() == Some(command), page.checking))
}

/// The detail of the terminal row `provider`.
pub fn view(s: &State, look: Look, provider: &str) -> Option<El> {
    let page = &s.settings.pages.accounts;
    let snapshot = page.snapshot.as_ref()?;
    let entry = terminal_rows(snapshot).into_iter().find(|entry| entry.provider == provider);
    let account = snapshot.providers.iter().find(|group| group.provider == provider).and_then(|group| group.accounts.first());
    let name = provider_name(provider);
    let (tone, detail_words) = entry.map_or((Tone::Muted, "Checking…".to_string()), |entry| (entry.tone, entry.detail));
    let header = detail_header(look, provider_tile(look, provider, 40.0), header_title(look, name), status_line(look, tone, &detail_words));
    let mut control = col().gap(8.0).w_full().children(how_to(s, look, provider));
    if let Some(message) = account
        .and_then(|account| account.message.as_ref())
        .filter(|_| account.is_some_and(|account| account.state != super::model::AccountState::Ready))
    {
        control = control.child(text(message.replace('`', "")).hint12(look).w_full().wrap());
    }
    let row = detail_row(
        look,
        &format!("settings/accounts/terminal/{provider}/row"),
        "Signed in from a terminal",
        Some(format!("{name} uses the account its own CLI is signed in to on {}. Milagre can't add more.", s.accounts_computer_label())),
        Some(control),
        true,
    );
    Some(detail(look, &format!("settings/accounts/terminal/{provider}/detail"), name, header, vec![row]))
}
