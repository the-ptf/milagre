//! The strip (`WorkspaceTabStrip`): the set's tabs on the top bar's 6-point line where the Chat's title goes, from
//! the Chat column's left edge (never under the bar's buttons) to 20 points short of the corner buttons, then New
//! tab and, while the tabs run past the strip, All tabs.
//!
//! ```text
//! ◫ ◷ ⌕   [◌ Migrate desktop ✕] [↳ ⊙ Port the sidebar] [◍ localhost:5173 •]  +  ⌄        ▤ ▣ ⊟ ◍ ⧉
//! ```

use rune::{Color, El, Tx, el, row, text};

use super::card;
use super::set::{OpenTab, Tab, TabSet};
use super::sync::{drafting, front};
use super::workspace::Workspace;
use super::{NEW_TAB_LABEL, WORKSPACE_TABS_LABEL};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::marks::chat_mark::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::Layer;
use crate::workspace::top_bar::{BAR_END, BAR_GAP};
use crate::workspace::{CHROME_TOP, CORNER_PITCH, GUTTER, main_left};

/// A tab: 28 high, at most 200 wide, 2 apart.
pub const TAB_HEIGHT: f32 = 28.0;
pub const TAB_MAX_WIDTH: f32 = 200.0;
pub const TAB_GAP: f32 = 2.0;
/// The close button's square.
pub const CLOSE_SIDE: f32 = 18.0;
/// The room kept between the strip and the corner buttons.
pub const CORNER_ROOM: f32 = 20.0;
/// How far a press travels before it drags its tab.
pub const DRAG_SLOP: f32 = 5.0;
/// The draft tab's id while the New Chat tray is open.
pub const DRAFT: &str = "draft";

/// Where the strip starts: the Chat column's left edge, past the bar's buttons.
pub fn strip_left(s: &State) -> f32 {
    main_left(s).max(BAR_END + BAR_GAP)
}

/// Where the strip ends, `corner` buttons drawn at the right.
pub fn strip_right(s: &State, corner: usize) -> f32 {
    let room = if corner > 0 { corner as f32 * CORNER_PITCH + CORNER_ROOM } else { 0.0 };
    s.window()[0] - GUTTER - room
}

/// A Chat's title as its row shows it.
pub fn chat_title(s: &State, key: &str) -> String {
    s.sidebar.data.chat(key).or_else(|| link_chat(s, key)).map(|chat| chat.display_title(&[])).unwrap_or_default()
}

fn link_chat<'a>(s: &'a State, key: &str) -> Option<&'a crate::data::Chat> {
    let link = s.link.open.as_ref()?;
    let (scope, id) = key.rsplit_once('#')?;
    if link.opened.link.scope().as_str() != scope {
        return None;
    }
    link.opened.state.chat(id.parse().ok()?)
}

/// The shown set's page titles. The strip reads them before its zone so panel polling does not rebuild it.
pub type PageNames = Vec<(String, String)>;

pub fn page_names(s: &State) -> PageNames {
    let (Some(ws), Some(set)) = (s.tabs.current.as_ref(), s.tabs.shown()) else { return Vec::new() };
    let name = |chat: crate::data::ChatId, page: &str| {
        let found = s.browser.tabs.chat(&ws.chat_key(chat)).tabs.iter().find(|tab| tab.id == page);
        found.map_or_else(|| "New page".to_owned(), crate::workspace::panel::browser::tab_name)
    };
    set.tabs
        .iter()
        .filter_map(|open| match &open.tab {
            Tab::Browser { chat, page } => Some((open.id(), name(*chat, page))),
            Tab::Terminal { terminal, .. } => {
                let title = s.terminals.sessions.get(terminal.as_str())?.info.title.to_string();
                Some((open.id(), title))
            }
            _ => None,
        })
        .collect()
}

/// What every tab of one strip build shares.
#[derive(Clone, Copy)]
pub struct Strip<'a> {
    pub ws: &'a Workspace,
    pub set: &'a TabSet,
    pub pages: &'a PageNames,
    pub draft: bool,
}

