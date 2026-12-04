use rune::{El, Env, Key, KeyEvent, Mods, Runtime, Tx, col, el, text};

use super::dialog::{DialogSpec, dialog};
use super::menu::{Choice, action, context_menu, menu, select};
use super::picker::{Entry, searchable};
use super::popover::{hover_card, popover};
use super::toast::{ToastSpec, Toasts, region};
use super::*;
use crate::theme::{Appearance, ColorMode};
use crate::ui::button::{Button, IconButton, Variant};

fn look() -> Look {
    Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
}

#[derive(Default)]
struct App {
    surfaces: Surfaces,
    picked: usize,
    renamed: u32,
    dialog: bool,
    toasts: Toasts,
    card: bool,
    zone: usize,
}

fn surfaces(s: &mut App) -> &mut Surfaces {
    &mut s.surfaces
}

const CHOICES: [Choice<'static>; 3] = [
    Choice { group: Some("Anthropic"), label: "Opus" },
    Choice { group: Some("Anthropic"), label: "Sonnet" },
    Choice { group: Some("OpenAI"), label: "GPT" },
];

fn zones() -> Vec<Entry> {
    let entry = |group: &str, label: &str| Entry { group: Some(group.into()), label: label.into(), ..Entry::default() };
    vec![entry("America", "New York"), entry("America", "Sao Paulo"), entry("Europe", "Lisbon"), entry("Europe", "Paris")]
}

fn view(s: &App, cx: &mut rune::Cx<App>) -> El {
    let look = look();
    install(cx, look);
    let mut layer = Layer::new();
    let inside = col()
        .gap(6.0)
        .child(text("Filters"))
        .child(Button::new("inside", "Apply").size(crate::ui::button::Size::Sm).on_press(|_: &mut App, _| {}).build(look));
    let base = col()
        .padding(20.0)
        .gap(12.0)
        .child(popover(
            look,
            Spot::of(&s.surfaces, "pop", "Filters"),
            Button::new("pop-button", "Filters").variant(Variant::Secondary).build(look),
            inside,
            surfaces,
            &mut layer,
        ))
        .child(menu(
            look,
            Spot::of(&s.surfaces, "menu", "Chat actions"),
            IconButton::new("menu-button", &crate::icons::MORE_HORIZONTAL, "More").expanded(s.surfaces.is_open("menu")).build(look),
            |m| {
                m.item(action("Rename", surfaces, |s: &mut App, _| s.renamed += 1).key("rename"))
                    .item(action("Move up", surfaces, |s: &mut App, _| s.renamed += 10).key("up").disabled(true))
                    .separator()
                    .item(action("Delete", surfaces, |_: &mut App, _| {}).danger(true))
            },
            surfaces,
            &mut layer,
        ))
        .child(select(
            look,
            Spot::of(&s.surfaces, "model", "Model"),
            &CHOICES,
            s.picked,
            surfaces,
            |s: &mut App, i, _| s.picked = i,
            &mut layer,
        ))
        .child(searchable(
            look,
            Spot::of(&s.surfaces, "zone", "Timezone"),
            &s.surfaces,
            Button::new("zone-button", "Timezone").variant(Variant::Secondary).build(look),
            &zones(),
            s.zone,
            260.0,
            surfaces,
            |s: &mut App, i, _| s.zone = i,
            &mut layer,
        ))
        .child(context_menu(
            look,
            Spot::of(&s.surfaces, "ctx", "Row actions"),
            s.surfaces.point("ctx"),
            el().key("target").size(200.0, 40.0).fill(look.t.field),
            |m| m.item(action("Copy link", surfaces, |_: &mut App, _| {}).key("copy")),
            surfaces,
            &mut layer,
        ))
        .child(hover_card(
            look,
            Spot { key: "who", label: "Alex", open: s.card },
            text("@alex").key("handle"),
            col().child(text("Alex Rivera")),
            |s: &mut App, on| s.card = on,
            &mut layer,
        ))
        .child(Button::new("open-dialog", "Archive…").on_press(|s: &mut App, _| s.dialog = true).build(look));
    if s.dialog {
        let spec = DialogSpec {
            key: "confirm",
            title: "Archive this Chat?",
            description: Some("It leaves the sidebar."),
            width: 400.0,
            bar: false,
        };
        let buttons =
            vec![Button::new("cancel", "Cancel").variant(Variant::Secondary).on_press(|s: &mut App, _| s.dialog = false).build(look)];
        dialog(look, spec, el(), buttons, |s: &mut App, _: &mut Tx| s.dialog = false, &mut layer);
    }
    layer.push(region(look, &s.toasts, |_: &mut App, _, _| {}, |s: &mut App, id, _| s.toasts.dismiss(id)));
    mount(col().w_full().h_full().child(base), layer, surfaces)
}

