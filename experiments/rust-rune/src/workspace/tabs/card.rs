//! What opens from a tab: the Chat's hover card after the pointer rests 500 ms (`ChatHoverCard`, its shortcut in the
//! header), the right-click menu (`TabMenu`), All tabs, and the dialog closing the main or a running Chat asks.

use rune::{El, Tx, col, el, row, text};
use rune_kit::{HoverCard, Placement};

use super::set::{OpenTab, Tab};
use super::view::{Strip, describe};
use super::workspace::Workspace;
use super::{MAIN_CHAT_CLOSE_TITLE, RUNNING_CHAT_CLOSE_TITLE, main_chat_close_message, running_chat_close_message};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::marks::Tone;
use crate::logic::marks::chat_mark::chat_mark_presentation;
use crate::theme::Look;
use crate::theme::typography::{SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Variant};
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::ui::overlay::menu::{action, context_menu, menu};
use crate::ui::overlay::{Layer, Spot, overlay_kit};
use crate::workspace::sidebar::list::Row;

/// How long the pointer rests on a tab before its card opens, and how long the card waits after it leaves.
pub const HOVER_DELAY: f64 = 0.5;
pub const HOVER_GRACE: f64 = 0.25;
/// The card's width and the space between it and the tab.
pub const CARD_WIDTH: f32 = 256.0;
pub const CARD_GAP: f32 = 6.0;
/// The menus' widths.
pub const MENU_WIDTH: f32 = 220.0;
pub const ALL_TABS_WIDTH: f32 = 300.0;

const OPEN_TIMER: &str = "tabs/card-open";
const CLOSE_TIMER: &str = "tabs/card-close";

fn card_key(id: &str) -> String {
    format!("tabs/card/{id}")
}

fn menu_key(id: &str) -> String {
    format!("tabs/menu/{id}")
}

fn card_open(s: &State) -> bool {
    s.tabs.hovered.as_ref().is_some_and(|id| s.surfaces.is_open(&card_key(id)))
}

fn open_card(s: &mut State) {
    if let Some(id) = s.tabs.hovered.clone()
        && !s.surfaces.any_open()
    {
        s.surfaces.open(&card_key(&id));
    }
}

/// Closes the open tab card, as pressing a tab or the pointer leaving does.
pub fn close_card(s: &mut State) {
    s.timers.cancel(OPEN_TIMER);
    if card_open(s) {
        s.surfaces.close();
    }
    if s.tabs.hovered.is_some() {
        s.tabs.hovered = None;
    }
}

fn hover(s: &mut State, id: &str, on: bool, tx: &mut Tx) {
    if on {
        s.timers.cancel(CLOSE_TIMER);
        let switching = card_open(s) && s.tabs.hovered.as_deref() != Some(id);
        crate::ui::hover::set(&mut s.tabs.hovered, Some(id.to_owned()), tx);
        if switching {
            s.surfaces.open(&card_key(id));
        } else if !card_open(s) && !s.timers.pending(OPEN_TIMER) {
            s.timers.after(OPEN_TIMER, HOVER_DELAY, open_card);
        }
    } else {
        s.timers.cancel(OPEN_TIMER);
        s.timers.after(CLOSE_TIMER, HOVER_GRACE, close_card);
        tx.live_only();
    }
}

/// A Chat tab with its hover card.
pub fn with_hover_card(s: &State, look: Look, id: &str, digit: Option<u8>, chat: &Row, tab: El, layer: &mut Layer) -> El {
    let key = card_key(id);
    let (over_tab, over_card) = (id.to_owned(), id.to_owned());
    let tab = tab.on_hover_change(move |s: &mut State, on: bool, tx: &mut Tx| hover(s, &over_tab, on, tx));
    HoverCard::new(key.clone())
        .label(chat.title.clone())
        .trigger(tab)
        .child(chat_card(look, chat, digit))
        .open(s.surfaces.is_open(&key))
        .placement(Placement::BottomStart)
        .gutter(CARD_GAP)
        .width(CARD_WIDTH)
        .surface_fill(look.t.surface)
        .on_hover_tx(move |s: &mut State, on: bool, tx: &mut Tx| hover(s, &over_card, on, tx))
        .build(&overlay_kit(look), layer)
        .w_fit()
}

/// The shortcut's keycap in the card's header.
fn keycap(look: Look, digit: u8) -> El {
    crate::settings::keybindings::view::keycap(look, &format!("mod+{digit}"), false)
}

fn line(look: Look, icon: &'static rune::Icon, words: String, ink: rune::Color) -> El {
    row()
        .gap(6.0)
        .items_center()
        .child(el().size(16.0, 16.0).center().child(icons::glyph(icon, IconSize::S14, look.t.ink3)))
        .child(text(words).font(look.ui(TEXT_12)).color(ink).truncate().shrink())
}

