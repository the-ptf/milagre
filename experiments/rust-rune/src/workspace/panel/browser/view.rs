//! The Browser card as `BrowserPanel.tsx` lays it out: a 40-point tab row (`BrowserTabs`), a 40-point toolbar
//! (`BrowserToolbar`) and the page slot (`BrowserPage`), which shows the start page on a blank tab, why a page didn't
//! load, or nothing while the native page lies over it.

use rune::{El, KeyEvent, Tx, col, el, row, text};

use super::address::{BLANK, address_text, host_label, same_page};
use super::feed::{BrowserCandidate, BrowserTarget, ChatPort, TargetSource};
use super::model::BrowserTab;
use super::{ADDRESS_KEY, covered};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::platform::webview;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Toggle, Variant};
use crate::ui::field::entry;
use crate::ui::motion::Press;
use crate::workspace::dock::{PanelKind, cards};
use crate::workspace::{GUTTER, dock_room, shortcut};

/// The tab row's and the toolbar's height (`h-10`).
pub const ROW_HEIGHT: f32 = 40.0;
const TAB_BASIS: f32 = 140.0;
const TAB_MAX: f32 = 180.0;

fn blank_tab() -> BrowserTab {
    BrowserTab { url: BLANK.to_owned(), ..BrowserTab::default() }
}

/// A tab's name: its title, else New page or its host.
pub fn tab_name(tab: &BrowserTab) -> String {
    if !tab.title.is_empty() {
        return tab.title.clone();
    }
    if tab.blank() { "New page".to_owned() } else { host_label(&tab.url).to_owned() }
}

/// The card's header and body for the open Chat. `drawn` is false for the dock's card while the maximized one draws
/// over it: it stays empty, so only one card places the page.
pub fn content(s: &State, look: Look, drawn: bool) -> (Option<El>, El) {
    if !drawn {
        return (Some(el().h(ROW_HEIGHT)), el());
    }
    let key = (*s.open).clone().unwrap_or_default();
    let tab = s.browser_tab().cloned().unwrap_or_else(blank_tab);
    let body = col().key("browser/body").w_full().grow(1.0).min_h(0.0).child(toolbar(s, look, &tab)).child(page(s, look, &key, &tab));
    if s.browser.staged.is_some() {
        return (Some(el()), body);
    }
    (Some(tabs_row(s, look, &key, &tab)), body)
}

/// Maximize browser: the card over the Chat and the cards left of it, up to its own right edge.
pub fn expanded_card(s: &State, look: Look) -> Option<El> {
    if !s.browser.expanded || !s.dock.is_open(PanelKind::Browser) {
        return None;
    }
    let room = dock_room(s);
    let gaps = cards::CARD_GAP * s.dock.open_panels().len() as f32;
    let mut right = cards::chat_width(&s.dock, room);
    for (kind, width) in s.dock.widths(room - gaps) {
        right += cards::CARD_GAP + width;
        if kind == PanelKind::Browser {
            break;
        }
    }
    let height = (s.window()[1] - crate::workspace::CHROME_HEIGHT - GUTTER).max(0.0);
    let card = cards::card_with(look, PanelKind::Browser, right, content(s, look, true), |s: &mut State| &mut s.dock);
    Some(el().key("browser/expanded").absolute(0.0, 0.0).w(right).h(height).child(card))
}

fn tabs_row(s: &State, look: Look, key: &str, front: &BrowserTab) -> El {
    let t = look.t;
    let chat = s.browser.tabs.chat(key);
    let feed = s.browser.feed(key);
    let own: Vec<String> = chat.tabs.iter().map(|tab| tab.url.clone()).collect();
    let dismissed = s.browser.tabs.dismissed(key);
    let attached: Vec<&BrowserTarget> = feed.targets.iter().filter(|target| target.source == TargetSource::Attached).collect();
    let busy = feed.attaching.is_some();
    let mut list = row().key("browser/tabs").role("tablist").label("Pages").grow(1.0).min_w(0.0).gap(4.0).items_center();
    if chat.tabs.is_empty() {
        list = list.child(tab_view(look, front, true, None, busy));
    }
    for tab in &chat.tabs {
        let detach =
            attached.iter().find(|target| same_page(&target.url) == same_page(&tab.url)).map(|target| target.browser_id().to_owned());
        list = list.child(tab_view(look, tab, Some(&tab.id) == chat.active.as_ref(), detach, busy));
    }
    for target in feed.shown_targets(&dismissed, &own) {
        list = list.child(streamed_tab(look, target, busy));
    }
    let expanded = s.browser.expanded;
    row()
        .key("browser/tab-row")
        .h(ROW_HEIGHT)
        .w_full()
        .px(8.0)
        .gap(4.0)
        .items_center()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(list)
        .child(
            IconButton::new("browser/new", &icons::PLUS_SIGN, "New page").on_press(|s: &mut State, tx| s.browser_new_tab(tx)).build(look),
        )
        .child(
            IconButton::new(
                "browser/maximize",
                if expanded { &icons::ARROW_SHRINK_01 } else { &icons::ARROW_EXPAND_01 },
                if expanded { "Restore browser" } else { "Maximize browser" },
            )
            .toggle(if expanded { Toggle::On } else { Toggle::Off })
            .on_press(|s: &mut State, _| s.browser_toggle_expanded())
            .build(look),
        )
        .child(
            IconButton::new("browser/hide", &icons::CANCEL_01, "Hide Browser panel")
                .shortcut(shortcut(s, Command::ToggleBrowser))
                .on_press(|s: &mut State, _| s.close_browser())
                .build(look),
        )
}

