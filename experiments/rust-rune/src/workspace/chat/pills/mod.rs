//! The pill row over the composer (WP-27), left to right: a PR's action ("Resolve conflicts", or "Merge #N"), its
//! review comments, Tasks with the plan, Simulators with the Chat's attached devices, the Agents pill with the Chat's Subchats, subagents and advisors (stop one,
//! Stop all, start a Subchat or ask an advisor), and Go to bottom. Each pill opens its panel above the row; the Undo
//! panel opens from the composer. Sources: `ChatComposer.tsx`, `primitives/StatusPill.tsx`, `agents/TaskTrack.tsx`,
//! `agents/SubagentTrack.tsx`, `composer/JumpToBottomPill.tsx` in `apps/desktop/app/src/components/`, and
//! `packages/shared/src/agents-pill.ts`.

mod agents;
mod faces;
mod panels;

#[cfg(test)]
mod tests;

use rune::{El, Shadow, TextEdit, Tx, el, row, text};

use crate::app::State;
use crate::data::Checkpoint;
use crate::icons::{self, IconSize};
use crate::logic::plan::{current_phase, task_counts};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_SM;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, weight};
use crate::ui::chip::PillTone;
use crate::workspace::panel::changes::load::Read;

pub use agents::{AgentEntry, AgentKind, agents, agents_label, agents_spoken};

/// The pill row's height and the space under it (`h-7`, `mb-3`).
pub const ROW_HEIGHT: f32 = CONTROL_SM;
pub const ROW_GAP: f32 = 12.0;

/// A pill's panel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Panel {
    Tasks,
    Agents,
    Undo,
}

/// What the + of the Agents panel starts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StartMode {
    Subchat,
    Advisor,
}

/// The pills' state.
#[derive(Default)]
pub struct PillsState {
    pub open: Option<Panel>,
    /// The + menu of the Agents panel, open.
    pub start_menu: bool,
    pub start: Option<StartMode>,
    pub draft: TextEdit,
    /// A subagent that can only stop with the Chat's turn, by title: the confirm shows.
    pub confirm_stop: Option<String>,
    /// The Chat's undo points, once read.
    pub checkpoints: Option<Vec<Checkpoint>>,
    /// Open review threads on the Chat's PRs, once read.
    pub review: Option<u32>,
    /// The Chat the undo points and review threads belong to.
    pub read_for: String,
    pub checkpoint_read: Read<Vec<Checkpoint>>,
    pub review_read: Read<u32>,
    /// Parent tasks folded in the Tasks panel, by id.
    pub folded: std::collections::BTreeSet<String>,
    /// The panel a press outside it just closed, and when: the press's release on its own pill leaves it closed.
    pub dismissed: Option<(Panel, f64)>,
}

/// How long after a press outside closed a panel its own pill's release still counts as that press.
const DISMISS_WINDOW: f64 = 1.0;

fn tone_colors(look: Look, tone: PillTone) -> (rune::Color, rune::Color, rune::Color) {
    let t = look.t;
    match tone {
        PillTone::Ink => (t.ink2, t.surface, t.line),
        PillTone::Orange => (t.orange_ink, t.orange, t.orange.alpha(0.25)),
        PillTone::Green => (t.green_ink, t.green, t.green.alpha(0.25)),
        PillTone::Red => (t.red_ink, t.red, t.red.alpha(0.25)),
    }
}

/// `.status-pill`: the glass behind a pill, tinted 9% by its tone at 68%, ringed in the tone at 25%.
fn glass(look: Look, base: El, tone: PillTone) -> El {
    let t = look.t;
    let (_, tint, ring) = tone_colors(look, tone);
    let fill = t.surface.mix(tint, 0.09);
    let (highlight, drop) = if t.is_dark() {
        (rune::Color::WHITE.alpha(0.08), rune::Color::BLACK.alpha(0.24))
    } else {
        (rune::Color::WHITE.alpha(0.55), rune::Color::BLACK.alpha(0.05))
    };
    base.fill(fill)
        .hover(t.hover)
        .box_shadow(Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color: ring, inset: false })
        .box_shadow(Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: highlight, inset: true })
        .box_shadow(Shadow { x: 0.0, y: 1.0, blur: 2.0, spread: 0.0, color: drop, inset: false })
}

