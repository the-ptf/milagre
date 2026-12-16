//! `ScrollArea`: a vertical scroller with rune-kit's overlay scroll bar (transparent at rest, shown while hovered
//! or scrolling, as on macOS) and an optional fade where content runs under an edge.

use rune::{El, ScrollPos, ScrollSpec, col};

use crate::theme::{Look, kit};

/// `content` scrolling inside a column keyed `key`; size the returned element as the scroller should be.
/// `fade` is the width of the edge fade, 0 for none.
pub fn scroll_area(look: Look, key: &str, content: El, fade: f32) -> El {
    scroll_area_with(look, key, content, fade, ScrollSpec::default())
}

pub(crate) fn scroll_area_with(look: Look, key: &str, content: El, fade: f32, spec: ScrollSpec) -> El {
    rune_kit::scroll_bar(&kit(look), &format!("{key}-area"), key, viewport(content, fade, spec)).min_h(0.0)
}

/// [`scroll_area`] calling `on_offset` wherever it's scrolled to, and whenever it or its content resizes.
pub fn scroll_area_watched(look: Look, key: &str, content: El, fade: f32, on_offset: impl Fn(ScrollPos) + 'static) -> El {
    let viewport = viewport(content, fade, ScrollSpec::default()).on_scroll_offset(on_offset);
    rune_kit::scroll_bar(&kit(look), &format!("{key}-area"), key, viewport).min_h(0.0)
}

fn viewport(content: El, fade: f32, spec: ScrollSpec) -> El {
    let viewport = col().scroll(spec).w_full().grow(1.0).min_h(0.0).child(content);
    if fade > 0.0 { viewport.scroll_edge_fade(fade) } else { viewport }
}

#[cfg(test)]
mod tests {
    use crate::test_support::light_look as look;
    use rune::{Env, Runtime, el};

    use super::*;

    #[test]
    fn a_long_list_scrolls_inside_its_height() {
        let view = |_: &(), _: &mut rune::Cx<()>| {
            let rows = (0..40).fold(col(), |c, i| c.child(el().key(format!("row{i}")).h(28.0).w_full()));
            col().child(scroll_area(look(), "list", rows, 12.0).h(200.0).w(240.0))
        };
        let mut rt = Runtime::new((), view, (300.0, 400.0), Env::new(false, 2.0));
        rt.frame(0.0);
        let (area, _) = rt.presented("list-area").expect("drawn");
        assert_eq!(area[3], 200.0);
        assert!(rt.presented("row0").is_some());
    }
}
