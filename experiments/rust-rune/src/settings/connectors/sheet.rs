//! Add connector (`ConnectorSheet.tsx`, `ConnectorGallery.tsx`): a category rail, then the catalog's services as
//! tiles, the built-ins first; picking one shows its setup in place.

use rune::{El, Tx, col, el, row, text};

use super::catalog::{self, Preset};
use super::copy::*;
use super::fields::{chip, current, modal, section, tile};
use super::{Model, Sheet};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_17, weight};
use crate::ui::button::IconButton;
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;

fn close(s: &mut State, _: &mut Tx) {
    s.connectors_close_sheet();
}

fn sign_in_icon(auth: &str) -> &'static rune::Icon {
    match auth {
        "token" => &icons::KEY_01,
        "app" => &icons::PACKAGE,
        "email" => &icons::SQUARE_LOCK_02,
        "command" => &icons::COMMAND_LINE,
        _ => &icons::LOGIN_03,
    }
}

/// A preset's tile mark.
pub fn preset_tile(look: Look, p: Option<&Preset>, large: bool) -> El {
    match p {
        Some(p) => {
            let glyph = if p.auth == "email" {
                Some(&icons::MAIL_01)
            } else if p.auth == "command" && !p.icon {
                Some(&icons::COMMAND_LINE)
            } else {
                None
            };
            tile(look, p.icon.then(|| catalog::icon(&p.id)).flatten(), &p.name, glyph, false, large)
        }
        None => tile(look, None, "", Some(&icons::COMMAND_LINE), false, large),
    }
}