fn runtime() -> Runtime<App> {
    let mut rt = Runtime::new(App::default(), view, (800.0, 600.0), Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn click(rt: &mut Runtime<App>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} drawn"));
    click_at(rt, x, y);
}

fn click_at(rt: &mut Runtime<App>, x: f32, y: f32) {
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    rt.frame(0.5);
}

fn escape(rt: &mut Runtime<App>) {
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.016);
    rt.frame(0.5);
}

#[test]
fn the_trigger_toggles_its_popover() {
    let mut rt = runtime();
    click(&mut rt, "pop-button");
    assert!(rt.state.surfaces.is_open("pop"));
    assert!(rt.presented("pop-content").is_some());
    click(&mut rt, "pop-button");
    assert!(!rt.state.surfaces.any_open());
}

#[test]
fn an_outside_press_closes_and_opens_nothing_else() {
    let mut rt = runtime();
    click(&mut rt, "pop-button");
    click(&mut rt, "open-dialog");
    assert!(!rt.state.surfaces.any_open());
    assert!(!rt.state.dialog, "the press that closed the popover went no further");
}

#[test]
fn escape_closes_and_returns_focus_to_the_trigger() {
    let mut rt = runtime();
    click(&mut rt, "pop-button");
    rt.update(|_, tx| tx.focus("inside", true));
    rt.frame(0.016);
    assert_eq!(rt.presented_focus_key(), Some("inside"));
    escape(&mut rt);
    assert!(!rt.state.surfaces.any_open());
    let focus = rt.presented_focus_key().unwrap_or_default().to_owned();
    assert!(focus.contains("pop-button") || focus.contains("pop-trigger"), "focus went to {focus}");
}

#[test]
fn losing_the_window_closes_the_open_surface() {
    let mut rt = runtime();
    click(&mut rt, "menu-button");
    assert!(rt.state.surfaces.is_open("menu"));
    rt.window_focus(false);
    rt.frame(0.016);
    assert!(!rt.state.surfaces.any_open());
}

#[test]
fn a_menu_row_acts_and_closes_its_menu() {
    let mut rt = runtime();
    click(&mut rt, "menu-button");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Rename") && tree.contains("Menu"), "{tree}");
    click(&mut rt, "rename");
    assert_eq!(rt.state.renamed, 1);
    assert!(!rt.state.surfaces.any_open());
}

#[test]
fn a_disabled_menu_row_fades_and_takes_no_press() {
    let mut rt = runtime();
    click(&mut rt, "menu-button");
    let row = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("up")).expect("Move up is drawn");
    assert!(row.layer_opacity < 1.0 && !row.focusable, "{row:?}");
    click(&mut rt, "up");
    assert_eq!(rt.state.renamed, 0);
    assert!(rt.state.surfaces.is_open("menu"), "the menu stays open");
}

#[test]
fn a_select_ticks_and_picks() {
    let mut rt = runtime();
    click(&mut rt, "model-value");
    assert!(rt.state.surfaces.is_open("model"));
    click(&mut rt, "model/2");
    assert_eq!(rt.state.picked, 2);
    assert!(!rt.state.surfaces.any_open());
}

fn type_text(rt: &mut Runtime<App>, text: &str) {
    for c in text.chars() {
        rt.key(KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() });
        rt.frame(0.016);
    }
}

