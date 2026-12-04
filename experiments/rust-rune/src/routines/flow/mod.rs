//! A flow Routine's page (`FlowPage.tsx`).

use rune::{El, col};

use crate::app::State;
use crate::data::routines::Routine;
use crate::theme::Look;
use crate::ui::overlay::Layer;

#[derive(Default)]
pub struct FlowState {
    pub run: Option<String>,
}

pub fn view(_: &State, _: &Routine, _: Look, _: &mut Layer) -> El {
    col().key("flow/page")
}

impl State {
    pub fn flow_open(&mut self) {
        self.routines.flow = FlowState::default();
    }

    pub fn flow_open_run(&mut self, run: &str) {
        self.routines.flow.run = Some(run.to_string());
    }

    pub fn flow_autosave(&mut self) {}
}
