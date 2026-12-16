//! The page (`PullRequestsPage.tsx`): the toolbar (search, Sort, Filters, Computer, Refresh), the first failure,
//! skeleton rows while nothing is listed, the empty states, then one card per group with the PR panel beside the
//! list.

use rune::{El, col, el, row, text};

use super::SEARCH;
use super::menus::{self, picked_computer};
use super::row::{self as pr_row, RowLook};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons;
use crate::logic::prs::list::{Group, ListState, PrRow, PrState, group};
use crate::routines::list::{card, empty_state, inline_error, page_scroll};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::CONTROL_MD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13};
use crate::ui::field::entry;
use crate::ui::overlay::Layer;
use crate::workspace::panel::changes::kit::{ic, spinner_ring, ui};

const MAX_WIDTH: f32 = 1000.0;
const GAP: f32 = 12.0;

fn search(s: &State, look: Look) -> El {
    let t = look.t;
    let input = entry(look, &s.pull_requests.query, ui(look, TEXT_13, REGULAR), "Search pull requests, or label:bug")
        .key(SEARCH)
        .label("Search pull requests")
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.pull_requests.query);
    let pill = row()
        .key("pull-requests/search-box")
        .h(CONTROL_MD)
        .min_w(144.0)
        .grow(1.0)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .radius(CONTROL_MD / 2.0)
        .fill(t.surface)
        .child(ic(&icons::SEARCH_01, 16.0, t.ink3))
        .child(input);
    with_shadows(pill, shadow_btn(t))
}

fn refresh(s: &State, look: Look) -> El {
    let t = look.t;
    let reading = s.pull_requests_reading();
    let button = row()
        .key("pull-requests/refresh")
        .size(CONTROL_MD, CONTROL_MD)
        .center()
        .radius(CONTROL_MD / 2.0)
        .fill(t.surface)
        .hover_fill(t.hover)
        .role("button")
        .label("Refresh")
        .help("Refresh")
        .on_press(|s: &mut State| s.pull_requests_refresh(true))
        .child(if reading { spinner_ring(look, 16.0, t.ink2) } else { ic(&icons::REFRESH, 16.0, t.ink2) });
    with_shadows(button, shadow_btn(t))
}

fn toolbar(s: &State, look: Look, layer: &mut Layer) -> El {
    row()
        .key("pull-requests/toolbar")
        .w_full()
        .pt(8.0)
        .gap(8.0)
        .center_y()
        .child(search(s, look))
        .child(menus::sort(s, look, layer))
        .child(menus::filters(s, look, layer))
        .children(menus::computer(s, look, layer))
        .child(refresh(s, look))
}

fn loading_rows(look: Look) -> El {
    let t = look.t;
    let bar = |w: f32, h: f32, fill| el().w(w).h(h).radius(4.0).fill(fill);
    let rows = (0..3)
        .map(|i| {
            row()
                .key(format!("pull-requests/loading/{i}"))
                .h(48.0)
                .w_full()
                .px(16.0)
                .gap(12.0)
                .center_y()
                .child(el().size(16.0, 16.0).radius(8.0).fill(t.field))
                .child(col().grow(1.0).gap(6.0).child(bar(320.0, 12.0, t.field)).child(bar(160.0, 10.0, t.hover)))
        })
        .collect();
    card(look, "pull-requests/loading", rows).mt(20.0).role("status").label("Loading pull requests")
}

fn empty_title(state: ListState) -> String {
    let word = match state {
        ListState::All => String::new(),
        other => format!("{} ", other.id()),
    };
    format!("No {word}pull requests in your Projects' repositories")
}

fn row_computer(s: &State, pr: &PrRow) -> Option<(String, bool)> {
    if pr.computer == LOCAL && !pr.offline {
        return None;
    }
    Some((s.sidebar.data.computers.name_of(&pr.computer).to_string(), pr.offline))
}

fn section(s: &State, look: Look, (group_id, rows): (Group, Vec<PrRow>), narrow: bool, layer: &mut Layer) -> El {
    let t = look.t;
    let picked = picked_computer(s);
    let now = s.pull_requests.now_ms();
    let findings = s.pull_requests_findings();
    let items = rows
        .iter()
        .map(|pr| {
            let review = (s.angelo_enabled() && group_id == Group::Review && pr.state == PrState::Open)
                .then(|| (s.angelo.snapshot.color.clone(), s.pull_request_reviewing(&pr.url)));
            let spec = RowLook {
                selected: s.pull_requests.selected.as_deref() == Some(pr.url.as_str()),
                narrow,
                computer: if picked == "all" { row_computer(s, pr) } else { None },
                review,
                findings: (pr.state == PrState::Open).then(|| findings.get(&pr.url).cloned()).flatten(),
                now,
            };
            pr_row::view(s, look, pr, spec, layer)
        })
        .collect();
    col()
        .key(format!("pull-requests/group/{}", group_id.id()))
        .w_full()
        .mt(20.0)
        .gap(8.0)
        .child(
            row()
                .px(4.0)
                .gap(6.0)
                .center_y()
                .role("heading")
                .level(2)
                .child(text(group_id.label()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink3))
                .child(text(rows.len().to_string()).font(ui(look, TEXT_12, REGULAR)).color(t.ink3)),
        )
        .child(card(look, &format!("pull-requests/card/{}", group_id.id()), items))
}

fn list(s: &State, look: Look, narrow: bool, layer: &mut Layer) -> El {
    let t = look.t;
    let mut column = col().key("pull-requests/column").w_full().max_w(MAX_WIDTH).px(24.0).pb(40.0).child(toolbar(s, look, layer));
    if let Some(error) = s.pull_requests_errors().first() {
        column = column.child(inline_error(look, "pull-requests/error", error).mt(16.0).px(4.0));
    }
    let loading = s.pull_requests_loading();
    let empty = !loading && s.pull_requests_rows().is_empty();
    let groups = group(s.pull_requests_shown());
    if loading {
        column = column.child(loading_rows(look));
    } else if empty {
        column = column.child(col().w_full().min_h(240.0).py(48.0).center().child(empty_state(
            look,
            "pull-requests/empty",
            Some(&icons::GIT_PULL_REQUEST),
            &empty_title(s.pull_requests.prefs.filters.state),
            None,
        )));
    } else if groups.is_empty() {
        column = column.child(
            text("No pull requests match.").key("pull-requests/none").font(ui(look, TEXT_13, REGULAR)).color(t.ink3).mt(20.0).px(4.0),
        );
    }
    for entry in groups {
        column = column.child(section(s, look, entry, narrow, layer));
    }
    page_scroll(look, "pull-requests/scroll", column)
}

/// The page, in place of the Chat and its panels.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let open = s.pull_requests.selected.as_deref().and_then(|url| s.pull_requests_rows().into_iter().find(|pr| pr.url == url));
    let mut page = row()
        .key("pull-requests")
        .role("region")
        .label("Pull requests")
        .w_full()
        .h_full()
        .gap(GAP)
        .child(col().grow(1.0).min_w(0.0).h_full().child(list(s, look, open.is_some(), layer)));
    if let Some(pr) = open {
        page = page.child(col().h_full().min_h(0.0).pb(GAP).child(super::pane::view(s, look, &pr, layer)));
    }
    page
}
