//! A tool row's details: the command or input and the output in code blocks, an edit's changes as a diff with line
//! numbers. Sources: `StepOutput.tsx`, `StepDiff.tsx` and `markdown/CodeBlock.tsx` in
//! `apps/desktop/app/src/components/`.

use rune::{Color, El, TextStyle, col, el, row, text};

use super::summary::{Sections, step_sections};
use crate::app::State;
use crate::data::{ChatStep, StepKind};
use crate::markdown::code;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::ui::button::{Button, Size, Variant};

/// Output longer than this many lines shows its last (a console) or first lines until the reader asks for all.
const CLIP_LINES: usize = 40;
/// A diff folds to this many rows, fading out, until "Show all".
const DIFF_ROWS: usize = 14;
const DIFF_ROW: f32 = 20.0;
const DIFF_FADE: f32 = 48.0;
const CODE_PAD: [f32; 2] = [12.0, 8.0];

/// Mono at 12 with a 1.6 line, the code blocks' body.
pub fn code_font(look: Look) -> TextStyle {
    let code = look.ap.code();
    TextStyle { size: 12.0, line_height: 12.0 * 1.6, ..code }
}

fn diff_font(look: Look) -> TextStyle {
    TextStyle { line_height: DIFF_ROW, ..code_font(look) }
}

/// `CodeBlock`: the label in mono and Copy over the code, scrolling sideways.
pub fn code_block(s: &State, look: Look, key: &str, label: &str, code_text: &str, copy: &str) -> El {
    let t = look.t;
    let body = row()
        .key(format!("{key}/body"))
        .w_full()
        .scroll_x()
        .child(text(code_text.to_owned()).font(code_font(look)).color(t.ink).nowrap().selectable(true).px(CODE_PAD[0]).py(CODE_PAD[1]));
    el().w_full().py(8.0).child(code::frame(
        look,
        key,
        label,
        code::copy_button(look, key, copy, s.markdown.is_copied(key), "Copy code"),
        body,
    ))
}

/// A unified diff's row: a hunk's lines with both line numbers, or the gap between hunks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiffRow {
    Line { old: Option<usize>, new: Option<usize>, sign: char, text: String },
    Gap,
}

fn hunk_start(header: &str) -> Option<(usize, usize)> {
    let mut parts = header.strip_prefix("@@ ")?.split_whitespace();
    let old = parts.next()?.strip_prefix('-')?.split(',').next()?.parse().ok()?;
    let new = parts.next()?.strip_prefix('+')?.split(',').next()?.parse().ok()?;
    Some((old, new))
}

/// `parsePatch`: a unified diff's rows; empty when it has no hunk.
pub fn diff_rows(patch: &str) -> Vec<DiffRow> {
    let mut rows = Vec::new();
    let (mut old, mut new, mut hunks) = (0, 0, 0);
    for line in patch.lines() {
        if let Some((o, n)) = line.starts_with("@@").then(|| hunk_start(line)).flatten() {
            if hunks > 0 {
                rows.push(DiffRow::Gap);
            }
            (old, new, hunks) = (o, n, hunks + 1);
            continue;
        }
        if hunks == 0 || line.starts_with("+++") || line.starts_with("---") || line.starts_with('\\') {
            continue;
        }
        let (sign, rest) = line.split_at(line.chars().next().map_or(0, char::len_utf8));
        let row = match sign {
            "+" => DiffRow::Line { old: None, new: Some(new), sign: '+', text: rest.to_owned() },
            "-" => DiffRow::Line { old: Some(old), new: None, sign: '−', text: rest.to_owned() },
            _ => DiffRow::Line { old: Some(old), new: Some(new), sign: ' ', text: rest.to_owned() },
        };
        match sign {
            "+" => new += 1,
            "-" => old += 1,
            _ => {
                old += 1;
                new += 1;
            }
        }
        rows.push(row);
    }
    rows
}

fn number(look: Look, n: Option<usize>, digits: usize, font: TextStyle) -> El {
    let label = n.map(|n| n.to_string()).unwrap_or_default();
    let width = digits.max(3) as f32 * font.size * 0.6;
    text(label).font(font).color(look.t.ink3).w(width).align(rune::Align::End).nowrap()
}

