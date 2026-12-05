//! The Create Link popover and the "Link with…" / "Remove Link with…" pickers, as `LinkPopover` and `LinkPicker`
//! in `components/sidebar/SidebarLinks.tsx` draw them.

use rune::{Color, El, Key, KeyEvent, ScrollSpec, col, el, row, text};
use rune_kit::{Dismiss, FloatingPlacement, Kit, Placement, TextArea, TextInput};

use super::links::{Anchor, LinkChat, LinkOverlay, LinkScope, PickEntry, PickMode, active_entry, shown_entries};
use crate::app::State;
use crate::icons;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, elevation};

/// The popover's width (`POPOVER_WIDTH`) and padding (`p-3`).
pub const POPOVER_WIDTH: f32 = 320.0;
pub const POPOVER_PAD: f32 = 12.0;
/// The picker's width (`PICKER_WIDTH`), padding (`p-1.5`) and tallest height (`max-h-[360px]`).
pub const PICKER_WIDTH: f32 = 300.0;
pub const PICKER_PAD: f32 = 6.0;
pub const PICKER_MAX: f32 = 360.0;
/// The room between the popover's parts: `mt-1.5` under the title, `mt-2.5` before the choices and the checkbox,
/// `mt-2` before the note, `mt-1` under the ask label and `mt-3` before the buttons.
pub const SIDES_TOP: f32 = 6.0;
pub const SECTION_TOP: f32 = 10.0;
pub const NOTE_TOP: f32 = 8.0;
pub const LABEL_GAP: f32 = 4.0;
pub const ACTIONS_TOP: f32 = 12.0;
/// The sides line's gap and its Link glyph.
pub const SIDES_GAP: f32 = 6.0;
pub const SIDES_ICON: f32 = 13.0;
/// A choice or picker line (`px-2 py-1.5`, `gap-2`) and the slots of its tick and glyph.
pub const LINE_PAD_X: f32 = 8.0;
pub const LINE_PAD_Y: f32 = 6.0;
pub const LINE_GAP: f32 = 8.0;
pub const TICK_SLOT: f32 = 16.0;
pub const TICK: f32 = 14.0;
pub const ENTRY_SLOT: f32 = 20.0;
pub const ENTRY_ICON: f32 = 15.0;
/// A button (`px-3 py-1.5`) and the gap between the two.
pub const BUTTON_PAD_X: f32 = 12.0;
pub const BUTTON_PAD_Y: f32 = 6.0;
pub const BUTTON_GAP: f32 = 8.0;
/// The ask field's rows and tallest height (`rows={3}`, `max-h-40`).
pub const ASK_ROWS: usize = 3;
pub const ASK_MAX: f32 = 160.0;
/// The picker's title (`px-2 pb-1 pt-1`) and search (`mx-1 mb-1 h-8`).
pub const PICKER_TITLE_PAD: f32 = 4.0;
pub const SEARCH_INSET: f32 = 4.0;

const ANCHOR: &str = "sidebar/link-anchor";
const SCRIM: &str = "sidebar/link-scrim";

fn confirm_key(key: &KeyEvent) -> bool {
    key.key == Key::Enter && (key.mods.cmd || key.mods.ctrl)
}

fn regular(look: Look, style: rune::TextStyle) -> rune::TextStyle {
    look.ui(weight(style, REGULAR))
}

fn button(look: Look, key: &str, label: &str, primary: bool, on: impl Fn(&mut State) + 'static) -> El {
    let t = look.t;
    let base = row()
        .key(key)
        .role("button")
        .label(label)
        .focusable(true)
        .px(BUTTON_PAD_X)
        .py(BUTTON_PAD_Y)
        .items_center()
        .radius(RADIUS_CONTROL)
        .on_press(on);
    if primary {
        base.fill(t.ink).child(text(label.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.surface))
    } else {
        base.hover(t.hover2).child(text(label.to_owned()).font(regular(look, TEXT_13)).color(t.ink2))
    }
}

