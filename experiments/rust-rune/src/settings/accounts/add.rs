//! The Add account dialog (`accounts/AddAccountDialog.tsx`): a name, the provider, and how to sign in to it.

use rune::{TextEdit, Tx, col, text};

use super::computer::{antigravity_install, inline_error};
use super::list::{managed_provider, terminal_command, terminal_rows};
use super::picker::{Item, inline};
use super::{State, terminal};
use crate::settings::rows::secondary;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::Button;
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

/// What the Add account dialog holds while it is open.
#[derive(Clone, Debug, Default)]
pub struct Add {
    pub provider: String,
    pub label: TextEdit,
    pub query: TextEdit,
}

pub const NAME: &str = "settings/accounts/add/label";

fn trailing(s: &State, provider: &str) -> String {
    let Some(snapshot) = s.settings.pages.accounts.snapshot.as_ref() else { return String::new() };
    let Some(group) = snapshot.providers.iter().find(|entry| entry.provider == provider) else { return String::new() };
    if managed_provider(group) {
        if !group.installed {
            return "Milagre installs it".into();
        }
        let count = group.accounts.len();
        return format!("Browser sign-in · {count} {}", if count == 1 { "account" } else { "accounts" });
    }
    let row = terminal_rows(snapshot).into_iter().find(|entry| entry.provider == provider);
    if row.as_ref().is_some_and(|row| !row.installed) {
        return "Not installed".into();
    }
    let signed = row.is_some_and(|row| row.tone == super::list::Tone::Ready).then_some("Signed in");
    [signed, terminal_command(provider)].into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

/// The dialog, while it is open.
pub fn draw(s: &State, look: Look, layer: &mut Layer) {
    let page = &s.settings.pages.accounts;
    let (Some(add), Some(snapshot)) = (&page.dialog, &page.snapshot) else { return };
    let t = look.t;
    let computer = s.accounts_computer_label();
    let remote = s.accounts_computer_name();
    let group = snapshot.providers.iter().find(|entry| entry.provider == add.provider);
    let managed = group.is_some_and(managed_provider);
    let installed = group.is_some_and(|group| group.installed);
    let ready = managed && installed;
    let needle = add.query.text.trim().to_lowercase();
    let items: Vec<Item> = snapshot
        .providers
        .iter()
        .map(|entry| entry.provider.clone())
        .filter(|id| provider_name(id).to_lowercase().contains(&needle))
        .map(|id| {
            let pick = id.clone();
            Item {
                key: format!("settings/accounts/add-provider/{id}"),
                icon: Some(logo(&id, 16.0, t.ink)),
                label: provider_name(&id).into(),
                meta: None,
                trailing: Some(trailing(s, &id)).filter(|words| !words.is_empty()),
                selected: id == add.provider,
                disabled: false,
                press: Box::new(move |s: &mut State| {
                    if let Some(add) = s.settings.pages.accounts.dialog.as_mut() {
                        add.provider = pick.clone();
                    }
                }),
            }
        })
        .collect();
    let name = field(
        look,
        NAME,
        &add.label,
        FieldSize::Md,
        FieldLook { label: "Name", placeholder: "Personal or work", invalid: false },
        |s: &mut State| &mut s.settings.pages.accounts.dialog.get_or_insert_with(Add::default).label,
    )
    .on_submit(|s: &mut State, _: &mut Tx| s.accounts_submit_add());
    let mut body = col()
        .key("settings/accounts/add")
        .w_full()
        .gap(16.0)
        .child(col().gap(4.0).child(text("Name").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2)).child(name))
        .child(col().gap(4.0).child(text("Provider").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2)).child(inline(
            look,
            "settings/accounts/add/providers",
            &add.query,
            "Search providers",
            |s| &mut s.settings.pages.accounts.dialog.get_or_insert_with(Add::default).query,
            items,
            "No provider matches.",
        )));
    if !managed {
        body = body.child(
            col()
                .key(format!("settings/accounts/add-terminal/{}", add.provider))
                .gap(8.0)
                .child(
                    text(format!(
                        "Milagre can't add {} accounts. It uses the one its CLI is signed in to on {computer}.",
                        provider_name(&add.provider)
                    ))
                    .hint12(look)
                    .w_full()
                    .wrap(),
                )
                .children(terminal::how_to(s, look, &add.provider)),
        );
    }
    if managed && !installed {
        body = body.child(antigravity_install(s, look, remote.as_deref()));
    }
    if ready {
        let words = match &remote {
            Some(name) => format!("Sign-in opens in {name}'s browser, with a link and code you can use here."),
            None => "Sign-in opens in your browser. Choose the account you want to add.".into(),
        };
        body = body.child(text(words).hint12(look).w_full().wrap());
    }
    body = body.children(page.error.as_ref().map(|error| inline_error(look, error, TEXT_12).w_full()));
    let busy = page.busy;
    let blank = add.label.text.trim().is_empty();
    let cancel = secondary("settings/accounts/add/cancel", "Cancel")
        .disabled(busy)
        .on_press(|s: &mut State, _: &mut Tx| s.settings.pages.accounts.dialog = None)
        .build(look);
    let go = Button::new("settings/accounts/add/continue", "Continue to sign in")
        .disabled(busy || !ready || blank)
        .on_press(|s: &mut State, _: &mut Tx| s.accounts_submit_add())
        .build(look);
    dialog(
        look,
        DialogSpec {
            key: "settings/accounts/add-dialog",
            title: "Add account",
            description: Some(&format!("Milagre makes a separate profile on {computer}, so this sign-in never touches your terminal's.")),
            width: 480.0,
            bar: false,
        },
        body,
        vec![cancel, go],
        |s: &mut State, _: &mut Tx| s.settings.pages.accounts.dialog = None,
        layer,
    );
}
