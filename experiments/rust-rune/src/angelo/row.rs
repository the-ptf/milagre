//! Angelo's row at the top of the sidebar (`OrchestratorSidebarRow`): the mascot, the name, how many tasks run and a
//! "Needs you" pill, a bubble over the mascot while tasks wait. A press opens the page; a right-click offers Rename,
//! which turns the row into a field saved with `orchestrator:settings:save`. Resting on it while tasks wait opens the
//! panel beside the sidebar (`WaitingPanel`), each waiting task answered with the box's own question card; the
//! collapsed sidebar shows the mascot alone as a rail tile.
//!
//! While tasks wait the mascot gives a little shake and the bubble a hop every 2.6 s (`orchestrator-asking`,
//! `orchestrator-bubble`), drawn by the renderer's clock; Animations › Off holds them still.

use rune::{Beat, Easing, El, LoopSpec, Sequence, TextEdit, Transition, Tx, col, el, row, text};
use rune_kit::{Kit, MenuItem, context_menu};
use serde_json::json;

use super::tasks::{Card, board_counts};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::settings::angelo::look::mascot;
use crate::settings::keybindings::view::keycap;
use crate::theme::Look;
use crate::theme::appearance::MotionSpeed;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::motion::{SWAP, spring};
use crate::ui::spinner;
use crate::workspace::shortcut;

pub const KEY: &str = "angelo/row";
pub const RAIL: &str = "angelo/rail";
pub const RENAME: &str = "angelo/rename";
pub const MENU: &str = "angelo/menu";
pub const WAITING: &str = "angelo/waiting";
const MASCOT: f32 = 20.0;
const OPEN_DELAY: f64 = 0.16;
const CLOSE_DELAY: f64 = 0.35;
const CAUGHT_UP: f64 = 1.1;
const PANEL_WIDTH: f32 = 360.0;
const MENU_WIDTH: f32 = 160.0;
const OPEN_TIMER: &str = "angelo/waiting/open";
const CLOSE_TIMER: &str = "angelo/waiting/close";
const CAUGHT_UP_TIMER: &str = "angelo/waiting/caught-up";

const ASKING: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(1.872),
    Beat::new(2.08).rotate(-0.157_079_63),
    Beat::new(2.288).rotate(0.052_359_88),
    Beat::new(2.444),
    Beat::new(2.6),
];
const HOP: Easing = Easing::cubic(0.45, 0.0, 0.55, 1.0);
const BUBBLE: &[Beat] = &[
    Beat::new(0.0).easing(HOP),
    Beat::new(1.872).easing(HOP),
    Beat::new(2.08).translate(0.0, -2.0).scale(1.1).easing(HOP),
    Beat::new(2.288).easing(HOP),
    Beat::new(2.6).easing(HOP),
];

impl State {
    /// The row's press (`requestTaskOpen(null)` and `onShow`): the page, with no task's Chat beside it.
    pub fn angelo_row_press(&mut self, tx: &mut Tx) {
        self.angelo_close_waiting();
        self.show_angelo();
        self.angelo_close_pane();
        tx.focus(super::INPUT, false);
    }

    fn angelo_waiting_count(&self) -> usize {
        board_counts(&self.angelo_cards()).1
    }

    /// The pointer on the row or the panel: the panel opens after 160 ms while tasks wait, and stays.
    pub fn angelo_row_hover(&mut self, on: bool) {
        self.timers.cancel(CLOSE_TIMER);
        self.timers.cancel(OPEN_TIMER);
        if on && !self.angelo.waiting {
            self.timers.after(OPEN_TIMER, OPEN_DELAY, |s| {
                if s.angelo_waiting_count() > 0 && s.angelo.rename.is_none() {
                    s.angelo.waiting = true;
                }
            });
        } else if !on && self.angelo.waiting {
            self.timers.after(CLOSE_TIMER, CLOSE_DELAY, |s| {
                if !s.angelo.waiting_focus {
                    s.angelo_close_waiting();
                }
            });
        }
    }

    pub fn angelo_close_waiting(&mut self) {
        self.angelo.waiting = false;
        self.angelo.waiting_focus = false;
        for timer in [OPEN_TIMER, CLOSE_TIMER, CAUGHT_UP_TIMER] {
            self.timers.cancel(timer);
        }
    }

    /// The panel's Open task Chat (`openCard`): the page with the task's Chat beside it.
    pub fn angelo_waiting_open(&mut self, card: &Card) {
        self.angelo_close_waiting();
        self.show_angelo();
        match &card.key {
            Some(key) => self.angelo_open_task(key),
            None => self.angelo_close_pane(),
        }
    }

