//! The user's message: `PromptText.tsx`. Mentions of skills, files, Chats, computers and images show as chips in
//! the text (`PromptChip`), drawn as Rune pills so the message stays one selectable run that copies as it reads.

use std::ops::Range;

use rune::{El, PillStyle, text};

use crate::icons;
use crate::logic::files::file_link::file_link_name;
use crate::logic::prompts::parts::{Images, PromptPart, PromptPartsOptions, image_label, prompt_parts, skill_label};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;

/// `px-1.5` on a chip.
const CHIP_PAD: f32 = 6.0;
/// The skills a prompt can name in the fixture's Project.
pub const SKILLS: &[&str] = &["review-pr", "code-review", "simplify", "milagre:design"];

/// What a chip names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Chip {
    Skill,
    File,
    Chat,
    Computer,
    Image,
}

/// The text a message draws and where its chips sit in it.
pub fn layout(prompt: &str, images: usize) -> (String, Vec<(Range<usize>, Chip)>) {
    let yes = |_: &str| true;
    let any_chat = |_: u64| true;
    let options = PromptPartsOptions { skills: SKILLS, files: &yes, images: Images::Count(images), chats: &any_chat, computers: &yes };
    let mut out = String::with_capacity(prompt.len());
    let mut chips = Vec::new();
    for part in prompt_parts(prompt, &options) {
        let (label, chip) = match part {
            PromptPart::Text { text } => {
                out.push_str(&text);
                continue;
            }
            PromptPart::Skill { name, .. } => (skill_label(&name), Chip::Skill),
            PromptPart::File { path, .. } => (file_link_name(&path).to_string(), Chip::File),
            PromptPart::Chat { .. } => ("Chat".to_string(), Chip::Chat),
            PromptPart::Computer { name, .. } => (name, Chip::Computer),
            PromptPart::Image { index, .. } => (image_label(index), Chip::Image),
        };
        let start = out.len();
        out.push_str(&label);
        chips.push((start..out.len(), chip));
    }
    (out, chips)
}

/// A chip's look: a skill in the accent, everything else on `hover` with a `line_strong` ring.
fn style(look: Look, chip: Chip) -> PillStyle {
    let t = look.t;
    let base = PillStyle::new().radius(RADIUS_CHIP).pad_x(CHIP_PAD);
    match chip {
        Chip::Skill => base.bg(t.accent_tint).fg(t.accent_ink).ring(t.accent.alpha(0.4), 1.0).icon(&icons::MAGIC_WAND_01),
        other => {
            let icon = match other {
                Chip::File => &icons::FILE_01,
                Chip::Chat => &icons::BUBBLE_CHAT,
                Chip::Computer => &icons::COMPUTER,
                _ => &icons::IMAGE_01,
            };
            base.bg(t.hover).fg(t.ink).ring(t.line_strong, 1.0).icon(icon)
        }
    }
}

/// The user's message as selectable text with its chips.
pub fn prompt(look: Look, key: &str, body: &str) -> El {
    let (shown, chips) = layout(body, 0);
    text(shown)
        .key(key.to_string())
        .font(look.ap.chat())
        .color(look.t.ink)
        .wrap()
        .selectable(true)
        .pills(chips.into_iter().map(|(range, chip)| (range, style(look, chip))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mentions_become_chips_named_as_prompt_text_names_them() {
        let (shown, chips) = layout("/review-pr look at @src/app/main.rs please", 0);
        assert_eq!(shown, "Review Pr look at main.rs please");
        assert_eq!(chips.iter().map(|(range, chip)| (&shown[range.clone()], *chip)).collect::<Vec<_>>(), [
            ("Review Pr", Chip::Skill),
            ("main.rs", Chip::File)
        ]);
    }
}