#[test]
fn a_searchable_select_filters_by_label_keeping_order_and_headings() {
    let mut rt = runtime();
    click(&mut rt, "zone-button");
    assert!(rt.state.surfaces.is_open("zone"));
    assert_eq!(rt.presented_focus_key(), Some("zone/search"), "the search field takes focus");
    for i in 0..4 {
        assert!(rt.find(&format!("zone/{i}")).is_some());
    }
    type_text(&mut rt, "PA");
    assert_eq!(rt.state.surfaces.query.text, "PA");
    assert!(rt.find("zone/0").is_none() && rt.find("zone/2").is_none());
    let (_, sao) = rt.find("zone/1").expect("Sao Paulo holds pa");
    let (_, paris) = rt.find("zone/3").expect("Paris holds pa");
    assert!(sao < paris, "the options keep their order");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("America") && tree.contains("Europe"), "each shown option keeps its heading");
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(0.016);
    assert_eq!(rt.state.zone, 1, "Enter picks the first row shown");
    assert!(!rt.state.surfaces.any_open());
}

#[test]
fn a_searchable_select_reads_no_matches_and_starts_empty_next_time() {
    let mut rt = runtime();
    click(&mut rt, "zone-button");
    type_text(&mut rt, "tokyo");
    assert!(rt.find("zone/empty").is_some());
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(0.016);
    assert_eq!(rt.state.zone, 0, "nothing to pick");
    escape(&mut rt);
    click(&mut rt, "zone-button");
    assert_eq!(rt.state.surfaces.query.text, "");
    click(&mut rt, "zone/3");
    assert_eq!(rt.state.zone, 3);
}

#[test]
fn a_context_menu_opens_where_the_secondary_press_landed() {
    let mut rt = runtime();
    let (x, y) = rt.find("target").expect("drawn");
    rt.secondary_down(x + 30.0, y);
    rt.secondary_up(x + 30.0, y);
    rt.frame(0.016);
    assert_eq!(rt.state.surfaces.point("ctx"), Some((x + 30.0, y)));
    let ([mx, my, _, _], _) = rt.presented("ctx-menu").expect("menu drawn");
    assert!((mx - (x + 30.0)).abs() < 1.0 && (my - y).abs() < 1.0, "menu at {mx},{my}");
}

#[test]
fn a_dialog_closes_on_escape_and_on_the_scrim() {
    let mut rt = runtime();
    click(&mut rt, "open-dialog");
    assert!(rt.presented("confirm").is_some());
    escape(&mut rt);
    assert!(!rt.state.dialog);
    click(&mut rt, "open-dialog");
    click_at(&mut rt, 6.0, 590.0);
    assert!(!rt.state.dialog);
}

fn poll(s: &mut App, clock: f64, tx: &mut Tx) -> bool {
    s.toasts.tick(clock, tx)
}

#[test]
fn toasts_run_out_and_stack_three() {
    let mut rt = runtime();
    rt.poll = Some(poll);
    rt.update(|s, tx| {
        s.toasts.push(ToastSpec { title: "Copied".into(), ..ToastSpec::default() }, tx);
        s.toasts.push(ToastSpec { title: "Pushed".into(), action: Some("Open PR".into()), ..ToastSpec::default() }, tx);
    });
    rt.frame(0.016);
    assert!(rt.presented("toast/1").is_some() && rt.presented("toast/2").is_some());
    let (line, _) = rt.presented("toast/2/timer").expect("timer drawn");
    let early = rt.presented("toast/2/spent").expect("drawn").0[0];
    rt.frame(1.5);
    let later = rt.presented("toast/2/spent").expect("drawn").0[0];
    assert!(early > line[0] + line[2] * 0.8 && later < early, "the line runs out: {early} then {later} over {line:?}");
    rt.frame(3.5);
    rt.frame(0.016);
    assert_eq!(rt.state.toasts.items().len(), 1, "the plain toast ran out first");
    rt.update(|s, tx| {
        for title in ["a", "b", "c"] {
            s.toasts.push(ToastSpec { title: title.into(), ..ToastSpec::default() }, tx);
        }
    });
    assert_eq!(rt.state.toasts.items().len(), Toasts::MAX);
    rt.frame(0.016);
    click(&mut rt, "open-dialog");
    assert!(rt.state.dialog, "the toast region lets presses through");
}

#[test]
fn a_hover_card_follows_the_pointer() {
    let mut rt = runtime();
    let (x, y) = rt.find("handle").expect("drawn");
    rt.pointer_move(x, y);
    rt.frame(0.016);
    rt.frame(0.3);
    assert!(rt.state.card);
    assert!(rt.presented("who-card").is_some());
    rt.pointer_move(790.0, 590.0);
    rt.frame(0.016);
    assert!(!rt.state.card);
}
