//! Settings › Devices with Fleet on (`FleetDevicesPage.tsx`): the header, the devices, the join request this computer
//! made, the fleet's card and what a member also manages.

use rune::{El, Tx, col, row, text};

use super::actions::Dialog;
use super::machines::{self, Machine};
use super::{dialogs, parts};
use crate::app::State;
use crate::icons;
use crate::logic::fleet::rules::{Membership, admins_line, clock, role_label};
use crate::logic::fleet::{Member, Role};
use crate::settings::computers::map::Direction;
use crate::settings::nav::Section;
use crate::settings::rows::{check, group, page_title, secondary, setting};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::popover::popover;
use crate::ui::overlay::{Layer, Spot};

pub const TURN_ON: &str = "Turn on Fleet in Settings › Church on this device.";
pub const INTRO_MEMBER: &str = "Your phones and computers, how they reach this computer, and who can join.";
pub const INTRO_OTHER: &str = "Join a fleet to use your phones and computers together, or create one.";

impl State {
    /// The devices the page draws, without the ones just removed.
    pub fn fleet_machines(&self) -> Vec<Machine> {
        let fleet = &self.settings.pages.fleet;
        let Some((snapshot, _)) = fleet.membership().member().map(|(a, b)| (a.clone(), b.clone())) else { return Vec::new() };
        let page = &fleet.page;
        let relay = page.computers.iter().map(|c| c.view.relay_host.as_str()).find(|host| !host.is_empty());
        machines::machines(&snapshot, &page.computers, &page.devices, self.settings_now(), relay)
            .into_iter()
            .filter(|machine| !page.hidden.contains(&machine.id))
            .collect()
    }
}

fn chip(look: Look, me: &Member) -> El {
    let t = look.t;
    row()
        .key("settings/fleet/role")
        .h(24.0)
        .px(10.0)
        .radius(99.0)
        .fill(t.field)
        .center()
        .child(text(format!("Fleet · {}", role_label(me.role))).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
}

fn header(look: Look, s: &State) -> El {
    let fleet = &s.settings.pages.fleet;
    let membership = fleet.membership();
    let me = membership.member().map(|(_, me)| me);
    let actions = match me {
        Some(me) if me.role != Role::Member => Some(row().child(
            Button::new("settings/fleet/add", "Add device").on_press(|s: &mut State, _: &mut Tx| s.fleet_open(Dialog::Add)).build(look),
        )),
        Some(_) => None,
        None => Some(
            row()
                .gap(8.0)
                .child(
                    secondary("settings/fleet/join", "Join a fleet")
                        .on_press(|s: &mut State, _: &mut Tx| s.fleet_open(Dialog::Join))
                        .build(look),
                )
                .child(
                    Button::new("settings/fleet/create", "Create fleet").on_press(|s: &mut State, _: &mut Tx| s.fleet_create()).build(look),
                ),
        ),
    };
    row()
        .w_full()
        .gap(16.0)
        .justify_between()
        .child(
            col()
                .min_w(0.0)
                .gap(4.0)
                .child(
                    row()
                        .min_h(32.0)
                        .gap(10.0)
                        .center_y()
                        .child(page_title(look, Section::Fleet.title()))
                        .children(me.map(|me| chip(look, me))),
                )
                .child(text(if me.is_some() { INTRO_MEMBER } else { INTRO_OTHER }).body13(look).w_full().wrap()),
        )
        .children(actions)
}

fn seen(machine: &Machine) -> String {
    let side = if machine.related {
        match machine.direction {
            Direction::In => "Uses this computer",
            Direction::Both => "Two-way",
            Direction::Out => "Reached from here",
        }
    } else {
        "Not connected to this computer"
    };
    format!("{side} · {}", machine.access.clone().unwrap_or_else(|| "Waiting for an admin".into()))
}

/// The popover over a device: what it is, how it reaches this computer and what can be done to it.
pub fn details(look: Look, s: &State, machine: &Machine) -> El {
    let t = look.t;
    let now = s.settings_now();
    let line = |label: &str, value: String| {
        row()
            .w_full()
            .justify_between()
            .gap(10.0)
            .py(6.0)
            .child(text(label.to_string()).hint12(look))
            .child(text(value).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).truncate())
    };
    let last = match (machine.state, machine.last_seen) {
        (machines::MapState::Connecting, _) => "Reconnecting…".to_owned(),
        (machines::MapState::Active, _) => "Now".to_owned(),
        (_, Some(at)) => crate::logic::fleet::rules::seen_line(Some(at), now).trim_start_matches("Seen ").to_owned(),
        _ => "—".to_owned(),
    };
    let head = row()
        .w_full()
        .gap(10.0)
        .center_y()
        .pb(8.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(parts::tile(look, machine.kind))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(machine.name.clone()).medium13(look).truncate())
                .child(text(machines::kind_label(machine.kind)).hint11(look)),
        )
        .child(parts::chip(look, machine.state));
    let body = if machine.state == machines::MapState::Waiting {
        col().child(text("Asking to join your fleet. Answer the request at the top right.").body12(look).py(6.0).w_full().wrap())
    } else {
        col()
            .child(line("Access", machine.access.clone().unwrap_or_default()))
            .child(line("Route", if machine.state == machines::MapState::Active { machine.route.clone() } else { "—".into() }))
            .child(line("Last seen", last))
    };
    let mut buttons = row().w_full().wrap().gap(6.0).mt(10.0).pt(10.0).border_sides([1.0, 0.0, 0.0, 0.0], t.line);
    let id = machine.id.clone();
    let act = |key: &str, label: &str, variant: Variant, run: fn(&mut State, &Machine)| {
        let machine = machine.clone();
        let id = id.clone();
        Button::new(format!("settings/fleet/{key}/{id}"), label)
            .variant(variant)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _: &mut Tx| {
                s.settings.surfaces.close();
                run(s, &machine);
            })
            .build(look)
    };
    let offline_computer =
        machine.state == machines::MapState::Offline && machine.direction != Direction::In && machine.computer_id.is_some();
    let connectable = machine.member.as_ref().is_some_and(|m| m.identity.host.is_some())
        && machine.direction != Direction::In
        && machine.computer_id.is_none();
    if machine.state == machines::MapState::Waiting {
        buttons = buttons.child(act("show-request", "Show request", Variant::Secondary, |s, m| s.fleet_show_request(m)));
    }
    if offline_computer {
        buttons = buttons.child(act("try-now", "Try now", Variant::Secondary, |s, m| s.fleet_try_now(m)));
    }
    if connectable {
        buttons = buttons.child(act("connect", "Connect", Variant::Secondary, |s, m| s.fleet_connect_machine(m)));
    }
    if !offline_computer && s.fleet_can_change_access(machine) {
        buttons = buttons.child(act("access", "Change access", Variant::Secondary, |s, m| {
            if let Some(member) = &m.member {
                s.fleet_open(Dialog::Access(member.id().to_owned()));
            }
        }));
    }
    if s.fleet_can_remove(machine) {
        buttons = buttons.child(act("remove", "Remove", Variant::DangerGhost, |s, m| s.fleet_remove(m)));
    }
    col().w(248.0).padding(6.0).child(head).child(body).child(buttons)
}