fn rail(look: Look, model: &Model) -> El {
    let t = look.t;
    let custom = model.sheet == Some(Sheet::Setup(None));
    let entry = |key: String, label: &str, count: usize, on: bool, category: Option<String>| {
        let e = row()
            .key(key)
            .role("button")
            .label(label)
            .focusable(true)
            .no_window_drag()
            .w_full()
            .h(32.0)
            .px(10.0)
            .center_y()
            .justify_between()
            .radius(RADIUS_CONTROL)
            .fill(if on { t.hover2 } else { rune::Color::TRANSPARENT })
            .hover(t.hover)
            .on_press(move |s: &mut State| {
                let model = &mut s.settings.pages.connectors;
                model.category = category.clone();
                model.sheet = Some(Sheet::Gallery);
            })
            .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
            .child(text(count.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
        current(e, on)
    };
    let mut out = col()
        .w(184.0)
        .h_full()
        .px(10.0)
        .py(20.0)
        .gap(2.0)
        .fill(t.page)
        .border_sides([0.0, 1.0, 0.0, 0.0], t.line)
        .child(text(ADD).font(look.ui(weight(TEXT_17, SEMIBOLD))).color(t.ink).px(10.0).pb(12.0))
        .child(entry(
            "settings/connectors/category/all".into(),
            "All",
            catalog::presets().len(),
            !custom && model.category.is_none(),
            None,
        ));
    for c in catalog::categories() {
        let on = !custom && model.category.as_deref() == Some(c.id.as_str());
        out = out.child(entry(
            format!("settings/connectors/category/{}", c.id),
            &c.label,
            catalog::search("", Some(&c.id)).len(),
            on,
            Some(c.id.clone()),
        ));
    }
    out.child(el().grow(1.0)).child(current(
        row()
            .key("settings/connectors/custom")
            .role("button")
            .label("Custom")
            .focusable(true)
            .no_window_drag()
            .w_full()
            .h(48.0)
            .px(10.0)
            .gap(10.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(if custom { t.hover2 } else { rune::Color::TRANSPARENT })
            .hover(t.hover)
            .on_press(|s: &mut State| s.connectors_setup(None))
            .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S16, t.ink3))
            .child(
                col()
                    .child(text("Custom").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                    .child(text("Any MCP server").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
            ),
        custom,
    ))
}

fn service(look: Look, p: &'static Preset, added: bool) -> El {
    let t = look.t;
    let built_in = p.category == "builtin";
    let description = match p.id.as_str() {
        "email" => BUILT_IN_EMAIL,
        "linear" => BUILT_IN_LINEAR,
        _ => p.description.as_str(),
    };
    let id = p.id.clone();
    col()
        .key(format!("settings/connectors/service/{}", p.id))
        .role("button")
        .label(p.name.as_str())
        .focusable(true)
        .no_window_drag()
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .min_h(if built_in { 124.0 } else { 108.0 })
        .padding(14.0)
        .gap(10.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .hover(t.hover)
        .on_press(move |s: &mut State| s.connectors_setup(Some(id.clone())))
        .child(
            row()
                .w_full()
                .gap(10.0)
                .center_y()
                .child(preset_tile(look, Some(p), false))
                .child(text(&p.name).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).grow(1.0).min_w(0.0).truncate())
                .children(if added { Some(chip(look, "Added", true)) } else { built_in.then(|| chip(look, "Milagre", false)) }),
        )
        .child(text(description).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap().max_lines(2).grow(1.0))
        .child(
            row()
                .gap(6.0)
                .center_y()
                .child(icons::glyph(sign_in_icon(&p.auth), IconSize::S12, t.ink4))
                .child(text(catalog::sign_in_label(&p.auth)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
        )
}

fn gallery(look: Look, model: &Model) -> El {
    let t = look.t;
    let found = catalog::search(&model.query.text, model.category.as_deref());
    let added = catalog::added(model.connectors.as_deref().unwrap_or_default());
    let search = row().w_full().gap(0.0).center_y().child(
        field(
            look,
            "settings/connectors/search",
            &model.query,
            FieldSize::Md,
            FieldLook { label: "Search services", placeholder: &format!("Search {} services", catalog::presets().len()), invalid: false },
            |s: &mut State| &mut s.settings.pages.connectors.query,
        )
        .w_full(),
    );
    let mut sections = col().w_full().px(20.0).pb(20.0).gap(20.0);
    let mut any = false;
    for c in catalog::categories() {
        let presets: Vec<&'static Preset> = found.iter().copied().filter(|p| p.category == c.id).collect();
        if presets.is_empty() {
            continue;
        }
        any = true;
        let per = if c.id == "builtin" { 2 } else { 3 };
        let mut grid = col().w_full().gap(10.0);
        for chunk in presets.chunks(per) {
            let mut line = row().w_full().gap(10.0);
            for p in chunk {
                line = line.child(service(look, p, added.contains(&p.id)));
            }
            for _ in chunk.len()..per {
                line = line.child(el().grow(1.0).w(0.0));
            }
            grid = grid.child(line);
        }
        sections = sections.child(
            col()
                .key(format!("settings/connectors/section/{}", c.id))
                .w_full()
                .gap(6.0)
                .child(section(look, if c.id == "builtin" { "Built into Milagre" } else { &c.label }))
                .child(grid),
        );
    }
    if !any {
        sections = sections.child(
            row()
                .key("settings/connectors/no-match")
                .w_full()
                .py(40.0)
                .gap(4.0)
                .center()
                .child(text(format!("Nothing matches \"{}\".", model.query.text)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
                .child(
                    text("Add a custom connector")
                        .key("settings/connectors/no-match/custom")
                        .role("button")
                        .font(look.ui(weight(TEXT_13, MEDIUM)))
                        .color(t.accent_ink)
                        .on_press(|s: &mut State| s.connectors_setup(None)),
                ),
        );
    }
    col()
        .key("settings/connectors/catalog")
        .w_full()
        .h_full()
        .pt(4.0)
        .pr(40.0)
        .child(col().w_full().px(20.0).pt(16.0).pb(12.0).child(search))
        .child(scroll_area(look, "settings/connectors/catalog/scroll", sections, 0.0).grow(1.0))
}

/// The sheet's size in a window of `window` points: 860 by 620, kept 16 points in from each side and 32 from the top
/// and bottom (`max-w-[calc(100vw-32px)]`, `max-h-[calc(100dvh-64px)]`), so a narrow window narrows its grid.
pub fn size(window: [f32; 2]) -> (f32, f32) {
    ((window[0] - 32.0).clamp(0.0, 860.0), (window[1] - 64.0).clamp(0.0, 620.0))
}

/// Draws Add connector into `layer` while it is open.
pub fn draw(look: Look, s: &State, layer: &mut Layer) {
    let t = look.t;
    let model = &s.settings.pages.connectors;
    let Some(sheet) = &model.sheet else { return };
    let title = match sheet {
        Sheet::Gallery => ADD.to_string(),
        Sheet::Setup(Some(id)) => catalog::preset(id).map_or_else(|| ADD.to_string(), |p| format!("Add {}", p.name)),
        Sheet::Setup(None) => "Custom connector".to_string(),
    };
    let content = match sheet {
        Sheet::Gallery => gallery(look, model),
        Sheet::Setup(id) => super::setup::form(look, s, id.as_deref().and_then(catalog::preset)),
    };
    let main = col().grow(1.0).min_w(0.0).h_full().child(content).child(
        row()
            .pin(None, Some(16.0), Some(16.0), None)
            .child(IconButton::new("settings/connectors/sheet/close", &icons::CANCEL_01, "Close").on_press(close).build(look)),
    );
    let (w, h) = size(s.window());
    let surface = row()
        .key("settings/connectors/sheet")
        .role("dialog")
        .label(title.as_str())
        .w(w)
        .h(h)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .child(rail(look, model))
        .child(main);
    modal(look, "settings/connectors/sheet", surface, close, layer, false);
}

/// Draws the Edit sheet into `layer` while it is open.
pub fn draw_edit(look: Look, s: &State, layer: &mut Layer) {
    super::setup::draw_edit(look, s, layer);
}
