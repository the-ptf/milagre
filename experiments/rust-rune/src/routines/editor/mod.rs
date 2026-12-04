//! New Routine and Edit (`RoutineEditor.tsx`, `use-routine-form.tsx`).

use rune::{El, col};

use super::RoutineKey;
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The open editor: a new Routine, or the one it edits.
pub struct Editor {
    pub editing: Option<RoutineKey>,
}

pub fn view(_: &State, _: &Editor, _: Look, _: &mut Layer) -> El {
    col().key("routines/editor")
}

impl State {
    pub fn routine_new(&mut self) {
        self.routines.editor = Some(Editor { editing: None });
    }

    pub fn routine_edit(&mut self, key: &RoutineKey) {
        self.routines.editor = Some(Editor { editing: Some(key.clone()) });
    }
}
