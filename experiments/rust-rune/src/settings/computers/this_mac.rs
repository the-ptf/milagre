//! This Mac's page (`ThisMacPage`): Computers as a map or a list, Drive other computers, Add computer, Delegate to
//! other computers and Automation.

use rune::{El, col, row, text};

use super::map;
use super::model::{ComputerView, route_line, seen_ago};
use super::resources::{self, ResourceComputer, platform_label};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::settings::nav::NAV_WIDTH;
use crate::settings::rows::{check, group, group_with, page_title, row_key, setting};
use crate::settings::{DIALOG_MARGIN, DIALOG_WIDTH, PAGE_WIDTH};
use crate::theme::Look;
use crate::theme::metrics::ROW_TWO_LINE;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::Layer;

/// The map's viewport width: the page's, inside the group's border.
pub fn map_width(s: &State) -> f32 {
    let dialog = (s.window[0] - 2.0 * DIALOG_MARGIN).min(DIALOG_WIDTH);
    ((dialog - NAV_WIDTH).min(PAGE_WIDTH) - 64.0 - 2.0).max(240.0)
}

/// The machines the map draws.
pub fn map_machines(page: &super::Model) -> Vec<map::Machine> {
    map::machines(&page.computers, &page.devices, page.now)
}

/// `resourceComputer`: a paired computer as a memory and disk row.
pub fn resource_computer(computer: &ComputerView, now: i64) -> ResourceComputer {
    let online = computer.online();
    ResourceComputer {
        id: computer.id.clone(),
        name: computer.name.clone(),
        detail: if online { route_line(computer, now) } else { "Offline".into() },
        online,
        seen: seen_ago(computer.last_seen, now).map(|ago| format!("Seen {ago}")),
    }
}

fn computers(look: Look, s: &State) -> El {
    let page = &s.settings.pages.computers;
    let list = s.settings.store.computers_view == "list";
    let picker = segmented(
        look,
        &row_key("Show computers as"),
        "Show computers as",
        &["Map", "List"],
        usize::from(list),
        SegmentSize::Small,
        |s: &mut State, i, _| s.computers_set_view(i == 1),
    );
    let rows = if list {
        let platform =
            page.resources.get(LOCAL).and_then(|r| r.resources.as_ref()).and_then(|v| v.get("platform")).and_then(|p| p.as_str());
        let mut shown = vec![ResourceComputer {
            id: LOCAL.into(),
            name: page.this_mac.clone(),
            detail: platform_label(platform).into(),
            online: true,
            seen: None,
        }];
        if s.settings.store.other_computers {
            shown.extend(page.computers.iter().map(|c| resource_computer(c, page.now)));
        }
        resources::list(look, s, &shown)
    } else {
        let label = crate::settings::devices::model::this_computer_title();
        vec![map::view(look, s, &page.this_mac, label, &map_machines(page), map_width(s))]
    };
    group_with(look, s, Some("Computers"), Some(picker), None, rows)
}

fn others(look: Look, s: &State) -> El {
    let t = look.t;
    let driving = s.settings.store.other_computers;
    let delegation = &s.settings.pages.computers.delegation;
    let mut rows = vec![check(
        look,
        s,
        "Drive other computers",
        Some("Drive the chats of other computers running Milagre from this window. Their Projects join the sidebar."),
        driving,
        |s, on| s.computers_set_driving(on),
    )];
    if driving {
        let add = Button::new("settings/computers/add", "Add computer…")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.computers_add());
        rows.push(setting(
            look,
            s,
            "Add computer",
            Some("Pair with another computer using the link from its Settings › Phone & sharing. The laptop button in the sidebar adds one too."),
            add.build(look),
        ));
    }
    let ready = delegation.ready;
    let mut delegate = col().w_full().child(check(
        look,
        s,
        "Delegate to other computers",
        Some("A Chat's agent can hand work to a Project on another paired computer. That computer runs the turn, and this Chat shows it as it runs. Needs Drive other computers on."),
        delegation.enabled,
        move |s, on| {
            if ready {
                s.computers_set_delegation(on);
            }
        },
    ));
    if let Some(error) = &delegation.error {
        delegate = delegate.child(
            text(error.clone())
                .key("settings/computers/delegation-error")
                .role("alert")
                .font(look.ui(TEXT_12))
                .color(t.red_ink)
                .px(16.0)
                .pb(12.0)
                .w_full()
                .wrap(),
        );
    }
    rows.push(delegate);
    group(look, s, None, None, rows)
}

fn computer_use_row(look: Look, s: &State) -> Option<El> {
    let t = look.t;
    let status = s.settings.pages.computers.computer_use.as_ref()?;
    Some(
        row()
            .key(row_key("Computer use"))
            .role("button")
            .label("Computer use")
            .focusable(true)
            .min_h(ROW_TWO_LINE)
            .w_full()
            .px(16.0)
            .py(8.0)
            .gap(24.0)
            .center_y()
            .hover(t.hover)
            .on_press(|s: &mut State| s.computer_use_open(true))
            .child(
                col().grow(1.0).min_w(0.0).gap(2.0).child(text("Computer use").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).child(
                    text("Agents see and operate apps on this computer, asking before each new app.")
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink3)
                        .w_full()
                        .wrap(),
                ),
            )
            .child(
                row()
                    .gap(4.0)
                    .center_y()
                    .child(text(if status.enabled { "On" } else { "Off" }).font(look.ui(TEXT_13)).color(t.ink2))
                    .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3)),
            ),
    )
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let _ = layer;
    let page = &s.settings.pages.computers;
    col().w_full().child(page_title(look, &page.this_mac)).child(computers(look, s)).child(others(look, s)).child(group(
        look,
        s,
        Some("Automation"),
        None,
        computer_use_row(look, s).into_iter().collect(),
    ))
}
