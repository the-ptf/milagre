//! Snooze (`ChatRowSnooze.tsx`, `SnoozeMenu.tsx`, `SnoozedSection.tsx`): a row's Snooze button and its options menu,
//! and the Snoozed section above Done, where a Chat waits until it wakes. A snoozed Chat takes its Subchats with it
//! (`withoutSleepingFamilies`) and a folded Worktree row takes its tabs.

use rune::{El, PointerPress, Tx, row, text};
use rune_kit::{Kit, MenuItem};

use super::done::{AsideAction, aside_row, aside_section, toggle};
use super::list::Row;
use super::menu::SnoozeOption;
use crate::app::State;
use crate::icons;
use crate::logic::lists::snooze::wake_label;
use crate::settings::snooze::{menu_choices, time_of, with_clock_at};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_11, weight};

pub const SNOOZE_MENU: &str = "sidebar/snooze-menu";
pub const SNOOZE_MENU_WIDTH: f32 = 240.0;

impl State {
    pub fn sidebar_toggle_snoozed(&mut self) {
        self.sidebar.snoozed_open = !self.sidebar.snoozed_open;
        self.sidebar_keep();
    }

    pub fn sidebar_close_snooze_menu(&mut self) {
        self.sidebar.snooze_menu = None;
    }

    /// What Snooze offers now, for the menu and the button.
    pub fn sidebar_snooze_options(&self) -> Vec<SnoozeOption> {
        menu_choices(self, self.sidebar_clock())
            .into_iter()
            .map(|(choice, when)| SnoozeOption { id: choice.id, label: choice.label, until: choice.until, when })
            .collect()
    }

    /// A Snooze button's press: the options menu when there are any, else Snooze for Settings › General's duration.
    pub fn sidebar_press_snooze(&mut self, key: &str, at: PointerPress) {
        if self.sidebar.snooze_menu.as_ref().is_some_and(|(open, _)| open == key) {
            self.sidebar.snooze_menu = None;
        } else if self.sidebar_snooze_options().is_empty() {
            let now = self.sidebar_clock();
            let minutes = i64::from(self.settings.store.snooze_minutes);
            self.sidebar_snooze(key, now + minutes * 60_000);
        } else {
            self.sidebar.menu = None;
            self.sidebar.snooze_menu = Some((key.to_owned(), at));
        }
    }

    pub(super) fn sidebar_set_snoozed(&mut self, key: &str, until: Option<i64>) {
        if let Some(chat) = self.sidebar_chat_slot(key) {
            chat.snoozed_until = until;
        } else if !key.rsplit_once('#').is_some_and(|(scope, _)| crate::logic::identity::scopes::is_link_scope_key(scope)) {
            return;
        }
        self.sidebar_send(crate::data::HostWrite::PatchChat { chat: key.to_owned(), patch: crate::data::ChatPatch::SnoozedUntil(until) });
    }

    /// Snoozes the Chat and the Chats folded into its row until `until`; ⌘Z wakes them.
    pub fn sidebar_snooze(&mut self, key: &str, until: i64) {
        self.sidebar.menu = None;
        self.sidebar.snooze_menu = None;
        let keys = self.sidebar_row_keys(key);
        for key in &keys {
            self.sidebar_set_snoozed(key, Some(until));
        }
        self.sidebar.book.snooze(&keys, until);
        self.sidebar_after_book();
    }

    pub fn sidebar_wake(&mut self, key: &str) {
        self.sidebar.menu = None;
        self.sidebar_set_snoozed(key, None);
        self.sidebar.refresh();
    }
}

/// A row's Snooze button, for the hover actions beside Done.
pub fn button(look: Look, r: &Row) -> El {
    let t = look.t;
    let key = r.key.clone();
    row()
        .key(format!("sidebar/snooze/{}", r.key))
        .size(20.0, 20.0)
        .justify_center()
        .items_center()
        .radius(crate::theme::metrics::RADIUS_INLINE)
        .hover_alone()
        .role("button")
        .label(format!("Snooze {}", r.title))
        .help("Snooze")
        .expanded(false)
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            if let Some(press) = tx.press_point() {
                s.sidebar_press_snooze(&key, press.window());
            }
        })
        .child(rune::icon(&icons::ALARM_CLOCK, 14.0).icon_stroke_scale(1.0).color(t.ink2).hover(t.ink))
}

/// The open options menu, for the window's overlay layer.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some((key, at)) = s.sidebar.snooze_menu.clone() else { return };
    let title = s.sidebar.row(&key).map(|row| row.title.clone()).unwrap_or_default();
    let mut menu = rune_kit::context_menu(SNOOZE_MENU, rune::el().key("sidebar/snooze-menu-anchor").size(0.0, 0.0), Some(at))
        .label(format!("Snooze {title} until"))
        .min_width(SNOOZE_MENU_WIDTH)
        .on_close(|s: &mut State| s.sidebar_close_snooze_menu());
    for option in s.sidebar_snooze_options() {
        let (key, until, id) = (key.clone(), option.until, option.id);
        menu = menu.item(
            MenuItem::new(option.label)
                .key(format!("{SNOOZE_MENU}/{id}"))
                .shortcut(option.when)
                .on_select(move |s: &mut State| s.sidebar_snooze(&key, until)),
        );
    }
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}

fn wake_time(look: Look, s: &State, r: &Row, now: i64) -> Option<El> {
    let until = r.snoozed_until?;
    let t = look.t;
    let when = with_clock_at(s, now, |clock| time_of(until, clock));
    Some(
        row()
            .key("sidebar/snooze-left")
            .gap(4.0)
            .items_center()
            .help(format!("Wakes {when}"))
            .group_opacity(1.0, 0.0)
            .child(rune::icon(&icons::ALARM_CLOCK, 11.0).icon_stroke_scale(2.0 / 1.8).color(t.ink3))
            .child(text(wake_label(until, now)).font(look.sidebar(weight(TEXT_11, MEDIUM))).color(t.ink3)),
    )
}

/// The Snoozed section, or nothing while no Chat is snoozed.
pub fn section(s: &State, look: Look) -> Option<El> {
    let rows = &s.sidebar.lists.snoozed;
    if rows.is_empty() {
        return None;
    }
    let open = s.sidebar.snoozed_open;
    let head = toggle(look, "sidebar/snoozed", "Snoozed", open, rows.len(), State::sidebar_toggle_snoozed);
    let with_computer = s.sidebar.data.computers.ids().len() > 1;
    let now = s.sidebar.now;
    let items = if open {
        rows.iter()
            .map(|r| {
                let key = r.key.clone();
                let action = AsideAction {
                    key: format!("sidebar/wake/{}", r.key),
                    label: format!("Wake {}", r.title),
                    help: "Wake",
                    icon: &icons::ALARM_CLOCK_OFF,
                    run: Box::new(move |s| s.sidebar_wake(&key)),
                };
                aside_row(look, r, with_computer, wake_time(look, s, r, now), action)
            })
            .collect()
    } else {
        Vec::new()
    };
    Some(aside_section("sidebar/snoozed-section", "Snoozed", head, open, items))
}