    pub fn angelo_rename_start(&mut self, tx: &mut Tx) {
        self.angelo.menu = None;
        self.angelo_close_waiting();
        let mut edit = TextEdit::new(self.angelo.snapshot.name.clone());
        edit.anchor = 0;
        edit.focus = edit.text.len();
        self.angelo.rename = Some(edit);
        tx.focus(RENAME, false);
    }

    /// Enter or a click away: the new name, unless it is empty or the same.
    pub fn angelo_rename_commit(&mut self) {
        let Some(edit) = self.angelo.rename.take() else { return };
        let name = edit.text.trim().to_string();
        if name.is_empty() || name == self.angelo.snapshot.name {
            return;
        }
        self.angelo.snapshot.name = name.clone();
        self.settings_request(RENAME, LOCAL, "orchestrator:settings:save", json!([{ "name": name }]), |s, _| s.angelo_read());
    }
}

/// `AppSpec::poll`'s part: "All caught up." closes the panel after 1.1 s.
pub fn poll(s: &mut State) {
    if !s.angelo.waiting {
        return;
    }
    if s.angelo_queue().card().is_some() {
        s.timers.cancel(CAUGHT_UP_TIMER);
    } else if !s.timers.pending(CAUGHT_UP_TIMER) {
        s.timers.after(CAUGHT_UP_TIMER, CAUGHT_UP, |s| s.angelo_close_waiting());
    }
}

/// The mascot, hidden while it flies, with the bubble over it while tasks wait.
fn holder(s: &State, look: Look, waiting: usize) -> El {
    let t = look.t;
    let color = &s.angelo.snapshot.color;
    let still = look.ap.motion == MotionSpeed::Off;
    let asking = waiting > 0 && !s.angelo.waiting && !still;
    let mut face = el().size(MASCOT, MASCOT).child(mascot(look, MASCOT, color));
    if asking {
        face = face.looping(LoopSpec::sequence(Sequence::new(ASKING).repeating()));
    }
    let mut holder = el()
        .key(format!("{KEY}/mascot"))
        .size(MASCOT, MASCOT)
        .opacity(if s.angelo.flight.is_some() { 0.0 } else { 1.0 })
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
            s.angelo.mascot_rect = Some(rect);
            tx.live_only();
        })
        .child(face);
    if waiting > 0 {
        let mut bubble = row()
            .h(14.0)
            .min_w(14.0)
            .px(3.0)
            .center()
            .corners([7.0, 7.0, 7.0, 2.0])
            .fill(t.orange)
            .outline(2.0, 0.0, t.page)
            .origin(0.0, 1.0)
            .child(
                text(if waiting > 1 { waiting.to_string() } else { "?".into() })
                    .font(look.ui(weight(TEXT_10, SEMIBOLD)))
                    .color(t.on_orange)
                    .nowrap(),
            );
        if asking {
            bubble = bubble.looping(LoopSpec::sequence(Sequence::new(BUBBLE).repeating()));
        }
        holder = holder.child(
            el().key(format!("{KEY}/bubble"))
                .absolute(12.0, -10.0)
                .a11y_hidden()
                .opacity(if s.angelo.waiting { 0.0 } else { 1.0 })
                .scale(if s.angelo.waiting { 0.5 } else { 1.0 })
                .child(bubble),
        );
    }
    holder
}

fn pill(look: Look, waiting: usize) -> El {
    let t = look.t;
    row()
        .key(format!("{KEY}/needs"))
        .h(20.0)
        .px(6.0)
        .center_y()
        .radius(10.0)
        .fill(t.orange_tint)
        .label(format!("{waiting} need you"))
        .child(
            text(if waiting == 1 { "Needs you".to_string() } else { format!("{waiting} waiting") })
                .font(look.ui(weight(TEXT_11, SEMIBOLD)))
                .color(t.orange_ink)
                .nowrap(),
        )
}

fn rename_field(s: &State, look: Look) -> El {
    let t = look.t;
    let Some(edit) = &s.angelo.rename else { return el() };
    row()
        .key(format!("{KEY}/renaming"))
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.hover2)
        .child(mascot(look, MASCOT, &s.angelo.snapshot.color))
        .child(
            el().key(RENAME).grow(1.0).shrink().min_w(0.0).child(
                rune_kit::TextInput::new(edit)
                    .label("Angelo's name")
                    .plain()
                    .width(None)
                    .height(20.0)
                    .text_style(look.sidebar(weight(TEXT_13, SEMIBOLD)))
                    .on_edit(|s: &mut State| {
                        let angelo = &mut *s.angelo;
                        match &mut angelo.rename {
                            Some(edit) => edit,
                            None => &mut angelo.scratch,
                        }
                    })
                    .on_submit(|s: &mut State, _| s.angelo_rename_commit())
                    .on_key(|s: &mut State, key: &rune::KeyEvent, _| {
                        if key.key == rune::Key::Escape {
                            s.angelo.rename = None;
                            return true;
                        }
                        false
                    })
                    .on_blur(|s: &mut State, _| s.angelo_rename_commit())
                    .build(&crate::theme::kit(look)),
            ),
        )
}

