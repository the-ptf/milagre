//! The devices the Devices page draws (`FleetMapMachine` and `fleetMapMachines` in `fleet-devices.ts`): each member of
//! the fleet and each join request as one machine with its state, route and what the card says, then the computers and
//! phones paired directly beside them.

use std::collections::BTreeSet;

use serde_json::Value;

use crate::logic::fleet::rules::{access_label, seen_line};
use crate::logic::fleet::{Identity, Kind, Member, Request, Secret, Snapshot};
use crate::settings::computers::map::{self, Direction, Kind as MachineKind, LineState, route_name};
use crate::settings::computers::model::ComputerView;
use crate::settings::devices::model::PairedDevice;

/// `MapState`: how a line is drawn and what the chip says.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum MapState {
    Waiting,
    Connecting,
    Active,
    Degraded,
    Standby,
    Offline,
}

impl MapState {
    /// The chip's words (`STATE_TEXT`).
    pub fn text(self) -> &'static str {
        match self {
            MapState::Active => "In use",
            MapState::Standby => "Standby",
            MapState::Offline => "Offline",
            MapState::Degraded => "Access removed",
            MapState::Waiting => "Waiting",
            MapState::Connecting => "Connecting…",
        }
    }

    /// The word the card's accessible name uses (`STATE_LABEL`).
    pub fn label(self) -> &'static str {
        match self {
            MapState::Active => "in use",
            MapState::Standby => "standby",
            MapState::Offline => "offline",
            MapState::Degraded => "refused",
            MapState::Waiting => "waiting",
            MapState::Connecting => "connecting",
        }
    }
}

impl From<LineState> for MapState {
    fn from(state: LineState) -> MapState {
        match state {
            LineState::Active => MapState::Active,
            LineState::Degraded => MapState::Degraded,
            LineState::Standby => MapState::Standby,
            LineState::Offline => MapState::Offline,
        }
    }
}

/// A paired computer with the relay host id `computers:list` gives it, which joins it to a fleet member.
#[derive(Clone, Debug, PartialEq)]
pub struct FleetComputer {
    pub host_id: String,
    pub view: ComputerView,
}

impl FleetComputer {
    pub fn read_list(value: &Value) -> Vec<FleetComputer> {
        let list = value.get("computers").and_then(Value::as_array).cloned().unwrap_or_default();
        list.iter()
            .filter_map(|item| {
                Some(FleetComputer {
                    host_id: item.get("hostId").and_then(Value::as_str).unwrap_or_default().to_owned(),
                    view: ComputerView::read(item)?,
                })
            })
            .collect()
    }
}

/// `FleetMapMachine`.
#[derive(Clone, Debug, PartialEq)]
pub struct Machine {
    pub id: String,
    pub name: String,
    pub kind: MachineKind,
    pub state: MapState,
    pub route: String,
    pub detail: String,
    pub direction: Direction,
    pub member: Option<Member>,
    pub request: Option<Request>,
    pub computer_id: Option<String>,
    pub device_key: Option<Secret>,
    pub access: Option<String>,
    pub last_seen: Option<i64>,
    pub related: bool,
    pub ghost: bool,
}

impl Machine {
    fn new(id: String, name: String, kind: MachineKind, state: MapState, route: String, detail: String, direction: Direction) -> Machine {
        Machine {
            id,
            name,
            kind,
            state,
            route,
            detail,
            direction,
            member: None,
            request: None,
            computer_id: None,
            device_key: None,
            access: None,
            last_seen: None,
            related: true,
            ghost: false,
        }
    }
}

/// `fleetKindOf`.
pub fn kind_of(identity: &Identity) -> MachineKind {
    map::kind_of(&identity.name, identity.kind == Kind::Phone)
}

/// `fleetKindLabel`.
pub fn kind_label(kind: MachineKind) -> &'static str {
    match kind {
        MachineKind::Phone => "Phone",
        MachineKind::Tablet => "Tablet",
        MachineKind::Laptop => "Laptop",
        MachineKind::Desktop => "Computer",
    }
}

fn computer_state(state: &str) -> MapState {
    match state {
        "online" => MapState::Active,
        "connecting" | "reconnecting" => MapState::Connecting,
        "off" => MapState::Standby,
        "refused" => MapState::Degraded,
        _ => MapState::Offline,
    }
}

fn driven_line(view: Option<&FleetComputer>, now: i64) -> (MapState, String, String) {
    let Some(computer) = view else { return (MapState::Offline, "Offline".into(), "Not shared yet".into()) };
    let view = &computer.view;
    let state = computer_state(&view.state);
    let route = match state {
        MapState::Active => route_name(view.route.as_deref(), view.address.as_deref(), Some(&view.relay_host)),
        MapState::Connecting => "Connecting".into(),
        MapState::Standby => "Off".into(),
        MapState::Degraded => "Refused".into(),
        _ => "Offline".into(),
    };
    let detail = match state {
        MapState::Active => "Active now".into(),
        MapState::Connecting => "Connecting…".into(),
        MapState::Standby => "Drive other computers is off".into(),
        _ => view.message.clone().unwrap_or_else(|| seen_line(view.last_seen, now)),
    };
    (state, route, detail)
}