/// The least a pill whose label gives way keeps: its padding, its faces and the start of its label.
const SHRUNK_PILL: f32 = 72.0;

/// What a pill shows besides its label, and whether its label gives way (ending in …) when the row runs out of room.
#[derive(Default)]
struct Parts {
    leading: Option<El>,
    icon: Option<&'static rune::Icon>,
    medium: bool,
    shrinks: bool,
}

/// `StatusPill`: `h-7 gap-1.5 px-2.5 text-12 rounded-full`, `leading`, then a 12 px icon, then the label.
fn status_pill(look: Look, key: &str, tone: PillTone, parts: Parts, label: &str) -> El {
    let (ink, _, _) = tone_colors(look, tone);
    let font = look.ui(weight(TEXT_12, if parts.medium { MEDIUM } else { REGULAR }));
    let base = row()
        .key(key.to_owned())
        .h(ROW_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label(label.to_owned())
        .children(parts.leading)
        .children(parts.icon.map(|icon| icons::glyph(icon, IconSize::S12, ink)))
        .children((!label.is_empty()).then(|| {
            let words = text(label.to_owned()).font(font).color(ink).nowrap();
            if parts.shrinks { words.truncate().shrink() } else { words }
        }));
    glass(look, if parts.shrinks { base.min_w(SHRUNK_PILL).shrink() } else { base }, tone)
}

fn flip(s: &mut State, panel: Panel) {
    let pills = &mut s.chat_column.pills;
    pills.open = if pills.open == Some(panel) { None } else { Some(panel) };
    pills.start_menu = false;
    pills.start = None;
    pills.dismissed = None;
}

fn toggle(panel: Panel) -> impl Fn(&mut State, &mut Tx) + 'static {
    move |s: &mut State, tx: &mut Tx| {
        if let Some((closed, at)) = s.chat_column.pills.dismissed.take()
            && closed == panel
            && tx.clock() - at < DISMISS_WINDOW
        {
            return;
        }
        flip(s, panel);
    }
}

/// The Undo panel, from the composer (Esc Esc): opens it, or closes it when open.
pub fn toggle_undo(s: &mut State) {
    flip(s, Panel::Undo);
}

/// Closes the open panel (`PillMorph`'s dismiss).
pub fn close(s: &mut State) -> bool {
    let pills = &mut s.chat_column.pills;
    pills.start_menu = false;
    pills.start = None;
    pills.open.take().is_some()
}

/// Escape closes the stop confirm, else the open panel, unless a menu, Settings or the palette hears it first.
pub fn escape(s: &mut State, key: &rune::KeyEvent) -> bool {
    if key.key != rune::Key::Escape || s.surfaces.any_open() || s.settings.open || s.palette.open {
        return false;
    }
    let pills = &mut s.chat_column.pills;
    if pills.confirm_stop.take().is_some() {
        return true;
    }
    if pills.start_menu {
        pills.start_menu = false;
        return true;
    }
    close(s)
}

/// A press outside the open panel closes it, and still reaches what it pressed.
pub fn press_outside(s: &mut State, p: rune::PointerEvent, tx: &mut Tx) {
    if p.x >= 0.0 && p.y >= 0.0 && p.x <= p.w && p.y <= p.h {
        return;
    }
    if let Some(panel) = s.chat_column.pills.open {
        close(s);
        s.chat_column.pills.dismissed = Some((panel, tx.clock()));
    }
}

fn pr_panel_shown(s: &State) -> bool {
    crate::workspace::panel::changes::pr_shown(s)
}

fn open_pr_panel(s: &mut State) {
    crate::workspace::panel::changes::show_pr(s);
}

/// `mergePill`: "Merge #N" on an open PR that's ready, while its panel is closed.
fn merge_pill(s: &State) -> Option<u32> {
    let pr = s.model.composer.pull_requests.first()?;
    (pr.state == crate::logic::prs::blockers::PrState::Open && pr.ready_to_merge && !pr_panel_shown(s)).then(|| pr.number.unwrap_or(0))
}

