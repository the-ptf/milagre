//! `AgentFaces`: the Agents pill's overlapping faces and the panel's 28 px face with its corner mark. A subagent is
//! round on `field`, an advisor outlined on `surface`, a Subchat a rounded square; inside sits the provider's logo.

use rune::{El, el};

use super::agents::{AgentEntry, AgentKind};
use crate::app::State;
use crate::data::Provider;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::workspace::chat::transcript::SubchatTone;

/// The collapsed pill's faces: 18 px, `-ml-1.5` apart, at most three.
const PILL_FACE: f32 = 18.0;
const PILL_STEP: f32 = 12.0;
const PILL_MAX: usize = 3;
/// A panel row's face.
pub const ROW_FACE: f32 = 28.0;
const MARK: f32 = 14.0;
const MARK_DOT: f32 = 10.0;

fn logo(provider: Provider) -> &'static rune::Icon {
    match provider {
        Provider::Claude => &icons::LOGO_CLAUDE,
        Provider::Codex => &icons::LOGO_CODEX,
        Provider::Antigravity => &icons::LOGO_ANTIGRAVITY,
        Provider::Kiro => &icons::LOGO_KIRO,
    }
}

fn chat_provider(s: &State) -> Provider {
    s.model.chat.thread.chat.as_ref().map_or(Provider::Claude, crate::data::Chat::provider)
}

/// One face, `size` square.
pub fn face(s: &State, look: Look, entry: &AgentEntry, size: f32, ring: bool) -> El {
    let t = look.t;
    let radius = if entry.kind == AgentKind::Subchat { size * 0.29 } else { size / 2.0 };
    let mut base = el().size(size, size).center().radius(radius).a11y_hidden();
    base = match entry.kind {
        AgentKind::Advisor => base.fill(t.surface).border(1.0, t.line_strong),
        _ => base.fill(t.field),
    };
    if ring {
        let edge = if entry.tone == SubchatTone::NeedsYou { t.orange } else { t.surface };
        base = base.box_shadow(rune::Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 2.0, color: edge, inset: false });
    }
    base.child(rune::icon(logo(entry.provider.unwrap_or_else(|| chat_provider(s))), size * 0.58))
}

/// The pill's faces: what is still live, loudest first; none once everything ended.
pub fn pill_faces(s: &State, look: Look, entries: &[AgentEntry]) -> Option<El> {
    let live: Vec<&AgentEntry> = entries.iter().filter(|entry| entry.live()).take(PILL_MAX).collect();
    if live.is_empty() {
        return None;
    }
    let width = PILL_FACE + (live.len() - 1) as f32 * PILL_STEP;
    Some(
        el().key("pills/agents/faces")
            .size(width, PILL_FACE)
            .a11y_hidden()
            .children(live.iter().enumerate().map(|(i, entry)| face(s, look, entry, PILL_FACE, true).absolute(i as f32 * PILL_STEP, 0.0))),
    )
}

/// A panel row's face with its corner mark: a spinner while running, an orange dot when it needs you, a red one
/// when it failed, a green tick when done.
pub fn row_face(s: &State, look: Look, entry: &AgentEntry) -> El {
    let t = look.t;
    let mark = match entry.tone {
        SubchatTone::Working => crate::ui::spinner(t, MARK_DOT),
        SubchatTone::NeedsYou => el().size(MARK_DOT, MARK_DOT).radius(MARK_DOT / 2.0).fill(t.orange),
        SubchatTone::Failed => el().size(MARK_DOT, MARK_DOT).radius(MARK_DOT / 2.0).fill(t.red),
        SubchatTone::Done => el()
            .size(MARK_DOT, MARK_DOT)
            .radius(MARK_DOT / 2.0)
            .fill(t.green)
            .center()
            .child(icons::glyph(&icons::TICK_02, IconSize::S12, t.surface).size(8.0, 8.0)),
    };
    let corner = el()
        .size(MARK, MARK)
        .radius(MARK / 2.0)
        .fill(t.surface)
        .center()
        .child(mark)
        .absolute(ROW_FACE - MARK + 4.0, ROW_FACE - MARK + 4.0);
    el().size(ROW_FACE, ROW_FACE).a11y_hidden().child(face(s, look, entry, ROW_FACE, false)).child(corner)
}
