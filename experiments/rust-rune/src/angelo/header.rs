//! Angelo's header (`OrchestratorHeader`): its name and how many Projects it routes to, then the View tabs (Chat,
//! Board while the board shows, Routines), Open Angelo's Chat and the side panel's toggle. While the side panel shows
//! beside the thread, the controls span its width, starting at its left edge, with the toggle at its right edge.

use rune::{El, Icon, Tx, el, row, text};

use super::View;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_XS, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};

/// The header's height (`--window-chrome-height`).
pub const HEIGHT: f32 = 44.0;

/// The View tabs, as `Segmented` draws them with icons: 24 high, a 14px glyph beside each label.
fn views(s: &State, look: Look) -> El {
    let t = look.t;
    let mut options: Vec<(View, &str, &'static Icon)> = vec![(View::Chat, "Chat", &icons::BUBBLE_CHAT)];
    if !s.angelo.snapshot.board_hidden {
        options.push((View::Board, "Board", &icons::KANBAN));
    }
    options.push((View::Routines, "Routines", &icons::TIME_SCHEDULE));
    let current = s.angelo.shown_view();
    let mut track = row()
        .key("angelo/views")
        .role("radiogroup")
        .label("View")
        .focus_group()
        .padding(2.0)
        .gap(2.0)
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .no_window_drag();
    for (view, label, icon) in options {
        let on = view == current;
        let ink = if on { t.ink } else { t.ink2 };
        let segment = row()
            .key(format!("angelo/view/{}", label.to_lowercase()))
            .role("radio")
            .label(label)
            .checked(on)
            .focusable(true)
            .focus_selected(on)
            .h(CONTROL_XS)
            .px(10.0)
            .gap(6.0)
            .center()
            .radius(RADIUS_CHIP)
            .on_press(move |s: &mut State| s.angelo_show_view(view))
            .child(icons::glyph(icon, IconSize::S14, ink))
            .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap());
        track = track.child(if on { with_shadows(segment.fill(t.surface), shadow_btn(t)) } else { segment.hover(t.hover) });
    }
    track
}

/// Whether the side panel's toggle shows: beside the thread, while no task's Chat takes the panel's place.
pub fn side_toggle_shown(s: &State) -> bool {
    s.angelo.shown_view() == View::Chat && s.angelo.pane.is_none()
}

/// The controls: the View tabs, Open Angelo's Chat and the side panel's toggle, in a group as wide as the panel
/// while it shows.
pub fn controls(s: &State, look: Look) -> El {
    let name = &s.angelo.snapshot.name;
    let assistant = IconButton::new("angelo/assistant", &icons::AI_CHAT_02, format!("Open {name}'s Chat"))
        .tooltip(format!("Open {name}'s Chat"))
        .size(IconSide::S32)
        .on_press(|s: &mut State, _: &mut Tx| s.angelo_open_assistant())
        .build(look);
    let side = side_toggle_shown(s);
    let wide = side && s.angelo.side.shown;
    let mut group = row().key("angelo/header/controls").gap(8.0).center_y().child(views(s, look));
    if wide {
        group = group.w(s.angelo.side.width).child(el().grow(1.0));
    }
    group = group.child(assistant);
    if side {
        let shown = s.angelo.side.shown;
        group = group.child(
            IconButton::new(
                "angelo/side-toggle",
                if shown { &icons::PANEL_RIGHT_CLOSE } else { &icons::PANEL_RIGHT_OPEN },
                if shown { "Hide the side panel" } else { "Show the side panel" },
            )
            .size(IconSide::S32)
            .toggle(if shown { Toggle::On } else { Toggle::Off })
            .on_press(|s: &mut State, _: &mut Tx| s.angelo.side.toggle())
            .build(look),
        );
    }
    group
}

pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let count = s.angelo.projects.len();
    row()
        .key("angelo/header")
        .w_full()
        .h(HEIGHT)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .child(text(s.angelo.snapshot.name.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).role("heading").level(1))
        .child(
            text(format!("{count} {}", if count == 1 { "Project" } else { "Projects" }))
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.ink3),
        )
        .child(el().grow(1.0))
        .child(controls(s, look))
}
