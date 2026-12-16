//! The sketches above each choice card (`ChatDisplayChoices.tsx`): bars, sample avatars and tiny rows that show what
//! a Chat list layout, reasoning or tool-call display looks like before it's picked.

use rune::{Color, El, Icon, col, el, row, text};

use crate::icons;
use crate::theme::Look;
use crate::theme::colors::{SAMPLE_AVATARS, color};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{REGULAR, TEXT_10, weight};

/// Which sketch a card draws.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Preview {
    OneList,
    TitleFirst,
    Grouped,
    Tree,
    Folded,
    Expanded,
    Compact,
    Full,
}

/// The inset box a card opens with: `h-[112px] gap-2 p-3 rounded-control bg-inset`, its sketch clipped inside.
pub fn frame(look: Look, preview: Preview) -> El {
    let body = col().w_full().h(112.0).padding(12.0).gap(8.0).radius(RADIUS_CONTROL).fill(look.t.inset).clip_rounded(RADIUS_CONTROL);
    let body = body.a11y_hidden();
    match preview {
        Preview::OneList => body.children((0..3).map(|i| one_list_row(look, i))),
        Preview::TitleFirst => body.children((0..3).map(|i| title_first_row(look, i))),
        Preview::Grouped => body.child(grouped(look)),
        Preview::Tree => body.child(tree(look)),
        Preview::Folded => answer(look, body.child(line(look, &icons::AI_BRAIN_01, "Thought for 12s", Some(&icons::ARROW_RIGHT_01))), 4),
        Preview::Expanded => {
            answer(look, body.child(line(look, &icons::AI_BRAIN_01, "Thinking", Some(&icons::ARROW_DOWN_01))).child(thinking(look)), 2)
        }
        Preview::Compact => answer(look, body.child(line(look, &icons::WRENCH_01, "Read 4 files, ran 2", Some(&icons::ARROW_RIGHT_01))), 4),
        Preview::Full => answer(
            look,
            body.child(line(look, &icons::FILE_01, "Read chat.tsx", None))
                .child(line(look, &icons::SEARCH_01, "Searched", None))
                .child(line(look, &icons::COMMAND_LINE, "Ran npm test", None)),
            2,
        ),
    }
}

const ROWS: [(f32, f32, f32); 3] = [(0.34, 0.85, 0.62), (0.28, 0.74, 0.54), (0.24, 0.90, 0.50)];
const ANSWER: [f32; 3] = [0.96, 0.84, 0.90];

fn bar(look: Look, width: f32, soft: bool, thin: bool) -> El {
    let h = if thin { 4.0 } else { 6.0 };
    el().w_frac(width).h(h).radius(h / 2.0).fill(if soft { look.t.line } else { look.t.line_strong })
}

fn avatar(index: usize, size: f32) -> El {
    el().size(size, size).radius(RADIUS_INLINE.min(size / 2.0)).fill(color(SAMPLE_AVATARS[index]))
}

fn dot(fill: Color, size: f32) -> El {
    el().size(size, size).radius(size / 2.0).fill(fill)
}

fn one_list_row(look: Look, i: usize) -> El {
    let (project, title, meta) = ROWS[i];
    col()
        .w_full()
        .gap(3.0)
        .pb(4.0)
        .child(row().w_full().gap(4.0).center_y().child(avatar(i, 5.0)).child(bar(look, project, true, true)))
        .child(bar(look, title, false, false))
        .child(bar(look, meta, true, true))
}

fn title_first_row(look: Look, i: usize) -> El {
    let t = look.t;
    let (project, title, _) = ROWS[i];
    let state = [t.orange, t.line_strong, t.green][i];
    col()
        .w_full()
        .gap(3.0)
        .pb(4.0)
        .child(row().w_full().gap(8.0).center_y().justify_between().child(bar(look, title, false, false)).child(dot(state, 6.0)))
        .child(
            row()
                .w_full()
                .gap(4.0)
                .center_y()
                .child(avatar(i, 5.0))
                .child(bar(look, project, true, true))
                .child(el().grow(1.0))
                .children((i != 1).then(|| el().size(12.0, 4.0).radius(2.0).fill(t.green))),
        )
}

fn group_header(look: Look, i: usize, width: f32) -> El {
    row().w_full().gap(6.0).center_y().child(avatar(i, 8.0)).child(bar(look, width, false, false))
}

fn group_chat(look: Look, title: f32, meta: f32) -> El {
    col().w_full().gap(3.0).pl(14.0).child(bar(look, title, true, false)).child(bar(look, meta, true, true))
}

fn grouped(look: Look) -> El {
    col()
        .w_full()
        .gap(5.0)
        .child(group_header(look, 0, 0.40))
        .child(group_chat(look, 0.72, 0.44))
        .child(group_chat(look, 0.62, 0.38))
        .child(group_header(look, 1, 0.34))
        .child(group_chat(look, 0.68, 0.36))
        .child(group_header(look, 2, 0.30))
}

fn tree(look: Look) -> El {
    col()
        .w_full()
        .gap(5.0)
        .child(group_header(look, 0, 0.36))
        .child(col().w_full().pl(10.0).child(group_header(look, 1, 0.42)))
        .child(row().w_full().gap(6.0).center_y().pl(20.0).child(dot(look.t.green, 4.0)).child(bar(look, 0.28, true, true)))
        .child(col().w_full().pl(12.0).child(group_chat(look, 0.62, 0.34)))
        .child(col().w_full().pl(10.0).child(group_header(look, 2, 0.36)))
}

fn line(look: Look, icon: &'static Icon, label: &str, chevron: Option<&'static Icon>) -> El {
    let ink = look.t.ink3;
    row()
        .gap(6.0)
        .center_y()
        .child(rune::icon(icon, 11.0).color(ink))
        .child(text(label).font(look.ui(weight(TEXT_10, REGULAR).lh(12.0))).color(ink).nowrap().truncate())
        .children(chevron.map(|c| rune::icon(c, 10.0).color(ink)))
}

fn thinking(look: Look) -> El {
    row().w_full().gap(6.0).pl(4.0).items_stretch().child(el().w(2.0).radius(1.0).fill(look.t.line_strong)).child(
        col()
            .grow(1.0)
            .min_w(0.0)
            .gap(5.0)
            .py(2.0)
            .child(bar(look, 0.92, true, true))
            .child(bar(look, 0.80, true, true))
            .child(bar(look, 0.60, true, true)),
    )
}

fn answer(look: Look, body: El, lines: usize) -> El {
    body.children(ANSWER[..lines - 1].iter().map(|w| bar(look, *w, false, false))).child(bar(look, 0.56, false, false))
}