fn tab_shell(key: String, selected: bool, look: Look) -> El {
    let t = look.t;
    let shell = row()
        .key(key)
        .h(28.0)
        .w(TAB_BASIS)
        .grow(1.0)
        .shrink()
        .max_w(TAB_MAX)
        .min_w(0.0)
        .pl(8.0)
        .pr(4.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .hover_group();
    if selected { shell.fill(t.hover2) } else { shell.hover(t.hover) }
}

fn tab_icon(look: Look, tab: &BrowserTab) -> El {
    if tab.loading && tab.error.is_none() {
        return crate::ui::spinner(look.t, 12.0);
    }
    icons::glyph(&icons::GLOBE_02, IconSize::S14, look.t.ink3)
}

fn tab_view(look: Look, tab: &BrowserTab, selected: bool, detach: Option<String>, busy: bool) -> El {
    let t = look.t;
    let name = tab_name(tab);
    let id = tab.id.clone();
    let press = id.clone();
    let tip = Some(address_text(&tab.url)).filter(|text| !text.is_empty()).map_or_else(|| name.clone(), str::to_owned);
    let button = row()
        .key(format!("browser/tab/{id}/select"))
        .role("tab")
        .label(name.clone())
        .help(tip)
        .checked(selected)
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(6.0)
        .items_center()
        .on_press(move |s: &mut State| s.browser_select(&press))
        .child(tab_icon(look, tab))
        .child(
            text(name.clone())
                .font(look.ui(weight(TEXT_12, MEDIUM)))
                .color(if selected { t.ink } else { t.ink2 })
                .truncate()
                .grow(1.0)
                .min_w(0.0),
        );
    let close_id = id.clone();
    let close = IconButton::new(format!("browser/tab/{id}/close"), &icons::CANCEL_01, format!("Close {name}"))
        .size(IconSide::S20)
        .on_press(move |s: &mut State, _| s.browser_close_tab(&close_id))
        .build(look);
    let middle = id.clone();
    tab_shell(format!("browser/tab/{id}"), selected, look)
        .on_middle_press(move |s: &mut State, _| s.browser_close_tab(&middle))
        .child(button)
        .children(detach.map(|browser| {
            IconButton::new(format!("browser/tab/{id}/detach"), &icons::UNLINK_04, format!("Detach {name} from this Chat"))
                .size(IconSide::S20)
                .disabled(busy)
                .on_press(move |s: &mut State, _| s.browser_detach(&browser))
                .build(look)
        }))
        .child(if selected { close } else { close.group_opacity(0.0, 1.0) })
}

fn streamed_tab(look: Look, target: &BrowserTarget, busy: bool) -> El {
    let t = look.t;
    let name = if target.title.is_empty() { host_label(&target.url).to_owned() } else { target.title.clone() };
    let id = target.id.clone();
    let view = id.clone();
    let button = row()
        .key(format!("browser/target/{id}/view"))
        .role("tab")
        .label(name.clone())
        .help(format!("{} · {}", target.source.label(), target.url))
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(6.0)
        .items_center()
        .on_press(move |s: &mut State| s.browser_view_target(&view))
        .child(icons::glyph(&icons::BROWSER, IconSize::S14, t.ink3))
        .child(text(name.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).truncate().grow(1.0).min_w(0.0));
    let dismiss = id.clone();
    let browser = target.browser_id().to_owned();
    row()
        .key(format!("browser/target/{id}"))
        .h(28.0)
        .w(TAB_BASIS)
        .grow(1.0)
        .shrink()
        .max_w(TAB_MAX)
        .min_w(0.0)
        .pl(8.0)
        .pr(4.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover.alpha(0.6))
        .no_window_drag()
        .hover_group()
        .child(button)
        .children((target.source == TargetSource::Attached).then(|| {
            IconButton::new(format!("browser/target/{id}/detach"), &icons::UNLINK_04, format!("Detach {name} from this Chat"))
                .size(IconSide::S20)
                .tooltip("Detach this browser from this Chat")
                .disabled(busy)
                .on_press(move |s: &mut State, _| s.browser_detach(&browser))
                .build(look)
                .group_opacity(0.0, 1.0)
        }))
        .child(
            IconButton::new(format!("browser/target/{id}/close"), &icons::CANCEL_01, format!("Close {name}"))
                .size(IconSide::S20)
                .on_press(move |s: &mut State, _| s.browser_dismiss_target(&dismiss))
                .build(look)
                .group_opacity(0.0, 1.0),
        )
}

fn address_keys(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if key.key != rune::Key::Escape {
        return false;
    }
    s.browser_restore_address(tx);
    true
}

fn toolbar(s: &State, look: Look, tab: &BrowserTab) -> El {
    let t = look.t;
    let blank = tab.blank();
    let loading = tab.loading && tab.error.is_none();
    let focused = s.browser.address.focused;
    let input = entry(look, &s.browser.address, look.ui(weight(TEXT_12, REGULAR)), "Address or search")
        .key(ADDRESS_KEY)
        .label("Address")
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.browser.address)
        .on_input_change(|s: &mut State, _| s.browser.editing = true)
        .on_submit(|s: &mut State, tx| s.browser_submit(tx))
        .on_input_key(address_keys)
        .on_focus_change(|s: &mut State, focused, _| s.browser_address_focused(focused));
    let field = row()
        .key("browser/address-box")
        .grow(1.0)
        .min_w(0.0)
        .h(28.0)
        .pl(10.0)
        .pr(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, rune::Color::TRANSPARENT)
        .fill(if focused { t.surface } else { t.hover })
        .no_window_drag()
        .child(input);
    let reload = IconButton::new(
        "browser/reload",
        if loading { &icons::CANCEL_01 } else { &icons::REFRESH_01 },
        if loading { "Stop loading" } else { "Reload" },
    )
    .tooltip(if loading { "Stop" } else { "Reload" })
    .shortcut((!loading).then(|| "⌘R".to_owned()))
    .disabled(blank)
    .on_press(|s: &mut State, _| s.browser_reload())
    .build(look);
    row()
        .key("browser/toolbar")
        .h(ROW_HEIGHT)
        .w_full()
        .px(8.0)
        .gap(4.0)
        .items_center()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(
            IconButton::new("browser/back", &icons::ARROW_LEFT_01, "Back")
                .disabled(!tab.can_go_back)
                .on_press(|s: &mut State, _| s.browser_back())
                .build(look),
        )
        .child(
            IconButton::new("browser/forward", &icons::ARROW_RIGHT_01, "Forward")
                .disabled(!tab.can_go_forward)
                .on_press(|s: &mut State, _| s.browser_forward())
                .build(look),
        )
        .child(reload)
        .child(field)
        .child(IconButton::new("browser/comment", &icons::COMMENT_ADD_01, "Comment on this page").disabled(true).build(look))
        .child(
            IconButton::new("browser/external", &icons::LINK_SQUARE_02, "Open in your default browser")
                .disabled(blank)
                .on_press(|s: &mut State, tx| s.browser_open_external(tx))
                .build(look),
        )
}