fn device_row(look: Look, s: &State, machine: &Machine, layer: &mut Layer) -> El {
    let t = look.t;
    let key = format!("settings/fleet/device/{}", machine.id);
    let more = IconButton::new(format!("{key}/more"), &icons::MORE_HORIZONTAL, format!("More for {}", machine.name)).size(IconSide::S28);
    let menu = popover(
        look,
        Spot::of(&s.settings.surfaces, &key, &machine.name),
        more.build(look),
        details(look, s, machine),
        crate::settings::rows::surfaces,
        layer,
    );
    row()
        .key(key.clone())
        .role("group")
        .label(machine.name.clone())
        .min_h(56.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .child(parts::tile(look, machine.kind))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(1.0)
                .child(text(machine.name.clone()).medium13(look).truncate())
                .child(text(seen(machine)).font(look.ui(weight(TEXT_12, crate::theme::typography::REGULAR))).color(t.ink2).truncate()),
        )
        .child(parts::chip(look, machine.state))
        .child(menu)
}

fn devices(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let mut machines = s.fleet_machines();
    machines.sort_by(|a, b| a.state.cmp(&b.state).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let frame =
        col().key("settings/fleet/devices").w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    if machines.is_empty() {
        return frame.child(
            col()
                .w_full()
                .px(16.0)
                .py(32.0)
                .gap(4.0)
                .center()
                .child(text("No devices yet").medium13(look))
                .child(text("Create a fleet, then add your phone and computers.").body12(look)),
        );
    }
    let mut frame = frame;
    for (i, machine) in machines.iter().enumerate() {
        if i > 0 {
            frame = frame.child(rune::el().h(1.0).w_full().fill(t.line));
        }
        frame = frame.child(device_row(look, s, machine, layer));
    }
    frame
}

fn pending(look: Look, s: &State, until: i64, code: &str) -> El {
    let left = (until - s.settings_now()).max(0);
    let said = if left > 0 { format!("Works for {}", clock(left)) } else { "This request expired. Join again with a new link.".into() };
    let body = col()
        .w_full()
        .py(20.0)
        .gap(12.0)
        .center()
        .child(parts::code(look, code, true))
        .child(
            text("Ask an admin to allow this computer. Their request shows this code.")
                .font(look.ui(weight(crate::theme::typography::TEXT_13, crate::theme::typography::REGULAR)))
                .color(look.t.ink2),
        )
        .child(text(said).key("settings/fleet/pending-left").hint12(look))
        .child(
            Button::new("settings/fleet/cancel-request", "Cancel request")
                .variant(Variant::Ghost)
                .on_press(|s: &mut State, _: &mut Tx| s.fleet_forget())
                .build(look),
        );
    group(look, s, Some("Waiting to join"), None, vec![body])
}

fn unavailable(look: Look, s: &State) -> El {
    let body = row()
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .justify_between()
        .child(text("This computer was denied or removed. Clear it to join or create another fleet.").body13(look).grow(1.0).wrap())
        .child(secondary("settings/fleet/clear", "Clear").on_press(|s: &mut State, _: &mut Tx| s.fleet_forget()).build(look));
    group(look, s, Some("Not in the fleet"), None, vec![body])
}

fn fleet_card(look: Look, snapshot: &crate::logic::fleet::Snapshot) -> El {
    let t = look.t;
    row()
        .key("settings/fleet/card")
        .w_full()
        .mt(24.0)
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text("Your fleet").medium13(look).truncate())
                .child(text(admins_line(snapshot)).body12(look).truncate()),
        )
        .child(
            Button::new("settings/fleet/leave", "Leave fleet…")
                .variant(Variant::DangerGhost)
                .size(Size::Sm)
                .on_press(|s: &mut State, _: &mut Tx| s.fleet_open(Dialog::Leave))
                .build(look),
        )
}