/// `StepDiff`: the changes with old and new line numbers, `+` and `−` in their colours, folded after 14 rows.
pub fn diff(s: &State, look: Look, key: &str, rows: &[DiffRow], copy: &str) -> El {
    let t = look.t;
    let font = diff_font(look);
    let all = s.chat_column.open_steps.contains(&format!("{key}/all"));
    let digits = rows
        .iter()
        .filter_map(|row| match row {
            DiffRow::Line { old, new, .. } => Some(old.unwrap_or(0).max(new.unwrap_or(0))),
            DiffRow::Gap => None,
        })
        .max()
        .unwrap_or(0)
        .to_string()
        .len();
    let char_w = font.size * 0.6;
    let clipped = !all && rows.len() > DIFF_ROWS;
    let shown = if clipped { &rows[..DIFF_ROWS] } else { rows };
    let lines = col().w_full().py(4.0).children(shown.iter().map(|line| match line {
        DiffRow::Gap => text("⋯").font(font).color(t.ink4).h(DIFF_ROW).pl(12.0),
        DiffRow::Line { old, new, sign, text: body } => {
            let (fill, ink) = match sign {
                '+' => (t.diff_add, t.green_ink),
                '−' => (t.diff_remove, t.red_ink),
                _ => (Color::TRANSPARENT, t.ink3),
            };
            row()
                .w_full()
                .min_h(DIFF_ROW)
                .fill(fill)
                .child(el().w(12.0))
                .child(number(look, *old, digits, font))
                .child(el().w(char_w))
                .child(number(look, *new, digits, font))
                .child(el().w(char_w * 1.5))
                .child(text(sign.to_string()).font(font).color(ink).w(char_w * 2.0))
                .child(text(body.clone()).font(font).color(t.ink).nowrap().selectable(true).pr(12.0))
        }
    }));
    let mut frame = col()
        .key(key.to_owned())
        .w_full()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.inset)
        .clip_rounded(RADIUS_CONTROL)
        .child(row().w_full().scroll_x().child(lines))
        .child(el().absolute(0.0, 4.0).w_full().justify_end().pr(4.0).child(code::copy_button(
            look,
            key,
            copy,
            s.markdown.is_copied(key),
            "Copy diff",
        )));
    if clipped {
        frame = frame.child(
            el().absolute(0.0, DIFF_ROWS as f32 * DIFF_ROW + 4.0 - DIFF_FADE)
                .w_full()
                .h(DIFF_FADE)
                .fill(t.inset)
                .clip_fade(0.0, DIFF_FADE, 0.0, 0.0),
        );
    }
    let toggle = format!("{key}/all");
    col().w_full().py(4.0).child(frame).children(clipped.then(|| {
        Button::new(format!("{key}/show-all"), format!("Show all {} lines", rows.len()))
            .variant(Variant::Quiet)
            .size(Size::Xs)
            .on_press(move |s: &mut State, _| {
                s.chat_column.open_steps.insert(toggle.clone());
            })
            .build(look)
    }))
}

/// `StepOutput`: the input in a code block when it isn't the file the title names, then the diff or the output,
/// clipped to 40 lines.
pub fn step_output(s: &State, look: Look, key: &str, step: &ChatStep) -> El {
    let Sections { input_label, input, output_label, output } = step_sections(step);
    let console = matches!(step.kind, Some(StepKind::Shell | StepKind::Setup));
    let rows = if step.kind == Some(StepKind::Edit) && !output.is_empty() { diff_rows(&output) } else { Vec::new() };
    let lines: Vec<&str> = output.trim_end_matches('\n').split('\n').collect();
    let all = s.chat_column.open_steps.contains(&format!("{key}/output/all"));
    let clipped = !all && lines.len() > CLIP_LINES;
    let shown = if !clipped {
        output.clone()
    } else if console {
        lines[lines.len() - CLIP_LINES..].join("\n")
    } else {
        lines[..CLIP_LINES].join("\n")
    };
    let input = (!input.is_empty() && step.file.as_deref() != Some(input.as_str())).then_some(input);
    let mut body = col().key(format!("{key}/output-blocks")).w_full();
    if let Some(input) = input {
        body = body.child(code_block(s, look, &format!("{key}/input"), input_label, &input, &input));
    }
    if !rows.is_empty() {
        body = body.child(diff(s, look, &format!("{key}/diff"), &rows, &output));
    } else if !output.is_empty() {
        let label = if clipped {
            format!("{output_label} · {} 40 of {} lines", if console { "last" } else { "first" }, lines.len())
        } else {
            output_label.to_owned()
        };
        body = body.child(code_block(s, look, &format!("{key}/output"), &label, &shown, &output));
    }
    if clipped && rows.is_empty() {
        let toggle = format!("{key}/output/all");
        let more = lines.len() - CLIP_LINES;
        body = body.child(
            el().pb(8.0).child(
                Button::new(format!("{key}/output/more"), format!("Show {more} {} lines", if console { "earlier" } else { "more" }))
                    .variant(Variant::Quiet)
                    .size(Size::Xs)
                    .on_press(move |s: &mut State, _| {
                        s.chat_column.open_steps.insert(toggle.clone());
                    })
                    .build(look),
            ),
        );
    }
    body
}