fn page(s: &State, look: Look, key: &str, tab: &BrowserTab) -> El {
    let t = look.t;
    let error = s.browser.page_error(key, tab);
    let frame = col()
        .key("browser/page")
        .role("region")
        .label("Page")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .fill(t.surface)
        .on_layout(|s: &mut State, rect| s.browser_slot(rect));
    let inner = if let Some(error) = error {
        failed(look, &error)
    } else if tab.blank() {
        start_page(s, look, key)
    } else if webview::live() && !covered(s) {
        el().grow(1.0)
    } else {
        stand_in(look, tab)
    };
    frame.child(inner)
}

fn centered() -> El {
    col().w_full().grow(1.0).min_h(0.0).center().px(32.0)
}

fn failed(look: Look, error: &str) -> El {
    let t = look.t;
    centered()
        .key("browser/error")
        .role("alert")
        .gap(12.0)
        .child(text(error.to_owned()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).wrap().max_w(320.0).align(rune::Align::Center))
        .child(
            Button::new("browser/try-again", "Try again")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| s.browser_try_again())
                .build(look),
        )
}

/// What holds the page's place where no native page draws: a run without a window, or a page under an overlay.
fn stand_in(look: Look, tab: &BrowserTab) -> El {
    let t = look.t;
    centered()
        .key("browser/stand-in")
        .gap(8.0)
        .child(icons::glyph(&icons::GLOBE_02, IconSize::S18, t.ink4))
        .child(text(address_text(&tab.url).to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().max_w(320.0))
}

fn start_page(s: &State, look: Look, key: &str) -> El {
    let t = look.t;
    let feed = s.browser.feed(key);
    let servers = feed.servers();
    let mut page = centered().key("browser/start").gap(16.0).child(icons::glyph(&icons::GLOBE_02, IconSize::S18, t.ink4));
    page = if servers.is_empty() {
        page.child(
            text("Enter an address above, like localhost:3000. Servers this Chat starts show here too.")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .wrap()
                .max_w(280.0)
                .align(rune::Align::Center),
        )
    } else {
        page.child(server_list(look, &servers))
    };
    if !feed.others.is_empty() {
        page = page.child(other_browsers(look, &feed.others, super::remote(key), feed.attaching.is_some()));
    }
    page.children(feed.error.as_ref().map(|error| {
        text(error.clone())
            .font(look.ui(weight(TEXT_12, REGULAR)))
            .color(t.red_ink)
            .wrap()
            .max_w(300.0)
            .align(rune::Align::Center)
            .role("alert")
    }))
}

fn list_title(look: Look, label: &str) -> El {
    text(label.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().align(rune::Align::Center).mb(4.0)
}

fn server_list(look: Look, servers: &[&ChatPort]) -> El {
    let t = look.t;
    let mono = weight(TEXT_13, REGULAR).family(look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named));
    let mut list = col().key("browser/servers").w_full().max_w(300.0).gap(4.0).child(list_title(look, "This Chat's servers"));
    for port in servers {
        let url = port.url();
        list = list.child(
            row()
                .key(format!("browser/port/{}", port.port))
                .role("button")
                .label(format!("Open :{}", port.port))
                .w_full()
                .h(32.0)
                .px(12.0)
                .gap(8.0)
                .items_center()
                .radius(RADIUS_CONTROL)
                .hover(t.hover)
                .press_now(t.hover2)
                .no_window_drag()
                .on_press(move |s: &mut State| s.open_in_browser_panel(&url))
                .child(text(format!(":{}", port.port)).font(mono).color(t.ink).w(56.0))
                .child(text(port.command.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).truncate().grow(1.0).min_w(0.0)),
        );
    }
    list
}

fn other_browsers(look: Look, others: &[BrowserCandidate], remote: bool, busy: bool) -> El {
    let t = look.t;
    let title = if remote { "Other browsers on its computer" } else { "Other browsers on this computer" };
    let mut list = col().key("browser/others").w_full().max_w(300.0).gap(4.0).child(list_title(look, title));
    for other in others {
        let name = if other.title.is_empty() { other.browser.clone() } else { other.title.clone() };
        let pages = format!("{} · {} {}", other.browser, other.pages, if other.pages == 1 { "page" } else { "pages" });
        let id = other.id.clone();
        let attach = row()
            .key(format!("browser/other/{}/attach", other.id))
            .role("button")
            .label(format!("Attach {name} to this Chat"))
            .help("Show this browser's pages in this Chat")
            .h(28.0)
            .px(8.0)
            .gap(4.0)
            .items_center()
            .radius(RADIUS_CONTROL)
            .hover(t.hover)
            .hover_group_pointer()
            .no_window_drag()
            .child(icons::glyph(&icons::LINK_01, IconSize::S14, t.ink2).group_color(t.ink))
            .child(text("Attach").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).group_color(t.ink));
        let attach = crate::ui::button::enable(attach, busy, Some(crate::ui::button::press(move |s: &mut State, _| s.browser_attach(&id))));
        list = list.child(
            row()
                .key(format!("browser/other/{}", other.id))
                .w_full()
                .px(12.0)
                .py(6.0)
                .gap(8.0)
                .items_center()
                .child(icons::glyph(&icons::BROWSER, IconSize::S16, t.ink3))
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(text(name).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                        .child(text(pages).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate()),
                )
                .child(attach),
        );
    }
    list
}
