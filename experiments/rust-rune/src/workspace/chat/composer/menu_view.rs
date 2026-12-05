//! The `@` and `/` menu's panel (`composer/PromptMenu.tsx`, `PromptMenuFrame` and `.prompt-menu-frame` in
//! `styles.css`): a tray that rises from behind the composer, 20 in from its sides, its top corners at the window
//! radius and its foot tucked 14 under the card, which turns solid while it shows. In an open Chat it docks over the
//! card; in the new-Chat tray it sits in the flow above the tray and pushes it down. One line per row (name, muted
//! description, source) and one highlight that slides to the selected row (`data-prompt-menu-highlight`).

use rune::{Anim, Color, El, Icon, Transition, Tx, col, el, row, text};

use super::menu::{MenuRow, PARADISE_MENTION, Pick};
use super::prompt::MenuKind;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::files::file_kinds::file_kind;
use crate::theme::Look;
use crate::theme::colors::color;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::motion::{BASE, EASE_ENTER, SLOW, curve};

/// The list's key, which the selection scrolls inside.
pub const LIST: &str = "composer/menu/list";
/// The highlight behind the selected row.
pub const HIGHLIGHT: &str = "composer/menu/highlight";
/// `inset-inline: 20px` and `margin-inline: 20px` on the tray slot.
const TRAY_INSET: f32 = 20.0;
/// The panel's `px-1.5 pt-1.5` and its `pb-5`, of which the card covers the window radius.
const PANEL_PAD: f32 = 6.0;
const PANEL_FOOT: f32 = 20.0;
/// The docked list's `max-height: min(18rem, 35vh)` and the new-Chat one's `min(12rem, 28vh)`.
const DOCKED_MAX: (f32, f32) = (288.0, 0.35);
const CENTERED_MAX: (f32, f32) = (192.0, 0.28);
/// `--scroll-fade-size: 48px` on the tray's list.
const SCROLL_FADE: f32 = 48.0;
/// `prompt-tray-rise`: the panel rises 48 into place.
const RISE: f32 = 48.0;
/// A row's `gap-2.5` and the share of it a name may take before it truncates (`max-w-[60%]`).
const ROW_GAP: f32 = 10.0;
const ROW_PAD: f32 = 8.0;
const NAME_SHARE: f32 = 0.6;
/// The `@` row icon's `size-4` box.
const MENTION_ICON: f32 = 16.0;

/// Where the tray sits (`PromptMenuFrame`'s `placement`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tray {
    /// Over the open Chat's card, tucked under its top edge.
    Docked,
    /// In the flow above the new-Chat tray.
    Centered,
}

/// `MentionRowIcon`: the file's kind in its colour, or a Chat, a computer or a part of Milagre in `ink-3`.
fn mention_icon(look: Look, pick: &Pick) -> El {
    let t = look.t;
    let (icon, ink): (&'static Icon, Color) = match pick {
        Pick::File(path) => {
            let kind = file_kind(path);
            let icon = match kind.icon {
                Some("react") => &icons::REACT,
                Some("image") => &icons::IMAGE_01,
                Some("folder") => &icons::FOLDER_01,
                _ => &icons::FILE_01,
            };
            (icon, color(kind.color))
        }
        Pick::Chat(_) => (&icons::BUBBLE_CHAT, t.ink3),
        Pick::Computer(_) => (&icons::COMPUTER, t.ink3),
        Pick::Milagre(word) if *word == PARADISE_MENTION => (&icons::PAINT_BOARD, t.ink3),
        Pick::Milagre(_) => (&icons::GLOBE_02, t.ink3),
        Pick::Command(_) => (&icons::FILE_01, t.ink3),
    };
    el().size(MENTION_ICON, MENTION_ICON).center().child(icons::glyph(icon, IconSize::S14, ink))
}