fn scope_choice(look: Look, value: LinkScope, label: &str, detail: String, on: bool) -> El {
    let t = look.t;
    let key = match value {
        LinkScope::Worktrees => "sidebar/link-scope-worktrees",
        LinkScope::Projects => "sidebar/link-scope-projects",
    };
    let line = row()
        .key(key)
        .role("radio")
        .label(label)
        .checked(on)
        .focusable(true)
        .w_full()
        .px(LINE_PAD_X)
        .py(LINE_PAD_Y)
        .gap(LINE_GAP)
        .items_start()
        .radius(RADIUS_CONTROL)
        .on_press(move |s: &mut State| {
            if let Some(LinkOverlay::Ask { scope, .. }) = &mut s.sidebar.links_open {
                *scope = value;
            }
        })
        .child(row().w(TICK_SLOT).h(TICK_SLOT).mt(2.0).center().child(rune::icon(&icons::TICK_02, TICK).color(if on {
            t.ink
        } else {
            Color::TRANSPARENT
        })))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .child(text(label.to_owned()).font(regular(look, TEXT_13)).color(t.ink))
                .child(text(detail).font(regular(look, TEXT_11)).color(t.ink3).wrap()),
        );
    if on { line.fill(t.hover2) } else { line.hover(t.hover) }
}

fn allow_box(look: Look, source: &LinkChat, on: bool) -> El {
    let t = look.t;
    let label = format!("Always allow Delegations from “{}”", source.label);
    let mark = if on {
        icons::glyph(&icons::CHECKMARK_SQUARE_02, icons::IconSize::S16, t.ink)
    } else {
        icons::glyph(&icons::SQUARE, icons::IconSize::S16, t.ink3)
    };
    row()
        .key("sidebar/link-allow")
        .role("checkbox")
        .label(label.clone())
        .checked(on)
        .focusable(true)
        .mt(SECTION_TOP)
        .gap(LINE_GAP)
        .items_start()
        .on_press(|s: &mut State| {
            if let Some(LinkOverlay::Ask { allow, .. }) = &mut s.sidebar.links_open {
                *allow = !*allow;
            }
        })
        .child(el().mt(1.0).child(mark))
        .child(
            col().grow(1.0).shrink().child(text(label).font(regular(look, TEXT_13)).color(t.ink).wrap()).child(
                text("Same as “Always allow for this Link in this chat” on the approval card.")
                    .font(regular(look, TEXT_11))
                    .color(t.ink3)
                    .wrap(),
            ),
        )
}

