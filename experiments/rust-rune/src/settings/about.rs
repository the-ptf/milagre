//! Settings › About (`AboutSettings.tsx`): the version, the release channel, the update state from
//! [`crate::platform::updates`] with Check for updates or Install & restart, Auto update and the links.

use rune::{El, col};

use super::rows::{check, group, page_title, select, setting, setting_dot, value};
use crate::app::State;
use crate::platform::updates::{AppUpdate, AppVersion, ReleaseChannel, UpdateStatus};
use crate::theme::Look;
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;

pub const AUTO_UPDATE: &str = "Auto update";
pub const AUTO_UPDATE_HINT: &str = "Installs a downloaded update by itself once no Chat or Routine is running and nobody has used the Mac for 5 minutes. For a Mac nobody watches, like a server.";
pub const PRIVACY_URL: &str = "https://milagre.cloud/privacy";
pub const SUPPORT_URL: &str = "https://milagre.cloud/support";
const CHANNELS: [ReleaseChannel; 2] = [ReleaseChannel::Stable, ReleaseChannel::Beta];

/// `updateDescription`: what the Updates row says.
pub fn update_description(update: &AppUpdate) -> String {
    let named = |fallback: &str| update.version.as_ref().map_or_else(|| fallback.to_string(), |v| format!("Milagre {v}"));
    match update.status {
        UpdateStatus::Checking => "Checking for updates…".into(),
        UpdateStatus::UpToDate => "Milagre is up to date.".into(),
        UpdateStatus::Downloading => format!("Downloading {}… {}%", named("update"), update.percent()),
        UpdateStatus::Downloaded => match &update.error {
            Some(error) => format!("{error} {} is still ready to install.", named("The update")),
            None => {
                format!(
                    "{} is ready to install.{}",
                    named("The update"),
                    if update.auto { " Auto update installs it once nothing is running." } else { "" }
                )
            }
        },
        UpdateStatus::Installing => "Saving your work and restarting Milagre.".into(),
        UpdateStatus::Error => update.error.clone().unwrap_or_else(|| "Couldn't check for updates. Try again.".into()),
        UpdateStatus::Unavailable => "Update checks are available in the installed app.".into(),
        UpdateStatus::Idle => "Check for the latest Milagre release.".into(),
    }
}

/// `installNote`: said beside Install & restart, which restarts at once.
pub fn install_note(update: &AppUpdate) -> &'static str {
    if update.status == UpdateStatus::Downloaded && !update.auto && update.error.is_none() {
        "Running Chats are saved and resume after the restart."
    } else {
        ""
    }
}

fn channel_hint(channel: ReleaseChannel) -> &'static str {
    match channel {
        ReleaseChannel::Beta => {
            "Beta gets a build most days main changes. Switch back to Stable any time; you keep the version you have until the next stable release."
        }
        ReleaseChannel::Stable => "Stable gets releases after they have run on Beta.",
    }
}

fn link(look: Look, s: &State, title: &str, url: &'static str) -> El {
    let open = Button::new(format!("settings/link/{title}"), url.trim_start_matches("https://"))
        .variant(Variant::Link)
        .size(Size::Xs)
        .on_press(move |_: &mut State, tx| {
            if !crate::platform::background()
                && let Err(error) = tx.open_url(url)
            {
                eprintln!("settings: {error}");
            }
        });
    setting(look, s, title, None, open.build(look))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let update = s.host.updates.state();
    let ready = update.ready();
    let busy =
        matches!(update.status, UpdateStatus::Checking | UpdateStatus::Downloading | UpdateStatus::Installing | UpdateStatus::Unavailable);
    let channel = CHANNELS.iter().position(|c| *c == store.release_channel).unwrap_or(0);
    let channel_select = select(look, s, "settings/channel", "Release channel", &["Stable", "Beta"], channel, layer, |s, i, _| {
        s.settings_change(|store| store.release_channel = CHANNELS[i]);
    });
    let action = Button::new(
        "settings/update",
        if update.installing() {
            "Restarting…"
        } else if ready {
            "Install & restart"
        } else {
            "Check for updates"
        },
    )
    .variant(if ready { Variant::Primary } else { Variant::Secondary })
    .size(Size::Sm)
    .disabled(busy)
    .on_press(|s: &mut State, _| {
        if s.host.updates.state().ready() {
            s.host.updates.install();
        } else {
            s.host.updates.check();
            s.host.updates.unavailable();
        }
    });
    let description = [update_description(update), install_note(update).to_string()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let updates = if ready {
        setting_dot(look, s, "Update available", Some(&description), action.build(look))
    } else {
        setting(look, s, "Updates", Some(&description), action.build(look))
    }
    .key(super::rows::row_key("Updates"));
    col().w_full().child(page_title(look, "About")).child(group(
        look,
        s,
        Some("Milagre"),
        None,
        vec![
            setting(look, s, "Version", None, value(look, &AppVersion::current().display())),
            setting(look, s, "Release channel", Some(channel_hint(store.release_channel)), channel_select),
            updates,
            check(look, s, AUTO_UPDATE, Some(AUTO_UPDATE_HINT), store.auto_update, |s, on| {
                s.settings_change(|store| store.auto_update = on)
            }),
            setting(look, s, "Runtime", None, value(look, "Rune")),
            setting(look, s, "License", None, value(look, "MIT")),
            link(look, s, "Privacy policy", PRIVACY_URL),
            link(look, s, "Support", SUPPORT_URL),
        ],
    ))
}