fn row_view(look: Look, i: usize, menu_row: &MenuRow, current: bool, mentions: bool, name_max: f32) -> El {
    let t = look.t;
    let title = match &menu_row.pick {
        Pick::File(path) => path.clone(),
        _ => menu_row.desc.clone(),
    };
    row()
        .key(format!("composer/menu/row/{i}"))
        .role("option")
        .label(format!("{} {}", menu_row.name, menu_row.desc))
        .help(title)
        .checked(current)
        .w_full()
        .h(CONTROL_MD)
        .px(ROW_PAD)
        .gap(ROW_GAP)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .on_press(move |s: &mut State| s.composer_pick(i))
        .on_hover_change(move |s: &mut State, on: bool, tx: &mut Tx| {
            let before = s.composer.menu.clone();
            if on {
                s.composer_select(i);
            }
            if s.composer.menu == before {
                tx.live_only();
            }
        })
        .children(mentions.then(|| mention_icon(look, &menu_row.pick)))
        .child(text(menu_row.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().max_w(name_max))
        .child(
            text(menu_row.desc.clone())
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(if current { t.ink2 } else { t.ink3 })
                .truncate()
                .grow(1.0)
                .shrink(),
        )
        .children(menu_row.source.clone().map(|source| text(source).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap()))
}

/// The selected row's highlight: `top` and `height` move on `180ms var(--ease-enter)`, as main's span does.
fn highlight(look: Look, selected: usize) -> El {
    el().key(HIGHLIGHT)
        .pin(Some(0.0), Some(selected as f32 * CONTROL_MD), Some(0.0), None)
        .h(CONTROL_MD)
        .radius(RADIUS_CONTROL)
        .fill(look.t.hover2)
        .frame_motion(curve(BASE, EASE_ENTER, look.ap.motion))
}

/// What the list says with no rows: skills still loading for `/`, else that nothing matches.
fn empty_copy(c: &super::Composer, token: &super::PromptToken) -> String {
    if token.kind == MenuKind::Slash && c.skills_loading {
        "Loading skills…".to_owned()
    } else {
        format!("No matches for \"{}\"", token.query)
    }
}

/// The panel for the token the caret is in, `None` while no menu is open. Names truncate once layout has measured
/// the card.
fn panel(s: &State, look: Look, tray: Tray) -> Option<El> {
    let c = &s.composer;
    let (token, rows) = c.open_menu()?;
    let t = look.t;
    let card = s.composer_anchors.card[2];
    let width = match tray {
        Tray::Docked => card,
        Tray::Centered => card + 2.0 * super::new_chat::TRAY_PAD,
    } - 2.0 * TRAY_INSET;
    let (cap, share) = if tray == Tray::Docked { DOCKED_MAX } else { CENTERED_MAX };
    let mentions = token.kind == MenuKind::At;
    let selected = c.menu.selected(Some(&c.menu_scope(&token)), &rows);
    let label = if mentions { "Project files and Chats" } else { "Commands and skills" };
    let name_max = if card > 0.0 { (width - 2.0 * PANEL_PAD - 2.0 * ROW_PAD) * NAME_SHARE } else { f32::INFINITY };
    let mut list = col()
        .key(LIST)
        .role("listbox")
        .label(label)
        .w_full()
        .max_h(cap.min(s.window()[1] * share))
        .scroll(rune::ScrollSpec::default())
        .scroll_edge_fade(SCROLL_FADE);
    if rows.is_empty() {
        let empty = text(empty_copy(c, &token)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3);
        list = list.child(row().key("composer/menu/empty").h(CONTROL_MD).px(ROW_PAD).items_center().child(empty));
    } else {
        let mut items = col().key("composer/menu/rows").w_full().child(highlight(look, selected));
        for (i, menu_row) in rows.iter().enumerate() {
            items = items.child(row_view(look, i, menu_row, i == selected, mentions, name_max));
        }
        list = list.child(items);
    }
    let panel = col()
        .key("composer/menu")
        .role("group")
        .label(label)
        .px(PANEL_PAD)
        .pt(PANEL_PAD)
        .pb(PANEL_FOOT)
        .corners([RADIUS_WINDOW, RADIUS_WINDOW, 0.0, 0.0])
        .fill(t.surface)
        .child(list)
        .transition(Transition::offset(0.0, RISE))
        .transition_motion(curve(SLOW, EASE_ENTER, look.ap.motion), Anim::INSTANT);
    Some(with_shadows(panel, shadow_raised(t)))
}

/// The tray in its place: docked, a zero-high slot over the card that the panel hangs from; centered, the panel in
/// the flow, its foot under the tray that follows it.
pub fn tray(s: &State, look: Look, tray: Tray) -> Option<El> {
    let panel = panel(s, look, tray)?;
    Some(match tray {
        Tray::Docked => {
            col().key("composer/menu/slot").w_full().h(0.0).child(panel.pin(Some(TRAY_INSET), None, Some(TRAY_INSET), Some(-RADIUS_WINDOW)))
        }
        Tray::Centered => panel.mx(TRAY_INSET).mb(-RADIUS_WINDOW),
    })
}
