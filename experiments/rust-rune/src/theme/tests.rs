use std::collections::HashMap;

use rune::Family;

use super::colors::{DARK, HexTable, LIGHT};
use super::typography::{CHAT_TEXT, CODE_TEXT, TEXT_13, resize};
use super::*;

const DESIGN: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../DESIGN.md"));

fn design_tokens() -> HashMap<String, (String, String)> {
    let mut tokens = HashMap::new();
    for line in DESIGN.lines() {
        let cells: Vec<&str> = line.split('|').map(str::trim).collect();
        if cells.len() < 4 {
            continue;
        }
        let tick = |s: &str| s.strip_prefix('`').and_then(|s| s.strip_suffix('`')).map(str::to_owned);
        if let (Some(name), Some(light), Some(dark)) = (tick(cells[1]), tick(cells[2]), tick(cells[3]))
            && light.starts_with('#')
            && dark.starts_with('#')
        {
            tokens.insert(name, (light, dark));
        }
    }
    tokens
}

fn named(h: &HexTable) -> Vec<(&'static str, &'static str)> {
    vec![
        ("page", h.page),
        ("canvas", h.canvas),
        ("surface", h.surface),
        ("inset", h.inset),
        ("field", h.field),
        ("hover", h.hover),
        ("hover-2", h.hover2),
        ("line", h.line),
        ("line-strong", h.line_strong),
        ("ink", h.ink),
        ("ink-2", h.ink2),
        ("ink-3", h.ink3),
        ("ink-4", h.ink4),
        ("on-ink", h.on_ink),
        ("scrim", h.scrim),
        ("accent", h.accent),
        ("accent-ink", h.accent_ink),
        ("accent-tint", h.accent_tint),
        ("on-accent", h.on_accent),
        ("green", h.green),
        ("green-ink", h.green_ink),
        ("green-tint", h.green_tint),
        ("on-green", h.on_green),
        ("orange", h.orange),
        ("orange-ink", h.orange_ink),
        ("orange-tint", h.orange_tint),
        ("on-orange", h.on_orange),
        ("red", h.red),
        ("red-ink", h.red_ink),
        ("red-tint", h.red_tint),
        ("on-red", h.on_red),
        ("purple", h.purple),
        ("purple-ink", h.purple_ink),
        ("purple-tint", h.purple_tint),
        ("diff-add", h.diff_add),
        ("diff-add-word", h.diff_add_word),
        ("diff-remove", h.diff_remove),
        ("diff-remove-word", h.diff_remove_word),
    ]
}

#[test]
fn tokens_match_design_md() {
    let design = design_tokens();
    let mut checked = 0;
    for ((name, light), (_, dark)) in named(&LIGHT).into_iter().zip(named(&DARK)) {
        let Some((want_light, want_dark)) = design.get(name) else { continue };
        assert_eq!(light, want_light, "{name} (light)");
        assert_eq!(dark, want_dark, "{name} (dark)");
        checked += 1;
    }
    assert!(checked >= 30, "only {checked} tokens found in DESIGN.md's tables");
}

#[test]
fn every_table_value_parses_and_round_trips() {
    for table in [&LIGHT, &DARK] {
        let mut all: Vec<&str> = named(table).into_iter().map(|(_, hex)| hex).collect();
        all.extend(table.syntax);
        all.extend(table.ansi);
        all.extend([table.cursor, table.selection]);
        for hex in all {
            let full = if hex.len() == 7 { format!("{hex}ff") } else { hex.to_owned() };
            assert_eq!(colors::color(hex).hex(), full);
        }
    }
}

#[test]
fn themes_are_built_once_per_scheme() {
    assert!(std::ptr::eq(Theme::dark(), Theme::for_scheme(Scheme::Dark)));
    assert!(Theme::dark().is_dark());
    assert!(!Theme::light().is_dark());
    assert_eq!(Theme::dark().code_bg, Theme::dark().inset);
}

#[test]
fn appearance_follows_the_system_unless_set() {
    let mut ap = Appearance::default();
    assert_eq!(ap.scheme(true), Scheme::Dark);
    assert_eq!(ap.scheme(false), Scheme::Light);
    ap.mode = ColorMode::Light;
    assert_eq!(ap.scheme(true), Scheme::Light);
}

