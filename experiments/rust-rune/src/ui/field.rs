//! DESIGN.md "Fields": the one-line field at 28, 32 and 36 and the text area, on Rune's `text_input`. A
//! `line-strong` border on `field`, an `ink-3` placeholder, no focus mark (the caret is enough), a red border when
//! the value is invalid.

use rune::{El, TextEdit, TextStyle, col, row, text_input};

use crate::theme::Look;
use crate::theme::metrics::{CONTROL_LG, CONTROL_MD, CONTROL_SM, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_13, weight};

/// A field height.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FieldSize {
    /// 28: compact rows and filters, 12 text.
    Sm,
    /// 32: the default, 13 text.
    #[default]
    Md,
    /// 36: a form's main field.
    Lg,
}

impl FieldSize {
    pub const ALL: [FieldSize; 3] = [FieldSize::Sm, FieldSize::Md, FieldSize::Lg];

    pub fn height(self) -> f32 {
        match self {
            FieldSize::Sm => CONTROL_SM,
            FieldSize::Md => CONTROL_MD,
            FieldSize::Lg => CONTROL_LG,
        }
    }

    fn padding(self) -> f32 {
        if self == FieldSize::Sm { 8.0 } else { 10.0 }
    }

    fn text(self) -> TextStyle {
        weight(if self == FieldSize::Sm { TEXT_12 } else { TEXT_13 }, REGULAR)
    }
}

/// What a field shows besides its text.
#[derive(Clone, Copy, Debug, Default)]
pub struct FieldLook<'a> {
    /// Its accessible name.
    pub label: &'a str,
    pub placeholder: &'a str,
    pub invalid: bool,
}

fn frame(look: Look, invalid: bool) -> El {
    let t = look.t;
    row().radius(RADIUS_CONTROL).fill(t.field).border(1.0, if invalid { t.red } else { t.line_strong })
}

/// Rune's `text_input` in the field colours: `ink` text, an `ink-3` placeholder and the accent caret.
pub fn entry(look: Look, edit: &TextEdit, style: TextStyle, placeholder: impl Into<String>) -> El {
    let t = look.t;
    text_input(edit, style).placeholder(placeholder, t.ink3).caret(t.ink, t.accent.alpha(0.25)).color(t.ink)
}

fn input(look: Look, key: &str, edit: &TextEdit, style: TextStyle, spec: FieldLook) -> El {
    entry(look, edit, look.ui(style), spec.placeholder).key(key).label(spec.label).grow(1.0).min_w(0.0)
}

/// A one-line field; `edit` routes its edits back into the state.
pub fn field<S: 'static>(
    look: Look,
    key: &str,
    value: &TextEdit,
    size: FieldSize,
    spec: FieldLook,
    edit: impl for<'a> Fn(&'a mut S) -> &'a mut TextEdit + 'static,
) -> El {
    let input = input(look, key, value, size.text(), spec).single_line().on_edit(edit);
    frame(look, spec.invalid).key(format!("{key}-box")).h(size.height()).px(size.padding()).center_y().child(input)
}

/// A text area: grows with its text from `min_height`, 13 text in 10 by 8 padding.
pub fn text_area<S: 'static>(
    look: Look,
    key: &str,
    value: &TextEdit,
    min_height: f32,
    spec: FieldLook,
    edit: impl for<'a> Fn(&'a mut S) -> &'a mut TextEdit + 'static,
) -> El {
    let input = input(look, key, value, weight(TEXT_13, REGULAR), spec).on_edit(edit).w_full();
    col().child(frame(look, spec.invalid).key(format!("{key}-box")).min_h(min_height).px(10.0).py(8.0).child(input))
}

#[cfg(test)]
mod tests {
    use rune::{Env, Key, KeyEvent, Runtime, col};

    use super::*;
    use crate::theme::{Appearance, ColorMode};

    fn look() -> Look {
        Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
    }

    struct Form {
        name: TextEdit,
        note: TextEdit,
    }

    fn view(s: &Form, _: &mut rune::Cx<Form>) -> El {
        let name = FieldLook { label: "Name", placeholder: "Project name", invalid: s.name.text.is_empty() };
        let note = FieldLook { label: "Note", placeholder: "Add a note…", invalid: false };
        let mut c = col().w(300.0).gap(8.0);
        for size in FieldSize::ALL {
            c = c.child(field(look(), &format!("name{}", size.height()), &s.name, size, name, |s: &mut Form| &mut s.name));
        }
        c.child(text_area(look(), "note", &s.note, 80.0, note, |s: &mut Form| &mut s.note))
    }

    #[test]
    fn fields_take_typing_at_their_heights() {
        let mut rt = Runtime::new(Form { name: TextEdit::new(""), note: TextEdit::new("") }, view, (400.0, 400.0), Env::new(true, 2.0));
        rt.frame(0.0);
        for size in FieldSize::ALL {
            let (rect, _) = rt.presented(&format!("name{}-box", size.height())).expect("drawn");
            assert_eq!(rect[3], size.height());
        }
        let (x, y) = rt.find("name32").expect("drawn");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.016);
        rt.key(KeyEvent::from(Key::Text("Milagre".into())));
        rt.frame(0.016);
        assert_eq!(rt.state.name.text, "Milagre");
        let tree = format!("{:?}", rt.accessibility_tree());
        assert!(tree.contains("Name") && tree.contains("Note"), "{tree}");
        assert!(rt.presented("note-box").expect("drawn").0[3] >= 80.0);
    }
}