/// A tab's name and icon (`pageLabel`, `pageIcon`).
pub fn describe(s: &State, ws: &Workspace, pages: &PageNames, tab: &Tab) -> (String, &'static rune::Icon) {
    let title = |fallback: &str| {
        let id = tab.id();
        pages.iter().find(|(key, _)| *key == id).map_or_else(|| fallback.into(), |(_, title)| title.clone())
    };
    match tab {
        Tab::New { .. } => (NEW_TAB_LABEL.into(), &icons::PLUS_SIGN),
        Tab::Chat { chat } => (chat_title(s, &ws.chat_key(*chat)), &icons::BUBBLE_CHAT),
        Tab::Browser { .. } => (title("New page"), &icons::GLOBE_02),
        Tab::Designs { page, .. } => match page.as_str() {
            "canvas" => ("Paradise".into(), &icons::PAINT_BOARD),
            page if page.starts_with("library:") => ("Design library".into(), &icons::LIBRARY),
            _ => ("Artifact".into(), &icons::FILE_01),
        },
        Tab::Terminal { .. } => (title("Terminal"), &icons::COMPUTER_TERMINAL_01),
        Tab::Diff => ("Changes".into(), &icons::FILE_DIFF),
        Tab::Pr { number } => (format!("Pull request #{number}"), &icons::GIT_PULL_REQUEST),
    }
}

/// The strip, as a zone: typing in the composer or a streaming reply leaves it as it was.
pub fn view(s: &State, look: Look, corner: usize, layer: &mut Layer) -> El {
    let draft = drafting(s);
    let pages = page_names(s);
    let inputs = (look.stamp(), s.window().map(f32::to_bits), strip_left(s).to_bits(), corner, draft, &pages);
    crate::ui::zone::zone_over("tabs/strip", inputs, &s.overlays, layer, |over| strip(s, look, corner, draft, &pages, over))
}

fn strip(s: &State, look: Look, corner: usize, draft: bool, pages: &PageNames, layer: &mut Layer) -> El {
    let left = strip_left(s);
    let width = (strip_right(s, corner) - left).max(0.0);
    let base = row().key("tabs/strip").absolute(left, CHROME_TOP).w(width).h(CONTROL_MD).gap(4.0).items_center();
    let Some(ws) = s.tabs.current.as_ref() else { return base };
    let set = s.tabs.shown().cloned().unwrap_or_default();
    let mut list = row().key("tabs/content").gap(TAB_GAP).items_center();
    for open in &set.tabs {
        list = list.child(tab(s, look, &Strip { ws, set: &set, pages, draft }, open, layer));
    }
    if draft {
        list = list.child(draft_tab(look));
    }
    let list = list.on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| measured(s, "~content", rect, tx));
    let offset = s.tabs.offset.clone();
    let wheel_offset = offset.clone();
    let scroller = row()
        .key("tabs/list")
        .role("tablist")
        .label(WORKSPACE_TABS_LABEL)
        .h(CONTROL_MD)
        .items_center()
        .shrink()
        .min_w(0.0)
        .scroll_x()
        .scroll_fade(rune::ScrollFade::strength(28.0).full_at(0.01).linear())
        .scroll_drag_auto_scroll(rune::DragAutoScroll::new(32.0, 600.0).on_pointer_drag(true))
        .on_scroll_offset(move |position| offset.set(position.offset[0]))
        .on_wheel(move |_: &mut State, wheel, tx| {
            if wheel.dy.abs() <= wheel.dx.abs() {
                return false;
            }
            tx.scroll_to_instant("tabs/list", wheel_offset.get() - wheel.dy, 0.0);
            tx.live_only();
            true
        })
        .child(list)
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| measured(s, "~list", rect, tx));
    let new = IconButton::new("tabs/new", &icons::PLUS_SIGN, NEW_TAB_LABEL)
        .size(IconSide::S24)
        .on_press(|s: &mut State, _: &mut Tx| s.tabs_new_tab())
        .build(look);
    base.child(scroller)
        .child(new)
        .children(s.tabs.overflow.then(|| card::all_tabs(s, look, &Strip { ws, set: &set, pages, draft }, layer)))
}

