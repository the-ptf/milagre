//! Mermaid diagrams (WP-38): `MermaidBlock.tsx` and `packages/shared/src/diagram.ts` around rune-mermaid's card.
//! The kit draws the diagram; this is the block around it: what the diagram is, a Diagram / Source switch, Copy,
//! and the reason when Pele (here rune-mermaid) cannot draw it.

use rune::{El, row, text};

use super::code::{self, CODE_PAD_X, copy_button, header, label, shell};
use crate::app::State;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, weight};

/// `pl-2.5 pr-1` on the diagram's header.
const HEADER_PAD: [f32; 2] = [10.0, 4.0];
/// `px-3 py-3` around the picture.
pub const DIAGRAM_PAD: f32 = 12.0;

/// `LABELS` in `shared/diagram.ts`: what a diagram is, in words, by the type Pele detects.
const LABELS: &[(&str, &str)] = &[
    ("flowchart", "Flowchart"),
    ("graph", "Flowchart"),
    ("sequence", "Sequence diagram"),
    ("class", "Class diagram"),
    ("classDiagram", "Class diagram"),
    ("state", "State diagram"),
    ("stateDiagram", "State diagram"),
    ("er", "Entity relationship diagram"),
    ("erDiagram", "Entity relationship diagram"),
    ("gantt", "Gantt chart"),
    ("pie", "Pie chart"),
    ("mindmap", "Mind map"),
    ("timeline", "Timeline"),
    ("gitGraph", "Git graph"),
    ("journey", "User journey"),
    ("quadrantChart", "Quadrant chart"),
    ("xychart", "Chart"),
    ("sankey", "Sankey diagram"),
    ("block", "Block diagram"),
    ("packet", "Packet diagram"),
    ("architecture", "Architecture diagram"),
    ("kanban", "Kanban board"),
    ("radar", "Radar chart"),
    ("treemap", "Treemap"),
    ("requirement", "Requirement diagram"),
    ("c4", "C4 diagram"),
    ("zenuml", "Sequence diagram"),
];

/// `diagramLabel`: "Diagram" for a type it does not know; `-v2` and `-beta` endings are ignored.
pub fn diagram_label(kind: Option<&str>) -> &'static str {
    let Some(kind) = kind.filter(|kind| !kind.is_empty()) else { return "Diagram" };
    let find = |name: &str| LABELS.iter().find(|(key, _)| *key == name).map(|(_, label)| *label);
    find(kind).or_else(|| find(strip_version(kind))).unwrap_or("Diagram")
}

/// `type.replace(/-?(?:v\d+|beta)$/i, "")`.
fn strip_version(kind: &str) -> &str {
    let lower = kind.to_ascii_lowercase();
    let cut = if let Some(rest) = lower.strip_suffix("beta") {
        rest.len()
    } else if let Some(at) = lower.rfind('v').filter(|at| *at + 1 < lower.len() && lower[*at + 1..].bytes().all(|b| b.is_ascii_digit())) {
        at
    } else {
        return kind;
    };
    kind[..cut].strip_suffix('-').unwrap_or(&kind[..cut])
}

/// What Pele's `detectType` says for a diagram's text: the first word of the first line that is not blank, a
/// comment (`%%`) or front matter. `sequenceDiagram` is `sequence`.
pub fn detect_type(code: &str) -> Option<String> {
    let mut in_front_matter = false;
    for (ix, line) in code.lines().enumerate() {
        let line = line.trim();
        if ix == 0 && line == "---" {
            in_front_matter = true;
            continue;
        }
        if in_front_matter {
            in_front_matter = line != "---";
            continue;
        }
        if line.is_empty() || line.starts_with("%%") {
            continue;
        }
        let word: String = line.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
        let word = if word == "sequenceDiagram" { "sequence".to_string() } else { word };
        return (!word.is_empty()).then_some(word);
    }
    None
}

