//! Settings › This Mac and the computer pages (`ThisMacPage` in `settings/DevicesSettings.tsx`, `settings/ComputerSettings.tsx`).

use rune::El;

use super::nav::Section;
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.computers = Model::default();
}

/// This Mac's page, or a paired computer's.
pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let _ = layer;
    super::stubs::page(s, look, s.settings.section)
}

/// This Mac's page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::ThisMac));
    s.settings.query.focused = false;
}

/// The first paired computer's page.
pub fn scene_computer(s: &mut State) {
    scene(s);
    if let Some((id, _, _)) = s.settings_computers().into_iter().next() {
        s.settings_go(Section::Computer, super::Target::Computer(id));
    }
}