fn measured(s: &mut State, part: &str, rect: [f32; 4], tx: &mut Tx) {
    let overflow = {
        let mut rects = s.tabs.rects.borrow_mut();
        rects.insert(part.to_owned(), rect);
        let width = |key: &str| rects.get(key).map_or(0.0, |rect| rect[2]);
        width("~content") > width("~list") + 0.5
    };
    s.tabs_measured(overflow, tx);
}

/// The 14-point box before the title: the Chat's mark while it works or asks, else the tab's icon.
fn lead(look: Look, mark: Option<ChatMark>, icon: &'static rune::Icon, ink: Color) -> El {
    let t = look.t;
    let glyph = match mark.map(|mark| (mark, chat_mark_presentation(mark).icon)) {
        Some((_, MarkIcon::Spinner)) => crate::ui::spinner(t, 12.0),
        Some((ChatMark::Question, MarkIcon::Bubble)) => icons::glyph(&icons::BUBBLE_CHAT_QUESTION, IconSize::S14, t.orange_ink),
        Some((_, MarkIcon::ShieldAlert)) => icons::glyph(&icons::SHIELD_ALERT, IconSize::S14, t.orange_ink),
        Some((_, MarkIcon::Link)) => icons::glyph(&icons::LINK_04, IconSize::S14, t.ink3),
        Some((ChatMark::Failed, _)) => crate::ui::dot(t.red, 6.0),
        _ => icons::glyph(icon, IconSize::S14, ink).group_color(t.ink2),
    };
    el().size(14.0, 14.0).center().child(glyph)
}