fn driving(look: Look, s: &State) -> El {
    let on = s.settings.store.other_computers;
    let mut rows = vec![check(
        look,
        s,
        "Drive other computers",
        Some("Drive the chats of other computers running Milagre from this window. Their Projects join the sidebar."),
        on,
        |s, on| s.computers_set_driving(on),
    )];
    if on {
        rows.push(setting(
            look,
            s,
            "Add computer",
            Some("Pair with another computer using the link from its Settings › Phone & sharing. The laptop button in the sidebar adds one too."),
            secondary("settings/fleet/add-computer", "Add computer…").on_press(|s: &mut State, _: &mut Tx| s.computers_add()).build(look),
        ));
    }
    group(look, s, None, None, rows)
}

fn extras(look: Look, s: &State, layer: &mut Layer) -> Vec<El> {
    let devices = &s.settings.pages.devices;
    let simulators = crate::settings::devices::simulators::rows(look, s, layer);
    let status = devices.status.as_ref();
    let mut out = super::sharing::groups(look, s);
    out.push(crate::settings::devices::phone::access(look, s));
    if let Some(status) = status.filter(|status| status.enabled) {
        out.push(crate::settings::devices::phone::reset(look, s, status));
    }
    out.push(driving(look, s));
    out.push(group(look, s, Some("Simulators"), None, simulators));
    out.push(group(look, s, Some("Designs and artifacts"), None, vec![crate::settings::devices::published_pages(look, s)]));
    out
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    if !s.fleet_enabled() {
        return col()
            .w_full()
            .child(page_title(look, Section::Fleet.title()))
            .child(text(TURN_ON).key("settings/fleet/off").body13(look).mt(4.0).w_full().wrap());
    }
    let fleet = &s.settings.pages.fleet;
    let membership = fleet.membership();
    let member = membership.member();
    let error = if fleet.page.action_error.is_empty() { fleet.error.clone() } else { fleet.page.action_error.clone() };
    let mut out = col().key(format!("settings/fleet/{}", membership.status())).w_full().child(header(look, s));
    let list = member.is_some() && s.settings.store.computers_view == "list";
    if member.is_some() {
        let picker = segmented(
            look,
            "settings/fleet/view",
            "View",
            &["Map", "List"],
            usize::from(list),
            SegmentSize::Small,
            |s: &mut State, i, _| s.computers_set_view(i == 1),
        );
        out = out.child(row().w_full().mt(20.0).mb(8.0).justify_end().child(picker));
    }
    let shown = if list { devices(look, s, layer) } else { super::map::view(look, s, layer) };
    out = out.child(col().w_full().mt(if member.is_some() { 0.0 } else { 20.0 }).child(shown));
    if !error.is_empty() {
        out = out.child(text(error).key("settings/fleet/error").error12(look).mt(12.0).role("alert").w_full().wrap());
    }
    if let Membership::Pending { code, until } = &membership {
        out = out.child(pending(look, s, *until, code.reveal()));
    }
    if membership == Membership::Unavailable {
        out = out.child(unavailable(look, s));
    }
    if let Some((snapshot, _)) = member {
        out = out.child(fleet_card(look, snapshot));
        for extra in extras(look, s, layer) {
            out = out.child(extra);
        }
    }
    dialogs::draw(look, s, layer);
    out
}
