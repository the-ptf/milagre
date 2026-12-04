//! Settings › the Project pages (`settings/ProjectSettings.tsx`).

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
    s.settings.pages.projects = Model::default();
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let _ = layer;
    super::stubs::page(s, look, Section::Project)
}

/// The first recent Project's page.
pub fn scene(s: &mut State) {
    super::scenes::project(s);
}