fn wire(button: El, s: &State) -> El {
    let button = if s.angelo.open { button.current(rune::Current::Page) } else { button };
    button
        .role("button")
        .label(s.angelo.snapshot.name.clone())
        .help(s.angelo.snapshot.name.clone())
        .help_keys(shortcut(s, Command::OpenOrchestrator))
        .no_window_drag()
        .on_press_tx(|s: &mut State, tx| s.angelo_row_press(tx))
        .on_secondary_press(|s: &mut State, at, _| {
            s.angelo_close_waiting();
            s.angelo.menu = Some(at);
        })
        .on_hover_change(|s: &mut State, on, _| s.angelo_row_hover(on))
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
            s.angelo.row_rect = Some(rect);
            tx.live_only();
        })
}

/// The row over the sidebar's list, while Angelo is on.
pub fn view(s: &State, look: Look) -> Option<El> {
    if !s.angelo_enabled() {
        return None;
    }
    let t = look.t;
    let zone = col().key(format!("{KEY}/zone")).w_full().px(6.0).py(6.0).on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
        s.angelo.row_right = rect[0] + rect[2];
        tx.live_only();
    });
    if s.angelo.rename.is_some() {
        return Some(zone.child(rename_field(s, look)));
    }
    let (running, waiting) = board_counts(&s.angelo_cards());
    let mut button = row()
        .key(KEY)
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(if s.angelo.open { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(if s.angelo.open { t.hover2 } else { t.hover })
        .press(t.hover2)
        .child(holder(s, look, waiting))
        .child(
            text(s.angelo.snapshot.name.clone())
                .font(look.sidebar(weight(TEXT_13, SEMIBOLD)))
                .color(t.ink)
                .truncate()
                .min_w(0.0)
                .shrink()
                .grow(1.0),
        );
    if running > 0 {
        button = button.child(
            row()
                .key(format!("{KEY}/running"))
                .gap(4.0)
                .center_y()
                .label(format!("{running} running"))
                .child(spinner(t, 12.0))
                .child(text(running.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
        );
    }
    if waiting > 0 {
        button = button.child(pill(look, waiting));
    }
    Some(zone.child(wire(button, s)))
}

/// The collapsed sidebar's tile: the mascot and its bubble.
pub fn rail(s: &State, look: Look) -> Option<El> {
    if !s.angelo_enabled() {
        return None;
    }
    let t = look.t;
    let waiting = board_counts(&s.angelo_cards()).1;
    let tile = el()
        .key(RAIL)
        .size(32.0, 32.0)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(if s.angelo.open { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(if s.angelo.open { t.hover2 } else { t.hover })
        .child(holder(s, look, waiting));
    Some(
        col()
            .key(format!("{RAIL}/zone"))
            .w_full()
            .items_center()
            .pt(8.0)
            .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
                s.angelo.row_right = rect[0] + rect[2];
                tx.live_only();
            })
            .child(wire(tile, s)),
    )
}

fn hints(look: Look, several: bool) -> El {
    let t = look.t;
    let hint = |keys: &[&str], words: &str| {
        let mut line = row().gap(4.0).center_y();
        for key in keys {
            line = line.child(keycap(look, key, false));
        }
        line.child(text(words.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2))
    };
    row()
        .key(format!("{WAITING}/hints"))
        .w_full()
        .mt(8.0)
        .gap(16.0)
        .justify_center()
        .children(several.then(|| hint(&["\u{2190}", "\u{2192}"], "move")))
        .child(hint(&["Esc"], "close"))
}

fn waiting_card(s: &State, look: Look, card: &Card, at: usize, count: usize) -> El {
    let t = look.t;
    let failed = card.failed();
    let mut header = row()
        .key(format!("{WAITING}/header"))
        .w_full()
        .h(20.0)
        .gap(6.0)
        .center_y()
        .child(icons::glyph(super::queue::kind_icon(card), IconSize::S14, if failed { t.red } else { t.orange }))
        .child(
            text(card.task.title.clone()).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink2).truncate().min_w(0.0).shrink().grow(1.0),
        );
    if count > 1 {
        header = header
            .child(
                text(format!("{} of {count}", at + 1))
                    .key(format!("{WAITING}/position"))
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(t.ink3),
            )
            .child(
                IconButton::new(format!("{WAITING}/previous"), &icons::ARROW_LEFT_01, "Previous")
                    .size(IconSide::S20)
                    .on_press(|s: &mut State, _| s.angelo_queue_move(-1))
                    .build(look),
            )
            .child(
                IconButton::new(format!("{WAITING}/next"), &icons::ARROW_RIGHT_01, "Next")
                    .size(IconSide::S20)
                    .on_press(|s: &mut State, _| s.angelo_queue_move(1))
                    .build(look),
            );
    }
    let project = match card.task.project.as_deref() {
        Some(path) => s.angelo_project_name(Some(path)),
        None => "No Project yet".into(),
    };
    let open = card.key.is_some().then(|| {
        let card = card.clone();
        row()
            .key(format!("{WAITING}/open"))
            .gap(2.0)
            .center_y()
            .role("link")
            .label("Open task Chat")
            .on_press(move |s: &mut State| s.angelo_waiting_open(&card))
            .child(text("Open task Chat").font(look.ui(weight(TEXT_12, REGULAR))).color(t.accent_ink).nowrap())
            .child(icons::glyph(&icons::ARROW_UP_RIGHT_01, IconSize::S12, t.accent_ink))
    });
    let error = &s.angelo.queue.error;
    col()
        .w_full()
        .gap(10.0)
        .child(header)
        .child(super::queue::body(s, look, card, WAITING))
        .children((!error.is_empty()).then(|| {
            text(error.clone())
                .key(format!("{WAITING}/error"))
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.red_ink)
                .wrap()
                .role("alert")
        }))
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .justify_between()
                .child(text(project).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().min_w(0.0).shrink())
                .children(open),
        )
}