/// `ChatHoverCard`: the title and shortcut, then what the Chat is doing, its PRs, diff, branch, issue and folder.
pub fn chat_card(look: Look, chat: &Row, digit: Option<u8>) -> El {
    let t = look.t;
    let header = row()
        .gap(8.0)
        .child(text(chat.title.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).wrap().max_lines(3).grow(1.0).min_w(0.0))
        .children(digit.map(|digit| keycap(look, digit)));
    let presentation = chat_mark_presentation(chat.mark);
    let status = if chat.failed && presentation.label.is_empty() {
        Some(("Last turn failed".to_owned(), t.red_ink))
    } else {
        let ink = match presentation.tone {
            Tone::Orange => t.orange_ink,
            Tone::Red => t.red_ink,
            _ => t.ink2,
        };
        Some(presentation.label.to_owned()).filter(|label| !label.is_empty()).map(|label| (label, ink))
    };
    let mut lines = col().gap(6.0);
    if let Some((words, ink)) = status {
        lines = lines.child(line(look, &icons::BUBBLE_CHAT, words, ink));
    }
    for pr in &chat.prs {
        lines = lines.child(line(look, &icons::GIT_PULL_REQUEST, pr.description.clone(), t.ink2));
    }
    if !chat.gitless {
        let diff =
            chat.diff.filter(|(added, removed)| added + removed > 0).map_or_else(|| "No changes".to_owned(), |(a, r)| format!("+{a} −{r}"));
        lines = lines.child(line(look, &icons::FILE_DIFF, diff, t.ink2));
    }
    if let Some(branch) = &chat.branch {
        lines = lines.child(line(look, &icons::GIT_BRANCH, branch.clone(), t.ink2));
    }
    if let Some(issue) = &chat.linear {
        lines = lines.child(line(look, &icons::LOGO_LINEAR_MONO, issue.clone(), t.ink2));
    }
    if let Some(folder) = chat.path.as_deref().and_then(|path| path.rsplit('/').find(|part| !part.is_empty())) {
        lines = lines.child(line(look, &icons::FOLDER_01, folder.to_owned(), t.ink2));
    }
    col().key("tabs/card").padding(8.0).gap(8.0).w_full().child(header).child(lines)
}

/// The tab's right-click menu: Go to parent Chat, Show beside the Chat or on its own, Close tab, Close other tabs.
pub fn with_menu(s: &State, look: Look, ws: &Workspace, open: &OpenTab, tab: El, layer: &mut Layer) -> El {
    let id = open.id();
    let key = menu_key(&id);
    let parent = open
        .tab
        .chat()
        .filter(|_| matches!(open.tab, Tab::Chat { .. }))
        .and_then(|chat| ws.parent_of(chat))
        .filter(|parent| ws.has(*parent));
    let (page, beside) = (open.tab.is_page(), open.beside);
    let access: crate::ui::overlay::Access<State> = |s: &mut State| &mut s.surfaces;
    let rows = move |mut menu: rune_kit::Menu| {
        let id = id.clone();
        if parent.is_some() {
            let id = id.clone();
            menu = menu.item(action("Go to parent Chat", access, move |s: &mut State, _| s.tabs_go_to_parent(&id)));
        }
        if page {
            let id = id.clone();
            let label = if beside { "Show on its own" } else { "Show beside the Chat" };
            menu = menu.item(action(label, access, move |s: &mut State, _| s.tabs_set_beside(&id, !beside)));
        }
        let (close, others) = (id.clone(), id);
        menu.item(action("Close tab", access, move |s: &mut State, _| s.tabs_request_close(&close)))
            .item(action("Close other tabs", access, move |s: &mut State, _| s.tabs_close_others(&others)))
            .min_width(MENU_WIDTH)
    };
    let spot = Spot { key: &key, label: "Tab", open: s.surfaces.is_open(&key) };
    context_menu(look, spot, s.surfaces.point(&key), tab, rows, access, layer)
}

/// All tabs (`AllTabsMenu`): every tab of the set, the one in front checked.
pub fn all_tabs(s: &State, look: Look, strip: &Strip, layer: &mut Layer) -> El {
    let Strip { ws, set, pages, .. } = *strip;
    let key = "tabs/all";
    let label = format!("All tabs ({})", set.tabs.len());
    let open = s.surfaces.is_open(key);
    let trigger = IconButton::new("tabs/all-trigger", &icons::ARROW_DOWN_01, label.clone()).size(IconSide::S24).expanded(open).build(look);
    let access: crate::ui::overlay::Access<State> = |s: &mut State| &mut s.surfaces;
    let entries: Vec<(String, String, &'static rune::Icon, bool)> = set
        .tabs
        .iter()
        .map(|open| {
            let (name, icon) = describe(s, ws, pages, &open.tab);
            let subchat = matches!(open.tab, Tab::Chat { chat } if ws.parent_of(chat).is_some_and(|parent| ws.has(parent)));
            let icon = if subchat { &icons::CORNER_DOWN_RIGHT } else { icon };
            (open.id(), name, icon, set.active.as_deref() == Some(open.id().as_str()))
        })
        .collect();
    let rows = move |mut menu: rune_kit::Menu| {
        for (id, name, icon, active) in entries {
            menu = menu.item(action(&name, access, move |s: &mut State, _| s.tabs_select(&id)).icon(icon).checked(active));
        }
        menu.min_width(ALL_TABS_WIDTH)
    };
    menu(look, Spot { key, label: &label, open }, trigger, rows, access, layer)
}

/// `CloseChatDialog`, while a close waits on it.
pub fn close_dialog(s: &State, look: Look, layer: &mut Layer) {
    let Some(confirm) = &s.tabs.confirm else { return };
    let (title, message) = if confirm.running {
        (RUNNING_CHAT_CLOSE_TITLE, running_chat_close_message(&confirm.title))
    } else {
        (MAIN_CHAT_CLOSE_TITLE, main_chat_close_message(&confirm.title))
    };
    let spec = DialogSpec { key: "tabs/close-dialog", title, description: Some(&message), width: 400.0, bar: false };
    let close = |s: &mut State, _: &mut Tx| s.tabs_cancel_close();
    let buttons = vec![
        Button::new("tabs/close-cancel", "Cancel").variant(Variant::Ghost).on_press(close).build(look),
        Button::new("tabs/close-confirm", "Close tab").on_press(|s: &mut State, _: &mut Tx| s.tabs_confirm_close()).build(look),
    ];
    dialog(look, spec, el(), buttons, close, layer);
}
