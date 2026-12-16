//! The drawer as `TerminalPanel.tsx` draws it: a card with a resize handle on its top edge, a 36-high header (the
//! Terminals tablist with a tab per Terminal and New Terminal, the shell picker, Hide Terminals) and the shown
//! Terminal's screen with its Copy and Paste menu.

use std::sync::Arc;

use rune::{Cursor, El, GridRow, KeyEvent, Phase, Tx, col, el, grid, row, text};
use rune_kit::{Menu, MenuItem, Placement};

use super::paint::{self, Caret, Palette};
use super::{BODY, MIN_HEIGHT, Terminals, choose_shell, close, input, open_new, show};
use crate::app::State;
use crate::data::terminal::TerminalProfiles;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::ui::overlay::menu::icon_box;
use crate::ui::overlay::{Layer, Spot, overlay_kit};
use crate::workspace::shortcut;

/// The header's height (`h-9`).
pub const HEADER: f32 = 36.0;
/// The screen's padding (`px-2 pt-1.5 pb-1`): left and right, top, bottom.
pub const PAD: [f32; 3] = [8.0, 6.0, 4.0];
pub const MENU: &str = "terminal/menu";
pub const SHELL: &str = "terminal/shell";
/// The context menu's width (`MENU_WIDTH` in `TerminalMenu.tsx`).
const MENU_WIDTH: f32 = 200.0;
/// The shell picker's popover width.
const SHELL_WIDTH: f32 = 320.0;
const MAC: bool = cfg!(target_os = "macos");

/// The drawer: the open Chat's Terminals, as tall as the user left it.
pub fn drawer(s: &State, look: Look, layer: &mut Layer) -> El {
    el().key("terminal").role("region").label("Terminals").w_full().h(shown_height(s)).child(section(s, look, layer)).child(handle(s))
}

pub fn full_stage(s: &State, look: Look, layer: &mut Layer) -> El {
    col().key("terminal/stage").role("region").label("Terminal").w_full().h_full().child(section(s, look, layer))
}

fn section(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let section = col()
        .key("terminal/section")
        .w_full()
        .h_full()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .padding(1.0)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(header(s, look, layer))
        .child(body(s, look, layer));
    if let Some(link) = &s.terminals.confirm_link {
        confirm(look, link, layer);
    }
    section
}

/// The drawer's height: the saved one, up to three quarters of the Chat pane (`min(height, 75%)`), so the composer
/// and the pills keep their room above it.
pub fn shown_height(s: &State) -> f32 {
    let pane = (s.window()[1] - crate::workspace::CHROME_HEIGHT - crate::workspace::GUTTER).max(0.0);
    s.terminals.height.min((pane * 0.75).max(super::MIN_HEIGHT))
}

fn handle(s: &State) -> El {
    let start = shown_height(s);
    el().key("terminal/resize")
        .role("separator")
        .label("Resize Terminals")
        .pin(Some(12.0), Some(-6.0), Some(12.0), None)
        .h(8.0)
        .cursor(Cursor::ResizeRow)
        .no_window_drag()
        .on_drag(move |s: &mut State, d: &mut rune::Drag, _: &mut Tx| {
            let from = *s.terminals.drag.get_or_insert(start);
            let room = (s.composer_anchors.chat[3] + s.terminals.height) * 0.75;
            s.terminals.height = (from - d.dy).min(room.max(MIN_HEIGHT)).max(MIN_HEIGHT).round();
            if d.phase == Phase::Up {
                s.terminals.drag = None;
                s.terminals.save_height();
            }
        })
}

