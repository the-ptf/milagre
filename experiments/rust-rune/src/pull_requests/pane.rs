//! The PR beside the list (`PullRequestPane.tsx`): the Changes panel's width and card, a header with the PR's
//! number, Refresh and Close, then the PR panel's body read through the Project's folder, with the review agent's
//! line while Angelo is on and the PR is open.

use rune::{El, Tx, col, row, text};

use super::row::glyph;
use crate::app::State;
use crate::icons;
use crate::logic::prs::list::{PrRow, PrState};
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::Layer;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::changes::kit::{hairline, ic, spinner_ring, ui};

fn header(look: Look, pr: &PrRow, busy: bool) -> El {
    let t = look.t;
    let (icon, color, _) = glyph(look, pr);
    row()
        .key("pull-requests/pane/header")
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(4.0)
        .center_y()
        .child(
            row()
                .h(28.0)
                .px(10.0)
                .gap(6.0)
                .center_y()
                .radius(RADIUS_CONTROL)
                .fill(t.hover)
                .child(ic(icon, 14.0, color))
                .child(text(format!("#{}", pr.number)).font(ui(look, TEXT_12, SEMIBOLD)).color(t.ink).nowrap()),
        )
        .child(row().grow(1.0))
        .child(
            IconButton::new("pull-requests/pane/refresh", &icons::REFRESH, "Refresh the PR")
                .size(IconSide::S28)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    if busy {
                        return;
                    }
                    let (Some(cwd), Some(number)) = (s.review.pr.cwd.clone(), s.review.pr.number) else { return };
                    let source = s.source.clone();
                    s.review.pr.refresh(source.as_ref(), cwd, number);
                })
                .build(look),
        )
        .child(
            IconButton::new("pull-requests/pane/close", &icons::CANCEL_01, "Close")
                .size(IconSide::S28)
                .on_press(|s: &mut State, _: &mut Tx| s.pull_request_close())
                .build(look),
        )
}

/// `ReviewAgent`: Review for me, or Reviewing while Angelo has it.
fn review_agent(s: &State, look: Look, pr: &PrRow) -> El {
    let t = look.t;
    let reviewing = s.pull_request_reviewing(&pr.url);
    let mut line = row()
        .key("pull-requests/pane/review-agent")
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
            s.angelo_flight_source("pane", rect);
            tx.live_only();
        })
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(8.0)
        .center_y()
        .child(mascot(look, 14.0, &s.angelo.snapshot.color))
        .child(text("Review agent").font(ui(look, TEXT_12, MEDIUM)).color(t.ink2).grow(1.0));
    if reviewing {
        line = line.child(
            row()
                .gap(6.0)
                .center_y()
                .child(spinner_ring(look, 12.0, t.ink3))
                .child(text("Reviewing").font(ui(look, TEXT_12, REGULAR)).color(t.ink2)),
        );
    } else {
        let row_for_review = pr.clone();
        let reviewed = if s.pull_requests_findings().contains_key(&pr.url) { "Reviewed" } else { "Not reviewed" };
        line = line.child(text(reviewed).font(ui(look, TEXT_12, REGULAR)).color(t.ink3)).child(
            Button::new("pull-requests/pane/review-for-me", "Review for me")
                .variant(Variant::Link)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _: &mut Tx| {
                    s.angelo_flight_from("pane");
                    s.pull_request_review(&row_for_review);
                })
                .build(look),
        );
    }
    line
}

/// The pane, when a PR is picked and still listed.
pub fn view(s: &State, look: Look, pr: &PrRow, layer: &mut Layer) -> El {
    let t = look.t;
    let busy = s.review.pr.loading();
    let mut card = col()
        .key("pull-requests/pane")
        .role("complementary")
        .label("Pull request")
        .w(s.dock.saved_width(PanelKind::Changes))
        .h_full()
        .min_h(0.0)
        .radius(RADIUS_WINDOW)
        .clip_rounded(RADIUS_WINDOW)
        .fill(t.surface)
        .child(header(look, pr, busy))
        .child(hairline(look));
    if pr.projects.is_empty() {
        card = card.child(
            text(format!("None of your Projects is in {}.", pr.repo))
                .key("pull-requests/pane/no-project")
                .font(ui(look, TEXT_12, REGULAR))
                .color(t.ink3)
                .px(16.0)
                .py(12.0)
                .w_full()
                .wrap(),
        );
    } else {
        if pr.state == PrState::Open && s.angelo_enabled() {
            card = card.child(review_agent(s, look, pr)).child(hairline(look));
        }
        if pr.state == PrState::Open
            && let Some(findings) = super::findings::view(s, look)
        {
            card = card.child(findings).child(hairline(look));
        }
        card = card.child(crate::workspace::panel::pr::body(s, look, layer));
    }
    with_shadows(card, shadow_card(t))
}
