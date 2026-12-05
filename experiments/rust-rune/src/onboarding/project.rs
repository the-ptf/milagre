//! Step 2, Open a Project (`ProjectStep`): open a folder, clone a repository or start from scratch, or skip to a
//! Chat without a Project.

use std::path::PathBuf;

use rune::{El, Icon, TextEdit, Tx, col, row, text};

use super::{CODE_FOLDER, Form, FormKind, Step, THIS_COMPUTER, sky};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};

const FORM_FIELD: &str = "onboarding/form/value";

fn chosen(s: &mut State, folder: Option<PathBuf>, _: &mut Tx) {
    if let Some(folder) = folder {
        s.onboarding_open(folder);
    }
}

fn open_form(s: &mut State, kind: FormKind, tx: &mut Tx) {
    s.onboarding.form = Some(Form { kind, value: TextEdit::default() });
    s.onboarding.error = None;
    tx.focus(FORM_FIELD, false);
}

fn tile(look: Look, id: &str, icon: &'static Icon, title: &str, detail: String, on: bool) -> El {
    let t = look.t;
    col()
        .key(format!("onboarding/tile/{id}"))
        .role("button")
        .label(title.to_string())
        .focusable(true)
        .w(0.0)
        .grow(1.0)
        .min_w(0.0)
        .h(108.0)
        .padding(16.0)
        .radius(RADIUS_CARD)
        .border(1.0, if on { t.line_strong } else { t.line })
        .fill(if on { t.hover2 } else { t.surface })
        .hover(t.hover)
        .child(icons::glyph(icon, IconSize::S18, t.ink))
        .child(col().grow(1.0))
        .child(text(title.to_string()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).nowrap().truncate())
        .child(text(detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap().truncate().mt(4.0))
}

fn tiles(s: &State, look: Look) -> El {
    let kind = s.onboarding.form.as_ref().map(|form| form.kind);
    row()
        .w_full()
        .gap(12.0)
        .child(
            tile(look, "open", &icons::FOLDER_OPEN, "Open folder", format!("Pick one on {THIS_COMPUTER}"), false)
                .on_press_tx(|_: &mut State, tx: &mut Tx| crate::platform::dialogs::choose_folder(tx, None, chosen)),
        )
        .child(
            tile(look, "clone", &icons::GIT_FORK, "Clone a repository", "Paste a GitHub URL".into(), kind == Some(FormKind::Clone))
                .on_press_tx(|s: &mut State, tx: &mut Tx| open_form(s, FormKind::Clone, tx)),
        )
        .child(
            tile(
                look,
                "create",
                &icons::FOLDER_ADD,
                "Start from scratch",
                format!("New folder in {CODE_FOLDER}"),
                kind == Some(FormKind::Create),
            )
            .on_press_tx(|s: &mut State, tx: &mut Tx| open_form(s, FormKind::Create, tx)),
        )
}

fn form(look: Look, form: &Form, making: bool) -> El {
    let t = look.t;
    let clone = form.kind == FormKind::Clone;
    let spec = FieldLook {
        label: if clone { "Repository address" } else { "Project name" },
        placeholder: if clone { "https://github.com/owner/repository" } else { "my-project" },
        invalid: false,
    };
    let value = form.value.text.trim().to_string();
    let input = field(look, FORM_FIELD, &form.value, FieldSize::Md, spec, |s: &mut State| {
        &mut s.onboarding.form.get_or_insert_with(|| Form { kind: FormKind::Clone, value: TextEdit::default() }).value
    })
    .grow(1.0)
    .min_w(0.0)
    .on_key_preview(|s: &mut State, ev, _| match ev.key {
        rune::Key::Enter => {
            s.onboarding_submit();
            true
        }
        rune::Key::Escape => {
            s.onboarding.form = None;
            true
        }
        _ => false,
    });
    let place = (!clone && !value.is_empty()).then(|| {
        let separator = if cfg!(target_os = "windows") { "\\" } else { "/" };
        text(format!("{CODE_FOLDER}{separator}{value}")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap()
    });
    row()
        .key(format!("onboarding/form/{}", if clone { "clone" } else { "create" }))
        .w_full()
        .mt(-8.0)
        .gap(8.0)
        .center_y()
        .padding(8.0)
        .pl(12.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(input)
        .children(place)
        .child(
            Button::new(
                "onboarding/form/submit",
                match (making, clone) {
                    (true, true) => "Cloning…",
                    (true, false) => "Creating…",
                    (false, true) => "Clone",
                    (false, false) => "Create",
                },
            )
            .disabled(value.is_empty() || making)
            .on_press(|s: &mut State, _: &mut Tx| s.onboarding_submit())
            .build(look),
        )
        .child(
            IconButton::new("onboarding/form/close", &icons::CANCEL_01, "Close")
                .on_press(|s: &mut State, _: &mut Tx| s.onboarding.form = None)
                .build(look),
        )
}

fn footer(look: Look) -> El {
    let t = look.t;
    row()
        .w_full()
        .center_y()
        .justify_between()
        .child(
            Button::new("onboarding/back", "Back")
                .variant(Variant::Quiet)
                .icon(&icons::ARROW_LEFT_02)
                .on_press(|s: &mut State, _: &mut Tx| s.onboarding_step(Step::Agent))
                .build(look)
                .ml(-12.0),
        )
        .child(
            Button::new("onboarding/skip", "Skip, start a Chat without a project")
                .variant(Variant::Quiet)
                .on_press(|s: &mut State, tx: &mut Tx| s.onboarding_skip(tx))
                .build(look)
                .child(icons::glyph(&icons::ARROW_RIGHT_02, IconSize::S16, t.ink2)),
        )
}

/// Step 2.
pub fn view(s: &State, look: Look) -> El {
    col()
        .w((s.window()[0] - 64.0).min(600.0))
        .gap(28.0)
        .child(sky::header(look, Step::Project, "Open a Project", "Any folder works. Folders with Git give each Chat its own Worktree."))
        .child(tiles(s, look))
        .children(s.onboarding.form.as_ref().map(|f| form(look, f, s.onboarding.making.is_some())))
        .children(sky::inline_error(look, s.onboarding.error.as_deref()).map(|e| e.mt(-8.0)))
        .child(footer(look))
}