/// `pullRequestAction`: the composer's PR pill on the blocker left to act on, else "Merge #N".
fn pr_action_pill(s: &State, look: Look) -> Option<El> {
    if let Some(pill) = crate::workspace::chat::composer::footer::pr_pill(s, look) {
        return Some(pill);
    }
    let busy = s.model.chat.thread.run.is_some();
    let number = merge_pill(s)?;
    let parts = Parts { icon: Some(&icons::GIT_MERGE), medium: true, ..Parts::default() };
    let pill = status_pill(look, "pills/merge", PillTone::Green, parts, &format!("Merge #{number}"));
    Some(if busy { crate::ui::button::dimmed_floating(look.t, pill, ROW_HEIGHT / 2.0) } else { pill.on_press(open_pr_panel) })
}

fn review_pill(s: &State, look: Look) -> Option<El> {
    let n = s.chat_column.pills.review.filter(|n| *n > 0 && !pr_panel_shown(s))?;
    let t = look.t;
    let words = if n == 1 { "review comment" } else { "review comments" };
    let base = row()
        .key("pills/review")
        .h(ROW_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label(format!("{n} {words}"))
        .shrink()
        .on_press(open_pr_panel)
        .child(icons::glyph(&icons::BUBBLE_CHAT, IconSize::S12, t.ink2))
        .child(text(n.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap().shrink().truncate());
    Some(glass(look, base, PillTone::Ink))
}

fn tasks_pill(s: &State, look: Look) -> Option<El> {
    let plan = s.model.info.record.as_ref().and_then(|chat| chat.plan.as_ref()).filter(|plan| !plan.is_empty())?;
    let (done, total) = task_counts(&plan.tasks);
    let phase = current_phase(plan).map_or("", |phase| phase.label());
    let (label, spoken) = if total > 0 {
        (format!("{done}/{total}"), format!("Tasks, {done} of {total} done"))
    } else {
        (phase.to_owned(), format!("Phase: {phase}"))
    };
    let open = s.chat_column.pills.open == Some(Panel::Tasks);
    Some(
        status_pill(look, "pills/tasks", PillTone::Ink, Parts { icon: Some(&icons::LIST_TODO), ..Parts::default() }, &label)
            .label(spoken)
            .help("Tasks")
            .expanded(open)
            .on_press_tx(toggle(Panel::Tasks)),
    )
}

fn agents_pill(s: &State, look: Look) -> Option<El> {
    let entries = agents(s);
    if entries.is_empty() {
        return None;
    }
    let summary = agents::agents_summary(&entries);
    let tone = match entries.first().map(|entry| entry.tone) {
        Some(crate::workspace::chat::transcript::SubchatTone::NeedsYou) => PillTone::Orange,
        Some(crate::workspace::chat::transcript::SubchatTone::Failed) => PillTone::Red,
        _ => PillTone::Ink,
    };
    let label = agents_label(&entries);
    let spoken = if summary.is_empty() { "Agents".to_owned() } else { agents_spoken(&entries) };
    let open = s.chat_column.pills.open == Some(Panel::Agents);
    let parts = Parts { leading: faces::pill_faces(s, look, &entries), shrinks: true, ..Parts::default() };
    let pill = status_pill(look, "pills/agents", tone, parts, if label.is_empty() { "Agents" } else { &label });
    Some(pill.gap(8.0).label(spoken).help("Subchats and subagents").expanded(open).on_press_tx(toggle(Panel::Agents)))
}

/// The Simulators pill (`SimulatorTrack`), while the Chat has a simulator attached.
fn simulators_pill(s: &State, look: Look) -> Option<El> {
    use crate::workspace::panel::simulator;
    let parts = Parts { icon: Some(&icons::SMARTPHONE), ..Parts::default() };
    simulator::pill(s, status_pill(look, simulator::PILL, PillTone::Ink, parts, &simulator::pill_label(s)))
}

fn bottom_pill(look: Look) -> El {
    let t = look.t;
    let base = row()
        .key("pills/bottom")
        .size(ROW_HEIGHT, ROW_HEIGHT)
        .center()
        .radius(ROW_HEIGHT / 2.0)
        .no_window_drag()
        .role("button")
        .label("Go to bottom")
        .help("Go to bottom")
        .on_press_tx(|_: &mut State, tx: &mut Tx| tx.scroll_to_bottom_instant("chat/scroll"))
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink2));
    glass(look, base, PillTone::Ink)
}