fn tab(s: &State, look: Look, strip: &Strip, open: &OpenTab, layer: &mut Layer) -> El {
    let Strip { ws, set, pages, draft } = *strip;
    let t = look.t;
    let id = open.id();
    let active = !draft && set.active.as_deref() == Some(id.as_str());
    let dragging = s.tabs.drag.as_ref().is_some_and(|drag| drag.moved && drag.tab == id);
    let (label, icon) = describe(s, ws, pages, &open.tab);
    let chat_row = open
        .tab
        .chat()
        .filter(|_| matches!(open.tab, Tab::Chat { .. }))
        .and_then(|chat| crate::workspace::sidebar::list::chat_row(&s.sidebar.data, &ws.chat_key(chat), s.sidebar.now));
    let subchat = matches!(open.tab, Tab::Chat { chat } if ws.parent_of(chat).is_some_and(|parent| ws.has(parent)));
    let link_chat = match open.tab {
        Tab::Chat { chat } if chat_row.is_none() => {
            let key = ws.chat_key(chat);
            link_chat(s, &key).map(|chat| (crate::workspace::sidebar::list::mark_of(chat, &key, &s.sidebar.data.runs), chat.unread))
        }
        _ => None,
    };
    let mark = chat_row
        .as_ref()
        .map(|row| row.mark)
        .or(link_chat.map(|(mark, _)| mark))
        .filter(|mark| !matches!(mark, ChatMark::Idle | ChatMark::Unread));
    let mark = mark.or_else(|| chat_row.as_ref().filter(|row| row.failed && !row.unread).map(|_| ChatMark::Failed));
    let unread = open.unread || chat_row.as_ref().is_some_and(|row| row.unread) || link_chat.is_some_and(|(_, unread)| unread);
    let ink = if active || dragging { t.ink } else { t.ink3 };
    let mut e = row()
        .key(format!("tabs/tab/{id}"))
        .h(TAB_HEIGHT)
        .max_w(TAB_MAX_WIDTH)
        .pl(10.0)
        .pr(4.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .hover_group_pointer()
        .role("tab")
        .label(label.clone())
        .checked(active)
        .children(subchat.then(|| icons::glyph(&icons::CORNER_DOWN_RIGHT, IconSize::S12, t.ink4)))
        .child(lead(look, mark, icon, ink))
        .child(
            text(label.clone())
                .font(look.ui(weight(TEXT_12, MEDIUM)))
                .color(ink)
                .group_color(if active { t.ink } else { t.ink2 })
                .truncate()
                .shrink(),
        )
        .children((unread && !active).then(|| crate::ui::dot(t.accent, 6.0).key(format!("tabs/unread/{id}")).role("img").label("Unread")))
        .children(open.beside.then(|| icons::glyph(&icons::LAYOUT_TWO_COLUMN, IconSize::S12, t.ink3)))
        .child(close_button(look, &id, &label, active));
    e = if active || dragging { e.fill(t.hover2) } else { e.hover_fill(t.hover) };
    if dragging {
        e = crate::theme::elevation::with_shadows(e, crate::theme::elevation::shadow_raised(t));
    }
    if chat_row.is_none()
        && let Some(digit) = set.shortcut_digit(&id)
    {
        e = e.help(label.clone());
        if let Some(keys) = crate::logic::keybindings::keys::key_label_for(&format!("mod+{digit}"), cfg!(target_os = "macos")) {
            e = e.help_keys([keys]);
        }
    }
    let (press, close, drag, laid) = (id.clone(), id.clone(), id.clone(), id.clone());
    let e = e
        .on_drag(move |s: &mut State, d: &mut rune::Drag, _: &mut Tx| {
            if d.phase == rune::Phase::Down {
                card::close_card(s);
                s.tabs_select(&press);
            }
            s.tabs_drag(&drag, d);
        })
        .on_middle_press(move |s: &mut State, _: &mut Tx| s.tabs_request_close(&close))
        .on_layout_tx(move |s: &mut State, rect: [f32; 4], tx| {
            s.tabs_laid_out(&laid, rect);
            tx.live_only();
        });
    let e = card::with_menu(s, look, ws, open, e, layer);
    match chat_row {
        Some(row) => card::with_hover_card(s, look, &id, set.shortcut_digit(&id), &row, e, layer),
        None => e,
    }
}

fn close_button(look: Look, id: &str, label: &str, active: bool) -> El {
    let t = look.t;
    let id = id.to_owned();
    row()
        .key(format!("tabs/close/{id}"))
        .size(CLOSE_SIDE, CLOSE_SIDE)
        .center()
        .radius(RADIUS_INLINE)
        .hover_fill(t.hover2)
        .group_opacity(if active { 1.0 } else { 0.0 }, 1.0)
        .hover_alone()
        .no_window_drag()
        .role("button")
        .label(format!("Close {label}"))
        .on_press(move |s: &mut State| s.tabs_request_close(&id))
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink3))
}

/// The New Chat tray's tab, in front while it is open; its close goes back to the Chat.
fn draft_tab(look: Look) -> El {
    let t = look.t;
    row()
        .key(format!("tabs/tab/{DRAFT}"))
        .h(TAB_HEIGHT)
        .max_w(TAB_MAX_WIDTH)
        .pl(10.0)
        .pr(4.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .fill(t.hover2)
        .no_window_drag()
        .hover_group_pointer()
        .role("tab")
        .label("New Chat")
        .checked(true)
        .child(el().size(14.0, 14.0).center().child(icons::glyph(&icons::BUBBLE_CHAT, IconSize::S14, t.ink)))
        .child(text("New Chat").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).truncate().shrink())
        .child(
            row()
                .key("tabs/close/draft")
                .size(CLOSE_SIDE, CLOSE_SIDE)
                .center()
                .radius(RADIUS_INLINE)
                .hover_fill(t.hover2)
                .hover_alone()
                .no_window_drag()
                .role("button")
                .label("Close New Chat")
                .on_press(|s: &mut State| s.tabs_close_draft())
                .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink3)),
        )
}

/// Whether the New tab page shows: a New tab is in front.
pub fn new_tab_front(s: &State) -> Option<String> {
    front(s).filter(|open| matches!(open.tab, Tab::New { .. })).map(|open| open.id())
}