/// One tab of the Diagram / Source switch (`rounded-chip px-2 py-0.5 text-11 font-medium`).
fn tab(look: Look, key: &str, name: &str, on: bool, show_source: bool, id: &str) -> El {
    let t = look.t;
    let (fill, ink) = if on { (if look.dark() { t.hover2 } else { t.surface }, t.ink) } else { (rune::Color::TRANSPARENT, t.ink2) };
    let id = id.to_string();
    row()
        .key(format!("{key}/{}", name.to_lowercase()))
        .px(8.0)
        .py(2.0)
        .radius(RADIUS_CHIP)
        .fill(fill)
        .role("button")
        .label(name)
        .child(text(name).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink))
        .on_press(move |s: &mut State| s.markdown.show_source(&id, show_source))
}

/// The header of a diagram block: what it is, the switch, and Copy.
fn diagram_header(look: Look, key: &str, source: &str, showing_source: bool, copied: bool, id: &str) -> El {
    let switch = row()
        .key(format!("{key}/show"))
        .items_center()
        .gap(2.0)
        .padding(2.0)
        .radius(crate::theme::metrics::RADIUS_CONTROL)
        .fill(look.t.field)
        .role("group")
        .label("Show")
        .child(tab(look, key, "Diagram", !showing_source, false, id))
        .child(tab(look, key, "Source", showing_source, true, id));
    let kind = diagram_label(detect_type(source).as_deref());
    header(look, key, HEADER_PAD).child(label(look, key, kind, false).grow(1.0)).child(switch).child(copy_button(
        look,
        key,
        source,
        copied,
        "Copy diagram source",
    ))
}

/// A diagram that drew: the header over the kit's picture, padded as `px-3 py-3`.
pub fn drawn(look: Look, key: &str, id: &str, source: &str, copied: bool, card: El) -> El {
    shell(look, key).child(diagram_header(look, key, source, false, copied, id)).child(row().w_full().padding(DIAGRAM_PAD).child(card))
}

/// A diagram showing its source: on request, or with why it did not draw over it.
pub fn source_view(look: Look, key: &str, id: &str, source: &str, error: Option<&str>, copied: bool, card: El) -> El {
    let mut block = shell(look, key).child(diagram_header(look, key, source, error.is_none(), copied, id));
    if let Some(error) = error {
        let reason = text(format!("The diagram didn't draw: {error}"))
            .key(format!("{key}/error"))
            .font(look.ui(weight(TEXT_12, crate::theme::typography::REGULAR)))
            .color(look.t.red_ink)
            .wrap()
            .selectable(true);
        block = block.child(row().w_full().px(CODE_PAD_X).pt(8.0).child(reason));
    }
    block.child(card)
}

/// The block still being written: a code block labelled `mermaid` until its fence closes.
pub fn live(look: Look, key: &str, source: &str, copied: bool, card: El) -> El {
    code::code_block(look, key, "mermaid", source, copied, card)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_follow_diagram_ts() {
        for (kind, label) in [
            ("flowchart", "Flowchart"),
            ("graph", "Flowchart"),
            ("sequence", "Sequence diagram"),
            ("stateDiagram-v2", "State diagram"),
            ("erDiagram", "Entity relationship diagram"),
            ("xychart-beta", "Chart"),
            ("block-beta", "Block diagram"),
            ("gitGraph", "Git graph"),
            ("quadrantChart", "Quadrant chart"),
            ("pie", "Pie chart"),
            ("mystery", "Diagram"),
        ] {
            assert_eq!(diagram_label(Some(kind)), label, "{kind}");
        }
        assert_eq!(diagram_label(None), "Diagram");
        assert_eq!(diagram_label(Some("")), "Diagram");
    }

    #[test]
    fn the_type_is_the_first_word_after_comments_and_front_matter() {
        assert_eq!(detect_type("flowchart LR\n A-->B").as_deref(), Some("flowchart"));
        assert_eq!(detect_type("%% note\n\n  graph TD\n A-->B").as_deref(), Some("graph"));
        assert_eq!(detect_type("---\ntitle: x\n---\nsequenceDiagram\n A->>B: hi").as_deref(), Some("sequence"));
        assert_eq!(detect_type("stateDiagram-v2\n [*] --> A").as_deref(), Some("stateDiagram-v2"));
        assert_eq!(detect_type("   \n"), None);
    }
}