fn header(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let chat = s.terminals.chat(s.open.as_deref());
    let ids = chat.map(|entry| entry.ids.clone()).unwrap_or_default();
    let active = chat.and_then(|entry| entry.active.clone());
    let tabs = ids.iter().filter_map(|id| s.terminals.sessions.get(id).map(|session| (id, session))).map(|(id, session)| {
        let selected = active.as_ref() == Some(id);
        tab(look, &s.terminals, id, &session.info.title, selected)
    });
    let plus = IconButton::new("terminal/new", &icons::ADD_01, "New Terminal")
        .shortcut(shortcut(s, Command::NewTerminal))
        .on_press(|s: &mut State, _: &mut Tx| open_new(s, None, None))
        .build(look);
    let list = row()
        .key("terminal/tabs")
        .role("tablist")
        .label("Terminals")
        .focus_group()
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .center_y()
        .children(tabs)
        .child(plus);
    let hide = IconButton::new("terminal/hide", &icons::ARROW_DOWN_01, "Hide Terminals")
        .shortcut(shortcut(s, Command::ToggleTerminal))
        .on_press(|s: &mut State, _: &mut Tx| {
            if let Some(front) = crate::workspace::tabs::sync::front(s)
                && matches!(front.tab, crate::workspace::tabs::set::Tab::Terminal { .. })
            {
                s.tabs_close(&front.id());
            } else {
                *s.terminal_open = false;
            }
        })
        .build(look);
    row()
        .key("terminal/header")
        .h(HEADER)
        .w_full()
        .px(6.0)
        .gap(4.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(list)
        .children(s.terminals.profiles.as_ref().map(|profiles| shell_select(s, look, profiles, layer)))
        .child(hide)
}

fn tab(look: Look, terminals: &Terminals, id: &Arc<str>, title: &str, selected: bool) -> El {
    let t = look.t;
    let asking = terminals.armed.as_ref() == Some(id);
    let ink = if selected { t.ink } else { t.ink2 };
    let mono = rune::TextStyle { size: TEXT_12.size, line_height: TEXT_12.line_height, weight: MEDIUM, ..look.ap.code() };
    let show_id = id.clone();
    let button = row()
        .key(format!("terminal/tab/{id}"))
        .role("tab")
        .label(title.to_owned())
        .checked(selected)
        .focusable(true)
        .focus_selected(selected)
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(6.0)
        .pl(8.0)
        .pr(4.0)
        .center_y()
        .no_window_drag()
        .on_press(move |s: &mut State| show(s, &show_id))
        .child(icons::glyph(&icons::COMPUTER_TERMINAL_01, IconSize::S12, ink).group_color(t.ink))
        .child(text(title.to_owned()).font(mono).color(ink).group_color(t.ink).truncate().shrink());
    let close_id = id.clone();
    let end = if asking {
        Button::new(format!("terminal/tab/{id}/end"), format!("End {title}"))
            .variant(Variant::Danger)
            .size(Size::Xs)
            .on_press(move |s: &mut State, tx: &mut Tx| close(s, &close_id, tx))
            .build(look)
            .mr(2.0)
    } else {
        el().mr(4.0).group_opacity(if selected { 1.0 } else { 0.0 }, 1.0).child(
            IconButton::new(format!("terminal/tab/{id}/close"), &icons::CANCEL_01, format!("Close {title}"))
                .size(IconSide::S20)
                .on_press(move |s: &mut State, tx: &mut Tx| close(s, &close_id, tx))
                .build(look),
        )
    };
    let e = row()
        .key(format!("terminal/tab/{id}/frame"))
        .h(CONTROL_SM)
        .min_w(0.0)
        .max_w(200.0)
        .shrink()
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover_group_pointer()
        .child(button)
        .child(end);
    if selected { e.fill(t.hover2) } else { e.hover(t.hover) }
}

fn shell_select(s: &State, look: Look, profiles: &TerminalProfiles, layer: &mut Layer) -> El {
    let t = look.t;
    let spot = Spot::of(&s.surfaces, SHELL, "Shell for new Terminals");
    let selected = profiles.selected_shell.as_deref();
    let value = selected
        .and_then(|file| profiles.shells.iter().find(|shell| &*shell.file == file).map(|shell| shell.label.to_string()))
        .unwrap_or_else(|| "Automatic".to_owned());
    let disabled = s.terminals.saving_shell;
    let trigger = row()
        .key(format!("{SHELL}-value"))
        .role("button")
        .label(format!("{}: {value}", spot.label))
        .focusable(!disabled)
        .disabled(disabled)
        .h(CONTROL_SM)
        .pl(12.0)
        .pr(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.surface)
        .hover(t.hover)
        .no_window_drag()
        .child(text(value).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    let trigger = with_shadows(trigger, shadow_btn(t)).on_press_tx(|s: &mut State, _: &mut Tx| {
        if !s.terminals.saving_shell {
            s.surfaces.toggle(SHELL);
        }
    });
    let mut menu = Menu::new(SHELL)
        .label(spot.label)
        .open(spot.open)
        .min_width(SHELL_WIDTH)
        .placement(Placement::BottomEnd)
        .on_close(|s: &mut State| s.surfaces.close())
        .trigger(trigger)
        .item(choice(
            format!("{SHELL}/automatic"),
            "Automatic",
            format!("New Terminals use {}", profiles.default_shell),
            selected.is_none(),
            None,
        ));
    for shell in &profiles.shells {
        let on = selected == Some(&*shell.file);
        menu =
            menu.item(choice(format!("{SHELL}/{}", shell.label), &shell.label, shell.file.to_string(), on, Some(shell.file.to_string())));
    }
    menu.build(&overlay_kit(look), layer)
}

fn choice(key: String, label: &str, description: String, checked: bool, shell: Option<String>) -> MenuItem {
    MenuItem::new(label).key(key).description(description).checked(checked).on_select_tx(move |s: &mut State, _: &mut Tx| {
        s.surfaces.close();
        choose_shell(s, shell.clone());
    })
}

fn body(s: &State, look: Look, layer: &mut Layer) -> El {
    let session = s.terminals.active(s.open.as_deref());
    let metrics = paint::metrics(look);
    s.terminals.metrics.set(Some(metrics));
    let screen = match session {
        Some(session) => {
            let caret = Caret { focused: s.terminals.focused, on: s.terminals.blink_on };
            let palette = Palette::of(look.t);
            let (rows, cursor) =
                paint::rows(&session.emulator, &palette, &metrics, caret, s.terminals.hovered_link.as_deref(), &session.rows);
            let cols = session.emulator.size().cols;
            let mut screen = grid(cols, metrics.cell[0], metrics.cell[1], rows);
            if let Some((col, row)) = cursor {
                screen = screen.grid_caret(col, row);
            }
            screen
        }
        None => grid(80, metrics.cell[0], metrics.cell[1], Vec::<std::rc::Rc<GridRow>>::new()),
    };
    let cursor = if s.terminals.hovered_link.is_some() { Cursor::Pointer } else { Cursor::Text };
    let screen = screen
        .key("terminal/screen")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .cursor(cursor)
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| fit(s, [rect[2], rect[3]], tx.clock()))
        .on_drag(input::drag)
        .on_wheel(input::wheel)
        .on_pointer_move_local(input::hover);
    let can_copy = session.is_some_and(|session| session.emulator.has_selection());
    let target = col()
        .key(BODY)
        .role("tabpanel")
        .label("Terminal")
        .focusable(true)
        .no_focus_ring()
        .w_full()
        .pl(PAD[0])
        .pr(PAD[0])
        .pt(PAD[1])
        .pb(PAD[2])
        .no_window_drag()
        .on_key(|s: &mut State, key: &KeyEvent, tx: &mut Tx| input::key(s, key, tx))
        .on_focus_change(|s: &mut State, focused: bool, _: &mut Tx| {
            s.terminals.focused = focused;
            s.terminals.touch();
        })
        .child(screen);
    context_menu(s, look, target, can_copy, layer)
}

fn fit(s: &mut State, size: [f32; 2], clock: f64) {
    s.terminals.body = size;
    let grid = s.terminals.grid_size();
    let chat = (*s.open).clone();
    if let Some(session) = s.terminals.active_mut(chat.as_deref()) {
        session.fit(grid, clock);
    }
}

fn context_menu(s: &State, look: Look, target: El, can_copy: bool, layer: &mut Layer) -> El {
    let spot = Spot::of(&s.surfaces, MENU, "Terminal");
    let point = s.surfaces.point(MENU);
    let target = target.on_secondary_press(|s: &mut State, p: rune::PointerPress, _: &mut Tx| s.surfaces.open_at(MENU, p.x, p.y));
    let (copy_key, paste_key) = if MAC { ("⌘C", "⌘V") } else { ("Ctrl+Shift+C", "Ctrl+Shift+V") };
    let mut menu = Menu::new(MENU)
        .label(spot.label)
        .open(spot.open && point.is_some())
        .min_width(MENU_WIDTH)
        .on_close_tx(|s: &mut State, tx: &mut Tx| {
            s.surfaces.close();
            tx.focus(BODY, false);
        })
        .trigger(target)
        .item(
            MenuItem::new("Copy")
                .key(format!("{MENU}/copy"))
                .lead(icon_box(look, &icons::COPY_01))
                .shortcut(copy_key)
                .disabled(!can_copy)
                .on_select_tx(|s: &mut State, tx: &mut Tx| {
                    s.surfaces.close();
                    input::copy(s, tx);
                    tx.focus(BODY, false);
                }),
        )
        .item(
            MenuItem::new("Paste")
                .key(format!("{MENU}/paste"))
                .lead(icon_box(look, &icons::CLIPBOARD_PASTE))
                .shortcut(paste_key)
                .on_select_tx(|s: &mut State, tx: &mut Tx| {
                    s.surfaces.close();
                    input::paste(s, tx);
                    tx.focus(BODY, false);
                }),
        );
    if let Some((x, y)) = point {
        menu = menu.at(x, y);
    }
    menu.build(&overlay_kit(look), layer).grow(1.0).min_h(0.0).w_full()
}

fn confirm(look: Look, link: &str, layer: &mut Layer) {
    let cancel = Button::new("terminal/link/cancel", "Cancel")
        .variant(Variant::Secondary)
        .on_press(|s: &mut State, _: &mut Tx| s.terminals.confirm_link = None)
        .build(look);
    let ok = Button::new("terminal/link/open", "OK").variant(Variant::Primary).on_press(input::open_link).build(look);
    let spec = DialogSpec {
        key: "terminal/link",
        title: "Do you want to navigate to this link?",
        description: Some("WARNING: This link could potentially be dangerous"),
        width: 420.0,
        bar: false,
    };
    let address = text(link).font(look.ap.code()).color(look.t.ink).w_full().wrap();
    dialog(look, spec, address, vec![cancel, ok], |s: &mut State, _: &mut Tx| s.terminals.confirm_link = None, layer);
}