/// The pill row; empty when no pill applies. The PR pills sit at the left, the rest at the right, on the composer
/// card's edges: `.chat-gutter`'s padding wins over the row's `px-3` and the composer wrap's `p-1.5`. While the model
/// picker is open the row keeps its place but doesn't show, as main's `invisible` does.
pub fn row_view(s: &State, look: Look, column: f32) -> El {
    let left: Vec<El> = [pr_action_pill(s, look), review_pill(s, look)].into_iter().flatten().collect();
    let mut right: Vec<El> = [tasks_pill(s, look), simulators_pill(s, look), agents_pill(s, look)].into_iter().flatten().collect();
    if s.chat_column.far {
        right.push(bottom_pill(look));
    }
    if left.is_empty() && right.is_empty() {
        return el().key("pills").w_full().max_w(column);
    }
    let pills =
        row().key("pills").w_full().max_w(column).gap(8.0).mb(ROW_GAP).items_center().children(left).child(el().grow(1.0)).children(right);
    if s.surfaces.is_open(crate::workspace::chat::composer::MODEL_CHIP) { pills.opacity(0.0).a11y_hidden() } else { pills }
}

/// The open panel and the stop confirm, over the card.
pub fn overlay(s: &State, look: Look, column: f32, bottom: f32) -> Option<El> {
    panels::overlay(s, look, column, bottom)
}

/// What `read` answered, once it is not in flight: its answer, or the empty one when it failed.
fn settled<T: Clone + Default>(read: &Read<T>) -> Option<T> {
    (!read.loading()).then(|| read.ok().cloned().unwrap_or_default())
}

/// Reads the open Chat's undo points and review threads, again for each Chat the column shows. Once both have
/// settled for the Chat it leaves the column alone, so the transcript isn't built again for nothing.
pub fn poll(s: &mut State) -> bool {
    let pills = &s.chat_column.pills;
    let chat = &s.model.chat;
    if pills.read_for == chat.key
        && !pills.checkpoint_read.loading()
        && !pills.review_read.loading()
        && (pills.checkpoints.is_some() || chat.key.is_empty())
        && (pills.review.is_some() || chat.thread.scope.is_none())
    {
        return false;
    }
    let mut changed = false;
    let key = s.model.chat.key.clone();
    let pills = &mut s.chat_column.pills;
    if pills.read_for != key {
        pills.read_for = key.clone();
        pills.checkpoints = None;
        pills.review = None;
        pills.checkpoint_read = Read::default();
        pills.review_read = Read::default();
        changed = true;
    }
    changed |= pills.checkpoint_read.land() | pills.review_read.land();
    if pills.checkpoints.is_none() && !key.is_empty() {
        if pills.checkpoint_read.unread() && !pills.checkpoint_read.loading() {
            pills.checkpoint_read.start(s.source.checkpoints(key.clone()));
        }
        pills.checkpoints = settled(&pills.checkpoint_read);
        changed |= pills.checkpoints.is_some();
    }
    let thread = &s.model.chat.thread;
    if pills.review.is_none()
        && let Some(scope) = thread.scope.clone()
    {
        let open = s.model.composer.pull_requests.iter().find(|pr| pr.state == crate::data::PrState::Open).map(|pr| pr.url.clone());
        match open {
            None => pills.review = Some(0),
            Some(url) => {
                if pills.review_read.unread() && !pills.review_read.loading() {
                    pills.review_read.start(s.source.review_threads(scope, url.into()));
                }
                pills.review = settled(&pills.review_read);
            }
        }
        changed |= pills.review.is_some();
    }
    changed
}
