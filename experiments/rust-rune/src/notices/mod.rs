//! What the window says over everything else (`UpdateNotice.tsx`, `PersistenceNotice.tsx`, `Notice.tsx`,
//! `lib/toast.tsx`): the update pill that opens into its card, the provider CLI updates with it, the notice over
//! the composer, the toasts at the window's foot and the cards for saves that failed.

pub mod provider;
mod save;
pub mod scenes;
#[cfg(test)]
mod tests;
mod update;

use rune::Tx;

use crate::app::State;
use crate::platform::updates::{AppUpdate, UpdateStatus};
use crate::theme::Look;
use crate::ui::overlay::Layer;
use crate::ui::overlay::toast::{ToastSpec, Toasts, region};
use provider::{ORDER, ProviderUpdate, Status};

/// How long the notice over the composer stays.
pub const NOTICE_SECONDS: f64 = 12.0;
/// How long installed CLI updates stay listed in the pill.
pub const DONE_LINGER: f64 = 4.0;
/// How long the card for one CLI stays open once it installed.
pub const DONE_CLOSE: f64 = 1.6;

/// The card's presentation: the version it last opened for, whether it is open, whether Milagre's own update is
/// in it, and whether that update was dismissed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Presentation {
    pub version: String,
    pub open: bool,
    pub app: bool,
    pub dismissed: bool,
}

/// What the card holds: Milagre's update alone, one CLI's, or a list.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    App,
    Cli,
    List,
}

#[derive(Debug, Default)]
pub struct Notices {
    pub presentation: Presentation,
    /// "What's new" is open for this version.
    pub notes: Option<String>,
    pub request_error: Option<String>,
    /// The provider CLI updates the host reported, sorted by [`ORDER`].
    pub providers: Vec<ProviderUpdate>,
    /// A failed CLI update's command was copied.
    pub copied: bool,
    /// When every listed CLI update had installed, on the window's clock.
    pub done_since: Option<f64>,
    /// The notice over the composer and when it goes.
    pub notice: Option<(String, f64)>,
    pub toasts: Toasts,
    /// What a save retry said, by scope key.
    pub save_errors: Vec<(String, String)>,
    /// Save retries the host hasn't answered, by scope key.
    pub retries: Vec<(String, crate::workspace::panel::changes::load::Read<crate::data::ActionReply>)>,
}

impl Notices {
    fn fresh(&self, update: &AppUpdate) -> bool {
        let version = update.version.as_deref().unwrap_or_default();
        !version.is_empty() && (update.ready() || update.failed()) && self.presentation.version != version
    }

    /// The presentation after a new downloaded or failed version opened the card.
    pub fn presented(&self, update: &AppUpdate) -> Presentation {
        if self.fresh(update) {
            Presentation { version: update.version.clone().unwrap_or_default(), open: true, app: true, dismissed: false }
        } else {
            self.presentation.clone()
        }
    }

    pub fn open(&self, update: &AppUpdate) -> bool {
        self.presented(update).open || update.installing()
    }

    /// Milagre's own update is in the notice.
    pub fn app_shown(&self, update: &AppUpdate) -> bool {
        let p = self.presented(update);
        !matches!(update.status, UpdateStatus::Idle | UpdateStatus::Unavailable)
            && (update.installing() || !p.dismissed)
            && (update.ready() || update.installing() || update.downloading() || update.failed() || (self.open(update) && p.app))
    }

    pub fn single(&self, update: &AppUpdate) -> Option<&ProviderUpdate> {
        match self.providers.as_slice() {
            [only] if !self.app_shown(update) => Some(only),
            _ => None,
        }
    }

    pub fn mode(&self, update: &AppUpdate) -> Mode {
        if self.providers.is_empty() {
            Mode::App
        } else if self.single(update).is_some() {
            Mode::Cli
        } else {
            Mode::List
        }
    }

    pub fn cli_busy(&self) -> bool {
        self.providers.iter().any(|item| item.status == Status::Updating)
    }

    pub fn all_done(&self) -> bool {
        !self.providers.is_empty() && self.providers.iter().all(|item| item.status == Status::Done)
    }

    /// The notice draws at all.
    pub fn shown(&self, update: &AppUpdate) -> bool {
        self.app_shown(update) || !self.providers.is_empty()
    }

    /// Replaces the host's CLI updates, in the order the card lists them.
    pub fn set_providers(&mut self, mut items: Vec<ProviderUpdate>) {
        items.sort_by_key(|item| ORDER.iter().position(|id| *id == item.provider).unwrap_or(ORDER.len()));
        self.providers = items;
        self.done_since = None;
    }