/// The panel beside the sidebar while the pointer rests on the row and tasks wait.
fn waiting(s: &State, look: Look) -> Option<El> {
    if !s.angelo.waiting {
        return None;
    }
    let t = look.t;
    let anchor = s.angelo.row_rect?;
    let shown = s.angelo_queue();
    let card = shown.card();
    let surface = col().w_full().padding(12.0).radius(RADIUS_CARD).fill(t.surface).clip_rounded(RADIUS_CARD).child(match card {
        Some(card) => waiting_card(s, look, card, shown.at, shown.cards.len()),
        None => text("All caught up.").key(format!("{WAITING}/caught-up")).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).py(4.0),
    });
    let top = (anchor[1] - 6.0).min(s.window()[1] - 240.0).max(8.0);
    Some(
        col()
            .key(WAITING)
            .role("dialog")
            .label("Waiting on you")
            .absolute(s.angelo.row_right + 8.0, top)
            .w(PANEL_WIDTH)
            .no_window_drag()
            .origin(0.0, 0.0)
            .on_hover_change(|s: &mut State, on, _| s.angelo_row_hover(on))
            .on_focus_within_change(|s: &mut State, on, _| {
                s.angelo.waiting_focus = on;
                if !on {
                    s.angelo_row_hover(false);
                }
            })
            .child(with_shadows(surface, shadow_overlay(t)))
            .children(card.map(|_| hints(look, shown.cards.len() > 1)))
            .transition(Transition::scale(0.95).combined(Transition::opacity()))
            .token_motion(spring(SWAP, look.ap.motion)),
    )
}

fn menu(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some(at) = s.angelo.menu else { return };
    let menu = context_menu(MENU, el().key(format!("{MENU}/anchor")).size(0.0, 0.0), Some(at))
        .label(s.angelo.snapshot.name.clone())
        .min_width(MENU_WIDTH)
        .on_close(|s: &mut State| s.angelo.menu = None)
        .item(MenuItem::new("Rename").key(format!("{MENU}/rename")).on_select_tx(|s: &mut State, tx| s.angelo_rename_start(tx)));
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}

/// The row's overlays for the window's layer: its menu, the waiting panel and a flight to it.
pub fn overlays(s: &State, look: Look) -> Vec<El> {
    let mut layer = Vec::new();
    if !s.angelo_enabled() {
        return layer;
    }
    menu(s, &crate::theme::kit(look), &mut layer);
    layer.extend(waiting(s, look));
    layer
}

/// Escape closes the waiting panel; ← and → page it outside a text field.
pub fn waiting_key(s: &mut State, key: &rune::KeyEvent, tx: &mut Tx) -> bool {
    if !s.angelo.waiting || key.mods.cmd || key.mods.ctrl || key.mods.alt {
        return false;
    }
    match key.key {
        rune::Key::Escape => {
            s.angelo_close_waiting();
            true
        }
        rune::Key::Left | rune::Key::Right if !tx.text_focused() => {
            s.angelo_queue_move(if key.key == rune::Key::Right { 1 } else { -1 });
            true
        }
        _ => false,
    }
}
