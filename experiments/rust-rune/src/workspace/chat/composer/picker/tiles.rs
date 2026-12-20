//! The row of tiles under the search (`ProviderTiles`): Favorites, one tile per provider with an orange dot where its
//! CLI needs attention, and "+" for an opt-in agent that isn't installed.

use rune::{El, el, row};

use super::{cli, providers, shown_provider};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::providers::provider_name;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CONTROL};
use crate::workspace::chat::composer::catalog;

const DOT: f32 = 6.0;
const DOT_INSET: f32 = 4.0;

fn tile(look: Look, key: String, label: &str, help: String, on: bool, mark: impl FnOnce(rune::Color) -> El) -> El {
    let t = look.t;
    let mark = mark(if on { t.ink } else { t.ink3 });
    let tile = el()
        .key(key)
        .role("button")
        .label(label.to_owned())
        .help(help)
        .checked(on)
        .size(CONTROL_SM, CONTROL_SM)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(if on { mark } else { mark.group_color(t.ink2) });
    if on { tile.fill(t.hover2) } else { tile.hover(t.hover).hover_group_pointer() }
}

pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let picker = &c.picker;
    let shown = shown_provider(c);
    let favorites =
        tile(look, "composer/picker/favorites".into(), "Favorites", "Favorites".into(), picker.favorites && !picker.adding, |ink| {
            icons::glyph(&icons::STAR, IconSize::S16, ink)
        })
        .on_press(|s: &mut State| s.picker_show_favorites());
    let mut tiles = row()
        .key("composer/picker/tiles")
        .role("group")
        .label("Providers")
        .w_full()
        .gap(2.0)
        .items_center()
        .px(8.0)
        .pt(2.0)
        .pb(6.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(favorites);
    for id in providers(c) {
        let status = picker.cli.as_ref().and_then(|all| all.get(id));
        let on = !picker.adding && !picker.favorites && id == shown;
        let help = cli::message(status).map_or_else(|| provider_name(Some(id)).to_owned(), str::to_owned);
        let mut item = tile(look, format!("composer/picker/provider/{id}"), provider_name(Some(id)), help, on, |ink| {
            if id == "codex" { icons::glyph(&icons::CHAT_GPT, IconSize::S18, ink) } else { catalog::logo_mono(id, 18.0, ink) }
        })
        .on_press(move |s: &mut State| s.picker_show_provider(id));
        if cli::tab_label(status).is_some() {
            item = item.child(el().size(DOT, DOT).radius(DOT / 2.0).fill(t.orange).absolute(CONTROL_SM - DOT - DOT_INSET, DOT_INSET));
        }
        tiles = tiles.child(item);
    }
    if !cli::installable(picker.cli.as_ref()).is_empty() {
        let add = tile(look, "composer/picker/add".into(), "Add a provider", "Add a provider".into(), picker.adding, |ink| {
            icons::glyph(&icons::ADD_01, IconSize::S16, ink)
        })
        .on_press(|s: &mut State| s.composer.picker.adding = true);
        tiles = tiles.child(el().grow(1.0)).child(add);
    }
    tiles
}
