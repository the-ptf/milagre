//! The Projects an account serves (`accounts/AccountProjects.tsx`): every Project and Link on the computer, those on
//! this account first, ticked to put them on it.

use rune::{El, el};

use super::State;
use super::computer::inline_error;
use super::list::project_choices;
use super::model::Scope;
use super::parts::detail_row;
use super::picker::{Item, inline};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_INLINE;
use crate::ui::project_tile;
use crate::workspace::chat::composer::catalog::provider_name;

fn scope_icon(look: Look, scope: &Scope) -> El {
    let t = look.t;
    if !scope.link && !scope.chats_home {
        let initial: String = scope.name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
        return project_tile(look, &initial, None, 16.0);
    }
    let glyph = if scope.chats_home { &icons::BUBBLE_CHAT } else { &icons::LINK_04 };
    el().size(16.0, 16.0).radius(RADIUS_INLINE).fill(t.ink).center().child(icons::glyph(glyph, IconSize::S12, t.on_ink))
}

/// The "Projects" row.
pub fn section(s: &State, look: Look, provider: &str, account: &str) -> El {
    let page = &s.settings.pages.accounts;
    let snapshot = page.snapshot.as_ref();
    let default_id = snapshot
        .and_then(|snapshot| snapshot.providers.iter().find(|group| group.provider == provider))
        .map(|group| group.selected_id.as_str())
        .filter(|id| !id.is_empty())
        .unwrap_or("default")
        .to_string();
    let is_default = default_id == account;
    let name = provider_name(provider);
    let key = format!("settings/accounts/{provider}/{account}/projects");
    let Some(scopes) = &page.scopes else {
        let words = page.scope_error.clone().unwrap_or_else(|| "Checking Projects…".into());
        return detail_row(look, &key, "Projects", Some(words), None, true);
    };
    let (choices, on, total) = project_choices(scopes, provider, account, snapshot, &page.projects_query.text);
    let summary = format!(
        "{on} of {total} run {name} on this account.{}",
        if is_default { " New Projects use it too." } else { " Ticked ones come first." }
    );
    let items: Vec<Item> = choices
        .iter()
        .map(|choice| {
            let (p, scope_key) = (provider.to_string(), choice.scope.key.clone());
            let target = super::list::toggle_target(choice, account, &default_id);
            let meta =
                if choice.cli { Some(("CLI login".to_string(), true)) } else { choice.elsewhere.clone().map(|words| (words, false)) };
            Item {
                key: format!("settings/accounts/project/{}", choice.scope.key),
                icon: Some(scope_icon(look, choice.scope)),
                label: choice.scope.name.clone(),
                meta,
                trailing: None,
                selected: choice.on,
                disabled: page.assigning.is_some() || (choice.on && is_default),
                press: Box::new(move |s: &mut State| {
                    if let Some(target) = target.clone() {
                        s.accounts_assign(&scope_key, &p, target);
                    }
                }),
            }
        })
        .collect();
    let empty = if scopes.is_empty() { "No Projects yet." } else { "No Project or Link matches." };
    let panel = inline(
        look,
        &format!("{key}/picker"),
        &page.projects_query,
        &format!("Search {total} Projects and Links"),
        |s| &mut s.settings.pages.accounts.projects_query,
        items,
        empty,
    );
    let warnings = scopes.iter().filter_map(|scope| {
        let warning = scope.cleanup_warnings.get(provider)?;
        Some(inline_error(look, &format!("{} · {warning}", scope.name), crate::theme::typography::TEXT_12).w_full())
    });
    let body = rune::col()
        .gap(8.0)
        .w_full()
        .child(panel)
        .children(warnings)
        .children(page.assign_error.as_ref().map(|error| inline_error(look, error, crate::theme::typography::TEXT_12).w_full()));
    detail_row(look, &key, "Projects", Some(summary), Some(body), true)
}