#[test]
fn appearance_moves_the_text_steps() {
    let ap = Appearance { chat_size: 16.0, code_size: 14.0, sidebar_delta: 2.0, ui_font: Some("Inter"), ..Appearance::default() };
    assert_eq!(ap.chat().line_px(), 16.0 * 1.6);
    assert_eq!(ap.code().line_px(), 21.0);
    assert_eq!(ap.code().family, Family::SystemMono);
    let sidebar = ap.sidebar(TEXT_13);
    assert_eq!((sidebar.size, sidebar.line_px()), (15.0, 20.0));
    assert_eq!(sidebar.family, Family::Named("Inter"));
    assert!((resize(CHAT_TEXT, -2.0).line_px() - 20.4).abs() < 1e-4);
    assert_eq!(Appearance::default().code(), CODE_TEXT);
}

#[test]
fn the_chat_column_follows_the_box() {
    let ap = Appearance::default();
    assert_eq!(ap.column_width(2000.0), 680.0);
    assert_eq!(Appearance { chat_width: Some(904.0), ..ap }.column_width(2000.0), 880.0);
    assert_eq!(Appearance { chat_width: Some(100.0), ..ap }.column_width(2000.0), appearance::MIN_COLUMN);
    assert_eq!(Appearance { chat_width: None, ..ap }.column_width(900.0), 900.0);
}

#[test]
fn the_kit_carries_milagre_tokens() {
    let look = Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, false);
    let kit = kit(look);
    assert!(kit.dark);
    assert_eq!(kit.c.text_base, look.t.ink);
    assert_eq!(kit.c.border_focus, look.t.accent);
    assert_eq!(kit.c.danger.bg, look.t.red_tint);
    assert_eq!(kit.radius.md, metrics::RADIUS_CONTROL);
    assert_eq!(kit.ty.mono, look.ap.code());
}

#[test]
fn shadows_ring_and_drop_as_styles_css_does() {
    let (light, dark) = (Theme::light(), Theme::dark());
    let ring = |s: &[rune::Shadow]| (s[0].spread, s[0].blur, s[0].color);
    assert_eq!(ring(&elevation::shadow_card(light)), (1.0, 0.0, light.line));
    assert_eq!(elevation::shadow_card(light).len(), 7, "the line ring plus shadow-sm's six drops");
    assert_eq!(elevation::shadow_card(dark).len(), 3);
    assert_eq!(ring(&elevation::shadow_btn(light)), (1.0, 0.0, light.line_strong));
    assert_eq!(elevation::shadow_overlay(light)[1].y, 25.0);
    assert_eq!(elevation::shadow_overlay(dark)[1].blur, 28.0);
    assert!(elevation::shadow_composer(light).iter().all(|s| s.spread == 0.0), "the composer's ring is its border");
    assert_eq!(ring(&elevation::shadow_glass(dark)), (1.0, 0.0, dark.line));
}

#[test]
fn the_glass_reads_as_main_composites_it_over_the_page() {
    let hex = |c: rune::Color| c.hex();
    assert_eq!(hex(elevation::glass_fill(Theme::dark(), Theme::dark().page)), "#151f2fff");
    assert_eq!(hex(elevation::glass_fill(Theme::light(), Theme::light().page)), "#fcfeffff");
}

#[test]
fn a_chosen_segment_is_surface_in_light_and_lifted_field_in_dark() {
    assert_eq!(Theme::light().segment_on(), Theme::light().surface);
    let hex = Theme::dark().segment_on().hex();
    let channel = |i: usize| u8::from_str_radix(&hex[1 + 2 * i..3 + 2 * i], 16).expect("hex");
    let main = [0x39u8, 0x43, 0x54];
    assert!((0..3).all(|i| channel(i).abs_diff(main[i]) <= 1), "{hex} is main's #394354");
}

#[test]
fn the_dot_grid_is_line_strong_in_light_and_line_in_dark() {
    assert_eq!(Theme::light().dots, Theme::light().line_strong);
    assert_eq!(Theme::dark().dots, Theme::dark().line);
}
