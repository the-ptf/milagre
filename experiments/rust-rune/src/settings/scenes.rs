//! Settings' snapshot scenes: one per page, plus the search results and the custom theme editor.

use rune::TextEdit;

use super::Target;
use super::nav::Section;
use crate::app::State;

/// Settings open on `section` with its search field unfocused, as every scene starts.
pub fn open(s: &mut State, section: Section) {
    s.open_settings(Some(section));
    s.settings.query.focused = false;
}

pub fn general(s: &mut State) {
    open(s, Section::General);
}

pub fn appearance(s: &mut State) {
    open(s, Section::Appearance);
}

pub fn custom_theme(s: &mut State) {
    open(s, Section::Appearance);
    s.settings_change(|store| store.appearance.set_custom_enabled(true));
}

pub fn chat(s: &mut State) {
    open(s, Section::Chat);
}

pub fn notifications(s: &mut State) {
    open(s, Section::Notifications);
}

pub fn keybindings(s: &mut State) {
    open(s, Section::Keybindings);
}

pub fn church(s: &mut State) {
    open(s, Section::Experimental);
}

pub fn about(s: &mut State) {
    open(s, Section::About);
}

pub fn this_mac(s: &mut State) {
    open(s, Section::ThisMac);
}

pub fn project(s: &mut State) {
    let path = s.settings_projects().first().map(|p| p.path.to_string()).unwrap_or_default();
    open(s, Section::Project);
    s.settings_go(Section::Project, Target::Project(path));
}

pub fn search(s: &mut State) {
    open(s, Section::General);
    s.settings.query = TextEdit::new("theme");
}
