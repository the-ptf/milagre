//! The gallery's modal surfaces (dialog, sheet, toasts) and its dock page.

use rune::{El, Tx, col, row, text};

use super::{Gallery, Page, State, dock, gallery};
use crate::theme::Look;
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::choice::{Check, Checkbox};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog, sheet};
use crate::ui::overlay::toast::region;
use crate::workspace::dock::{self, PanelKind};

/// The dialog, the sheet and the toasts, when open.
pub fn modals(look: Look, g: &Gallery, layer: &mut Layer) {
    if g.dialog {
        let spec = DialogSpec {
            key: "archive-dialog",
            title: "Archive this Chat?",
            description: Some("It leaves the sidebar and its Worktree is removed. Uncommitted changes are kept in a stash."),
            width: 420.0,
            bar: false,
        };
        let body =
            Checkbox::new("archive/branch", "Also delete the branch", Check::Off).on_toggle(|_: &mut State, _: &mut Tx| {}).build(look);
        let buttons = vec![
            Button::new("archive/cancel", "Cancel")
                .variant(Variant::Secondary)
                .on_press(|s: &mut State, _: &mut Tx| gallery(s).dialog = false)
                .build(look),
            Button::new("archive/confirm", "Archive")
                .variant(Variant::Danger)
                .on_press(|s: &mut State, _: &mut Tx| gallery(s).dialog = false)
                .build(look),
        ];
        dialog(look, spec, body, buttons, |s: &mut State, _: &mut Tx| gallery(s).dialog = false, layer);
    }
    if g.sheet {
        let body = col()
            .gap(12.0)
            .child(
                text("Sheets hold a whole flow beside the window: a review, a long form, a viewer.")
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(look.t.ink2)
                    .w_full()
                    .wrap(),
            )
            .child(row().gap(8.0).child(
                Button::new("sheet/done", "Done").size(Size::Sm).on_press(|s: &mut State, _: &mut Tx| gallery(s).sheet = false).build(look),
            ));
        sheet(look, "review-sheet", "Review changes", 440.0, body, |s: &mut State, _: &mut Tx| gallery(s).sheet = false, layer);
    }
    layer.push(region(
        look,
        &g.toasts,
        |s: &mut State, id, _: &mut Tx| gallery(s).toasts.dismiss(id),
        |s: &mut State, id, _: &mut Tx| gallery(s).toasts.dismiss(id),
    ));
}

fn chat(look: Look) -> El {
    let t = look.t;
    col()
        .h_full()
        .fill(t.page)
        .padding(24.0)
        .gap(8.0)
        .child(text("Chat").font(look.ui(TEXT_13)).color(t.ink))
        .child(text("The Chat keeps 420 points; panels give up width first.").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3))
}

fn body(look: Look, kind: PanelKind) -> El {
    col().padding(12.0).child(text(format!("{} panel", kind.label())).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink3))
}

/// The dock page: the panel toggles in the top row over the Chat and its docked panels.
pub fn dock_page(look: Look, g: &Gallery, window_width: f32) -> El {
    let t = look.t;
    let back = IconButton::new("dock-back", &crate::icons::ARROW_LEFT_01, "Back to the controls")
        .on_press(|s: &mut State, _: &mut Tx| gallery(s).page = Page::Controls)
        .build(look);
    let top = row().key("gallery-top").h(46.0).w_full().pl(88.0).pr(12.0).center_y().justify_between().child(back).child(dock::toggles(
        look,
        &g.dock,
        window_width,
        dock,
    ));
    col().key("gallery").w_full().h_full().fill(t.canvas).child(top).child(row().w_full().grow(1.0).min_h(0.0).child(dock::view(
        look,
        &g.dock,
        window_width,
        chat(look),
        |kind| body(look, kind),
        dock,
    )))
}