    fn clear_done(&mut self) {
        self.providers.retain(|item| item.status != Status::Done);
        self.done_since = None;
    }
}

impl State {
    fn notices_present(&mut self) {
        self.notices.presentation = self.notices.presented(self.host.updates.state());
    }

    /// The pill's press: the card opens.
    pub fn update_expand(&mut self) {
        self.notices_present();
        self.notices.presentation.open = true;
    }

    /// An outside press or Escape: the card folds back into the pill, unless Milagre is restarting.
    pub fn update_close(&mut self) {
        if self.host.updates.state().installing() {
            return;
        }
        self.notices_present();
        self.notices.presentation.open = false;
        self.notices.presentation.app = false;
    }

    /// The card's close button: Milagre's update stays out of the pill until the next version, the CLI updates go.
    pub fn update_dismiss(&mut self) {
        let update = self.host.updates.state().clone();
        if update.installing() || self.notices.cli_busy() {
            return;
        }
        let app = self.notices.app_shown(&update);
        self.notices_present();
        let p = &mut self.notices.presentation;
        p.open = false;
        p.app = false;
        p.dismissed = p.dismissed || app;
        self.notices.providers.retain(|item| item.status == Status::Done);
    }

    /// Install & restart, or Try again after a failure.
    pub fn update_act(&mut self) {
        self.notices.request_error = None;
        let updates = &mut self.host.updates;
        if updates.state().ready() {
            if !updates.install() {
                self.notices.request_error = Some("Could not restart Milagre. Try again.".into());
            }
        } else if updates.state().failed() {
            updates.retry();
        } else {
            updates.check();
            updates.unavailable();
        }
    }

    pub fn update_notes(&mut self, open: bool) {
        self.notices.notes = open.then(|| self.host.updates.state().version.clone().unwrap_or_default());
    }

    /// Update or Try again on a CLI. The host has no `cli:update` here, so the update fails and says so.
    pub fn provider_update_install(&mut self, provider: &str) {
        if self.notices.cli_busy() {
            return;
        }
        self.notices.copied = false;
        if let Some(item) = self.notices.providers.iter_mut().find(|item| item.provider == provider) {
            item.status = Status::Failed;
            item.error = Some("This computer's host doesn't install CLI updates from this window yet.".into());
        }
    }

    /// Update all, or Update n more.
    pub fn provider_update_all(&mut self) {
        let left: Vec<&'static str> = self
            .notices
            .providers
            .iter()
            .filter(|item| matches!(item.status, Status::Available | Status::Failed))
            .map(|item| item.provider)
            .collect();
        for provider in left {
            self.provider_update_install(provider);
        }
    }

    /// `setNotice`: a line over the composer for 12 seconds.
    pub fn notify(&mut self, words: impl Into<String>, tx: &mut Tx) {
        let due = tx.clock() + NOTICE_SECONDS;
        self.notices.notice = Some((words.into(), due));
        tx.wake_at(due);
    }

    pub fn notice_dismiss(&mut self) {
        self.notices.notice = None;
    }

    /// `showToast`.
    pub fn toast(&mut self, spec: ToastSpec, tx: &mut Tx) -> u64 {
        self.notices.toasts.push(spec, tx)
    }
}

/// The notices' timers: the notice over the composer, the toasts, and installed CLI updates leaving.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = s.notices.toasts.tick(clock, tx);
    changed |= s.save_retries_land();
    if s.notices.notice.as_ref().is_some_and(|(_, due)| *due <= clock) {
        s.notices.notice = None;
        changed = true;
    }
    let update = s.host.updates.state().clone();
    let open = s.notices.open(&update);
    let close_after = open && s.notices.mode(&update) == Mode::Cli;
    if !s.notices.all_done() || s.notices.app_shown(&update) || (open && !close_after) {
        s.notices.done_since = None;
        return changed;
    }
    let since = *s.notices.done_since.get_or_insert(clock);
    let wait = if close_after { DONE_CLOSE } else { DONE_LINGER };
    if clock - since < wait {
        tx.wake_at(since + wait);
        return changed;
    }
    if close_after {
        s.notices_present();
        s.notices.presentation.open = false;
        s.notices.presentation.app = false;
        s.notices.done_since = None;
    } else {
        s.notices.clear_done();
    }
    true
}

/// Everything the notices draw, on the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    save::overlay(s, look, layer);
    update::overlay(s, look, layer);
    layer.push(region(
        look,
        &s.notices.toasts,
        |_: &mut State, _, _: &mut Tx| {},
        |s: &mut State, id, _: &mut Tx| s.notices.toasts.dismiss(id),
    ));
}