fn ask_field(look: Look, kit: &Kit, source: &LinkChat, target: &LinkChat, ask: &rune::TextEdit) -> El {
    let t = look.t;
    col()
        .mt(SECTION_TOP)
        .gap(LABEL_GAP)
        .w_full()
        .child(text(format!("Ask “{}” (optional)", source.label)).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
        .child(
            el().key("sidebar/link-ask").w_full().radius(RADIUS_CONTROL).border(1.0, t.line).fill(t.field).child(
                TextArea::new(ask)
                    .plain()
                    .rows(ASK_ROWS)
                    .max_height(ASK_MAX)
                    .width(None)
                    .placeholder(format!("What should it ask “{}” to do?", target.label))
                    .label(format!("Ask “{}” (optional)", source.label))
                    .on_edit(|s: &mut State| {
                        let sidebar = &mut *s.sidebar;
                        match &mut sidebar.links_open {
                            Some(LinkOverlay::Ask { ask, .. }) => ask.as_mut(),
                            _ => &mut sidebar.scratch,
                        }
                    })
                    .on_key(|s: &mut State, key: &KeyEvent, _| {
                        if confirm_key(key) {
                            s.sidebar_create_link();
                            return true;
                        }
                        false
                    })
                    .build(kit),
            ),
        )
}

fn place(card: El, at: Anchor, layer: &mut Vec<El>) -> El {
    layer.push(el().key(ANCHOR).absolute(at.left, at.top).w(1.0).h(1.0));
    FloatingPlacement::new(Placement::BottomStart).gap(0.0).flip(false).flip_align(false).apply(card, ANCHOR)
}

fn ask_view(look: Look, kit: &Kit, overlay: &LinkOverlay, layer: &mut Vec<El>) -> Option<El> {
    let LinkOverlay::Ask { source, target, projects, scope, allow, ask, at } = overlay else { return None };
    let t = look.t;
    let whole = *scope == LinkScope::Projects;
    let (left, right) = if whole {
        (source.project.clone(), target.project.clone())
    } else {
        (source.side_name().to_owned(), target.side_name().to_owned())
    };
    let mut card = col()
        .key("sidebar/link-popover")
        .role("dialog")
        .label("Create Link")
        .w(POPOVER_WIDTH)
        .padding(POPOVER_PAD)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .on_key(|s: &mut State, key: &KeyEvent, _| {
            if confirm_key(key) {
                s.sidebar_create_link();
                return true;
            }
            false
        })
        .child(
            text(if whole { "Link these Projects?" } else { "Link these Worktrees?" })
                .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                .color(t.ink),
        )
        .child(
            row()
                .key("sidebar/link-sides")
                .mt(SIDES_TOP)
                .gap(SIDES_GAP)
                .items_center()
                .child(text(left).font(regular(look, TEXT_12)).color(t.ink2).truncate().shrink())
                .child(rune::icon(&icons::LINK_04, SIDES_ICON).color(t.ink3))
                .child(text(right).font(regular(look, TEXT_12)).color(t.ink2).truncate().shrink()),
        );
    if *projects {
        let on = |value| *scope == value;
        card = card.child(
            col()
                .key("sidebar/link-scope")
                .role("radiogroup")
                .label("What the Link joins")
                .mt(SECTION_TOP)
                .gap(1.0)
                .child(scope_choice(
                    look,
                    LinkScope::Worktrees,
                    "Only these Worktrees",
                    format!("{} and {}", source.side_name(), target.side_name()),
                    on(LinkScope::Worktrees),
                ))
                .child(scope_choice(
                    look,
                    LinkScope::Projects,
                    "The whole Projects",
                    format!("Every Worktree of {} and {}, new ones too", source.project, target.project),
                    on(LinkScope::Projects),
                )),
        );
    }
    let typed = !ask.text.trim().is_empty();
    card = card
        .child(
            text(format!(
                "Every Chat on either side can read the other side and make Delegations to it, so “{}” can ask “{}” for changes.",
                source.label, target.label
            ))
            .key("sidebar/link-note")
            .mt(NOTE_TOP)
            .w_full()
            .font(regular(look, TEXT_12))
            .color(t.ink3)
            .wrap(),
        )
        .child(allow_box(look, source, *allow))
        .child(ask_field(look, kit, source, target, ask))
        .child(
            row()
                .mt(ACTIONS_TOP)
                .gap(BUTTON_GAP)
                .child(el().grow(1.0))
                .child(button(look, "sidebar/link-cancel", "Cancel", false, |s: &mut State| s.sidebar_close_links()))
                .child(
                    button(
                        look,
                        "sidebar/link-confirm",
                        if typed { "Create Link and ask" } else { "Create Link" },
                        true,
                        |s: &mut State| s.sidebar_create_link(),
                    )
                    .autofocus(),
                ),
        );
    let card = elevation::with_shadows(card, elevation::shadow_overlay(t));
    Some(place(card, *at, layer))
}

fn entry_line(look: Look, mode: PickMode, at: usize, entry: &PickEntry, highlighted: bool) -> El {
    let t = look.t;
    let key = entry.key.clone();
    let disabled = entry.problem.is_some();
    let mut line = row()
        .key(format!("sidebar/link-pick/{at}"))
        .role("option")
        .label(entry.title.clone())
        .w_full()
        .px(LINE_PAD_X)
        .py(LINE_PAD_Y)
        .gap(LINE_GAP)
        .items_center()
        .radius(RADIUS_CONTROL)
        .opacity(if disabled { 0.5 } else { 1.0 })
        .child(
            row()
                .w(ENTRY_SLOT)
                .h(ENTRY_SLOT)
                .center()
                .child(rune::icon(if mode == PickMode::Link { &icons::LINK_04 } else { &icons::UNLINK_04 }, ENTRY_ICON).color(t.ink2)),
        )
        .child(
            col()
                .grow(1.0)
                .shrink()
                .child(text(entry.title.clone()).font(regular(look, TEXT_13)).color(t.ink).truncate())
                .children(entry.detail.clone().map(|detail| text(detail).font(regular(look, TEXT_11)).color(t.ink3).truncate())),
        )
        .children(entry.problem.map(|problem| text(problem.label()).font(regular(look, TEXT_11)).color(t.ink3)));
    if highlighted {
        line = line.fill(t.hover2);
    }
    if !disabled {
        line = line.focusable(true).hover(t.hover2).on_press(move |s: &mut State| s.sidebar_pick(&key));
    }
    line
}

fn pick_view(look: Look, kit: &Kit, overlay: &LinkOverlay, layer: &mut Vec<El>) -> Option<El> {
    let LinkOverlay::Pick { mode, source, entries, query, active, at } = overlay else { return None };
    let t = look.t;
    let title = match mode {
        PickMode::Link => format!("Link “{}” with…", source.label),
        PickMode::Remove => format!("Remove a Link of “{}”", source.label),
    };
    let shown = shown_entries(entries, &query.text);
    let lit = if *mode == PickMode::Link { active_entry(entries, &query.text, *active).map(|entry| entry.key.clone()) } else { None };
    let lines = entries.iter().enumerate().filter(|(_, entry)| shown.iter().any(|kept| kept.key == entry.key)).map(|(at, entry)| {
        let highlighted = lit.as_deref() == Some(entry.key.as_str());
        entry_line(look, *mode, at, entry, highlighted)
    });
    let empty = shown.is_empty().then(|| {
        let copy = if !entries.is_empty() {
            "No chats match."
        } else if *mode == PickMode::Link {
            "No other chats to link."
        } else {
            "No Links."
        };
        el().px(LINE_PAD_X).py(LINE_PAD_X).child(text(copy).font(regular(look, TEXT_12)).color(t.ink3))
    });
    let search = (*mode == PickMode::Link).then(|| {
        el().key("sidebar/link-search")
            .mx(SEARCH_INSET)
            .mb(SEARCH_INSET)
            .h(CONTROL_MD)
            .radius(RADIUS_CONTROL)
            .border(1.0, t.line)
            .fill(t.field)
            .child(
                TextInput::new(query)
                    .plain()
                    .height(CONTROL_MD - 2.0)
                    .width(None)
                    .placeholder("Search chats")
                    .label("Search chats")
                    .on_edit(|s: &mut State| {
                        let sidebar = &mut *s.sidebar;
                        match &mut sidebar.links_open {
                            Some(LinkOverlay::Pick { query, .. }) => query.as_mut(),
                            _ => &mut sidebar.scratch,
                        }
                    })
                    .on_change(|s: &mut State, _| s.sidebar_link_query_changed())
                    .on_key(|s: &mut State, key: &KeyEvent, _| match key.key {
                        Key::Down => {
                            s.sidebar_link_move(true);
                            true
                        }
                        Key::Up => {
                            s.sidebar_link_move(false);
                            true
                        }
                        _ => false,
                    })
                    .on_submit(|s: &mut State, _| s.sidebar_link_pick_active())
                    .build(kit),
            )
    });
    let card = col()
        .key("sidebar/link-picker")
        .role("dialog")
        .label(title.clone())
        .w(PICKER_WIDTH)
        .max_h(PICKER_MAX)
        .padding(PICKER_PAD)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(
            el().px(LINE_PAD_X)
                .pt(PICKER_TITLE_PAD)
                .pb(PICKER_TITLE_PAD)
                .child(text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).truncate()),
        )
        .children(search)
        .child(col().key("sidebar/link-pick").gap(1.0).shrink().scroll(ScrollSpec::default()).children(lines).children(empty));
    let card = elevation::with_shadows(card, elevation::shadow_overlay(t));
    Some(place(card, *at, layer))
}

/// The open Link popover or picker, with its outside-press scrim, for the window's overlay layer: Escape or a press
/// outside closes it.
pub fn overlay(s: &State, look: Look, kit: &Kit, layer: &mut Vec<El>) {
    let Some(open) = s.sidebar.links_open.as_ref() else { return };
    let mut inner = Vec::new();
    let Some(card) = ask_view(look, kit, open, &mut inner).or_else(|| pick_view(look, kit, open, &mut inner)) else { return };
    let card = Dismiss::modal(SCRIM, |s: &mut State| s.sidebar_close_links()).mount(card, layer);
    layer.extend(inner);
    layer.push(card);
}