fn incoming_line(
    member: &Member,
    device: Option<&PairedDevice>,
    now: i64,
    relay_host: Option<&str>,
) -> (MapState, String, String, Option<i64>) {
    let seen = member.identity.last_seen.unwrap_or(0).max(device.and_then(|d| d.last_seen).unwrap_or(0));
    let last_seen = (seen != 0).then_some(seen);
    let chats = member.access == crate::logic::fleet::Access::Chats;
    let prefix = if chats { "Chats only · " } else { "" };
    if let Some(route) = device.and_then(|d| d.route.as_deref()) {
        let detail = format!("{prefix}{}", if chats { "active now" } else { "Active now" });
        return (MapState::Active, route_name(Some(route), None, relay_host), detail, last_seen);
    }
    let seen = seen_line(last_seen, now);
    let detail = if chats { format!("{prefix}{}", seen.to_lowercase()) } else { seen };
    (MapState::Standby, "Not connected".into(), detail, last_seen)
}

fn member_machine(
    member: &Member,
    me: &Member,
    computer: Option<&FleetComputer>,
    device: Option<&PairedDevice>,
    now: i64,
    relay_host: Option<&str>,
) -> Machine {
    let out = member.is_computer() && me.can_reach(member) && member.identity.host.is_some();
    let incoming = member.can_reach(me);
    let direction = match (out, incoming) {
        (true, true) => Direction::Both,
        (true, false) => Direction::Out,
        _ => Direction::In,
    };
    let (state, route, detail, last_seen) = if out {
        let (state, route, detail) = driven_line(computer, now);
        (state, route, detail, computer.and_then(|c| c.view.last_seen).or(member.identity.last_seen))
    } else {
        incoming_line(member, device, now, relay_host)
    };
    let detail = if direction == Direction::Both && state == MapState::Active { "Two-way".into() } else { detail };
    let mut machine =
        Machine::new(format!("member:{}", member.id()), member.name().into(), kind_of(&member.identity), state, route, detail, direction);
    machine.member = Some(member.clone());
    machine.computer_id = computer.map(|c| c.view.id.clone());
    machine.device_key = device.map(|d| Secret::new(d.key.clone()));
    machine.access = Some(access_label(member.access).into());
    machine.last_seen = last_seen;
    machine.related = out || incoming;
    machine
}

fn request_machine(request: &Request) -> Machine {
    let mut machine = Machine::new(
        format!("request:{}", request.member.id),
        request.member.name.clone(),
        kind_of(&request.member),
        MapState::Waiting,
        "Waiting".into(),
        "Waiting for an admin".into(),
        Direction::In,
    );
    machine.request = Some(request.clone());
    machine
}

fn direct(machine: map::Machine) -> Machine {
    let mut out = Machine::new(
        machine.id.clone(),
        machine.name,
        machine.kind,
        machine.state.into(),
        machine.route,
        machine.detail,
        machine.direction,
    );
    out.computer_id = machine.id.strip_prefix("computer:").map(str::to_owned);
    out.device_key = machine.id.strip_prefix("device:").map(Secret::new);
    out.access = Some("Paired directly".into());
    out
}

/// The computers and phones paired directly: the ones that aren't members of `snapshot` (`fleetDirectPairings`).
pub fn direct_pairings(
    snapshot: &Snapshot,
    computers: &[FleetComputer],
    devices: &[PairedDevice],
) -> (Vec<ComputerView>, Vec<PairedDevice>) {
    let keys: BTreeSet<&str> = snapshot.members.iter().map(|member| member.identity.key.reveal()).collect();
    let hosts: BTreeSet<&str> = snapshot.members.iter().filter_map(|member| member.identity.host.as_deref()).collect();
    (
        computers.iter().filter(|c| !hosts.contains(c.host_id.as_str())).map(|c| c.view.clone()).collect(),
        devices.iter().filter(|d| !keys.contains(d.key.as_str())).cloned().collect(),
    )
}

/// `fleetMapMachines`: the join requests, then the members but this computer, then what is paired directly.
pub fn machines(
    snapshot: &Snapshot,
    computers: &[FleetComputer],
    devices: &[PairedDevice],
    now: i64,
    relay_host: Option<&str>,
) -> Vec<Machine> {
    let Some(me) = snapshot.me() else { return Vec::new() };
    let (direct_computers, direct_devices) = direct_pairings(snapshot, computers, devices);
    let others = map::machines(&direct_computers, &direct_devices, now);
    let members = snapshot.members.iter().filter(|member| member.id() != me.id()).map(|member| {
        let computer = computers.iter().find(|c| member.identity.host.as_deref() == Some(c.host_id.as_str()));
        let device = devices.iter().find(|d| d.key == member.identity.key.reveal());
        member_machine(member, me, computer, device, now, relay_host)
    });
    snapshot.requests.iter().map(request_machine).chain(members).chain(others.into_iter().map(direct)).collect()
}

/// `FLEET_GHOSTS`: what the map shows before there is a fleet.
pub fn ghosts() -> Vec<Machine> {
    let ghost = |id: &str, name: &str, kind: MachineKind, detail: &str, direction: Direction| {
        let mut machine = Machine::new(id.into(), name.into(), kind, MapState::Standby, String::new(), detail.into(), direction);
        machine.ghost = true;
        machine
    };
    vec![
        ghost("ghost:phone", "Your phone", MachineKind::Phone, "Joins by scanning", Direction::In),
        ghost("ghost:computer", "Other computers", MachineKind::Desktop, "Join with a link", Direction::Out),
    ]
}
