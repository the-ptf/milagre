//! `packages/shared/src/fleet-devices.ts`'s rules that don't draw: what this computer is to the fleet, the words about
//! access and time, the computer choices and which requests another admin already answered.

use std::collections::BTreeSet;

use super::{Access, Choice, Directory, FleetState, Member, Request, Role, Scope, Snapshot};

pub const ALL_COMPUTERS: &str = "All computers";
pub const ALL_COMPUTERS_DETAIL: &str = "Includes computers that join later";
pub const CODE_CAPTION: &str = "Allow only if the device shows this code.";
/// How long Allow and Deny stay disabled after a request shows, in seconds (`FLEET_ARM_MS`).
pub const ARM_SECONDS: f64 = 0.5;
/// How long an answered card stays, in seconds (`FLEET_ANSWERED_MS`).
pub const ANSWERED_SECONDS: f64 = 3.0;
/// How long an invitation works (`FLEET_INVITE_MS`).
pub const INVITE_MS: i64 = 10 * 60 * 1000;

/// `FLEET_ACCESS_OPTIONS`: the value, the label and the description.
pub const ACCESS_OPTIONS: [(Access, &str, &str); 2] = [
    (Access::Chats, "Chats only", "Use Chats in the shared Projects"),
    (Access::Full, "Full control", "Also files, uploads and new worktrees"),
];

/// `FleetMembership`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Membership {
    None,
    Pending { code: super::Secret, until: i64 },
    Unavailable,
    Member { snapshot: Snapshot, me: Member },
}

impl Membership {
    pub fn of(state: Option<&FleetState>) -> Membership {
        let Some(state) = state.filter(|state| state.fleet.is_some()) else { return Membership::None };
        match &state.directory {
            Some(Directory::Pending { code, until }) => Membership::Pending { code: code.clone(), until: *until },
            Some(Directory::Snapshot(snapshot)) => match snapshot.me() {
                Some(me) => Membership::Member { snapshot: snapshot.clone(), me: me.clone() },
                None => Membership::Unavailable,
            },
            None => Membership::Unavailable,
        }
    }

    pub fn member(&self) -> Option<(&Snapshot, &Member)> {
        match self {
            Membership::Member { snapshot, me } => Some((snapshot, me)),
            _ => None,
        }
    }

    pub fn status(&self) -> &'static str {
        match self {
            Membership::None => "none",
            Membership::Pending { .. } => "pending",
            Membership::Unavailable => "unavailable",
            Membership::Member { .. } => "member",
        }
    }
}

/// `fleetAccessLabel`.
pub fn access_label(access: Access) -> &'static str {
    if access == Access::Full { "Full control" } else { "Chats only" }
}

/// `fleetRoleLabel`.
pub fn role_label(role: Role) -> &'static str {
    role.id()
}

/// `canAnswerRequests`.
pub fn can_answer_requests(me: &Member) -> bool {
    me.role != Role::Member
}

/// `fleetClock`: minutes and seconds, rounded up.
pub fn clock(ms: i64) -> String {
    let seconds = (ms.max(0) + 999) / 1000;
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

/// `fleetCountdown`.
pub struct Countdown {
    pub text: String,
    pub low: bool,
    pub expired: bool,
}

pub fn countdown(until: i64, now: i64) -> Countdown {
    let left = until - now;
    Countdown { text: format!("{} left", clock(left)), low: left < 60_000, expired: left <= 0 }
}

/// `fleetSeenLine`.
pub fn seen_line(last_seen: Option<i64>, now: i64) -> String {
    let Some(at) = last_seen.filter(|at| *at != 0) else { return "Not seen yet".into() };
    let minutes = ((now - at) / 60_000).max(0);
    if minutes < 2 {
        "Seen just now".into()
    } else if minutes < 60 {
        format!("Seen {minutes} min ago")
    } else if minutes < 1440 {
        format!("Seen {} h ago", minutes / 60)
    } else {
        format!("Seen {} d ago", minutes / 1440)
    }
}

/// `fleetAdminsLine`: how many members and who administers them.
pub fn admins_line(snapshot: &Snapshot) -> String {
    let count = snapshot.members.len();
    let admins: Vec<&Member> = snapshot.members.iter().filter(|member| member.role == Role::Admin).collect();
    let mut names: Vec<&str> = admins.iter().filter(|member| member.id() == snapshot.me).map(|_| "you").collect();
    names.extend(admins.iter().filter(|member| member.id() != snapshot.me).map(|member| member.name()));
    let members = format!("{count} {}", if count == 1 { "member" } else { "members" });
    let Some(last) = names.last() else { return members };
    let list = if names.len() == 1 { (*last).to_owned() } else { format!("{} and {last}", names[..names.len() - 1].join(", ")) };
    let verb = if names.len() == 1 { if names[0] == "you" { "are the admin" } else { "is the admin" } } else { "are admins" };
    format!("{members} · {list} {verb}")
}

/// `FleetComputerOption`: a computer the signed-in member can hand out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComputerOption {
    pub id: String,
    pub name: String,
}

/// `fleetComputerOptions`.
pub fn computer_options(snapshot: &Snapshot, me: &Member) -> Vec<ComputerOption> {
    snapshot
        .members
        .iter()
        .filter(|member| member.is_computer() && me.scope.includes(member.id()))
        .map(|member| ComputerOption { id: member.id().into(), name: member.name().into() })
        .collect()
}

/// `defaultComputerChoice`.
pub fn default_choice(me: &Member) -> Scope {
    me.scope.clone()
}

/// `canChooseAllComputers`.
pub fn can_choose_all(me: &Member) -> bool {
    me.scope == Scope::All
}

/// `accessOptionsFor`: the options a member can grant.
pub fn access_options_for(me: &Member) -> Vec<(Access, &'static str, &'static str)> {
    ACCESS_OPTIONS.into_iter().filter(|(access, ..)| *access == Access::Chats || me.access == Access::Full).collect()
}

/// `toggleAllComputers`.
pub fn toggle_all(choice: &Scope) -> Scope {
    if *choice == Scope::All { Scope::Some(Vec::new()) } else { Scope::All }
}

/// `toggleComputer`: `all_ids` keeps the order of the computers.
pub fn toggle_computer(choice: &Scope, id: &str, all_ids: &[String]) -> Scope {
    match choice {
        Scope::All => Scope::Some(all_ids.iter().filter(|other| *other != id).cloned().collect()),
        Scope::Some(chosen) if chosen.iter().any(|other| other == id) => {
            Scope::Some(chosen.iter().filter(|other| *other != id).cloned().collect())
        }
        Scope::Some(chosen) => Scope::Some(all_ids.iter().filter(|other| *other == id || chosen.contains(other)).cloned().collect()),
    }
}

/// `computerChosen`.
pub fn computer_chosen(choice: &Scope, id: &str) -> bool {
    choice.includes(id)
}

/// `canAllow`.
pub fn can_allow(choice: &Scope) -> bool {
    match choice {
        Scope::All => true,
        Scope::Some(ids) => !ids.is_empty(),
    }
}

/// `computerChoiceLabel`.
pub fn choice_label(choice: &Scope, options: &[ComputerOption]) -> String {
    match choice {
        Scope::All => ALL_COMPUTERS.into(),
        Scope::Some(ids) if ids.is_empty() => "No computers".into(),
        Scope::Some(ids) if ids.len() == 1 => {
            options.iter().find(|option| option.id == ids[0]).map_or_else(|| "1 computer".into(), |option| option.name.clone())
        }
        Scope::Some(ids) => format!("{} computers", ids.len()),
    }
}

/// `FleetAnswer`: a request another admin answered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub request: Request,
    pub allowed: bool,
    pub member: Option<Member>,
}

/// `answeredElsewhere`: the requests `previous` held that `snapshot` no longer does, without those answered here.
pub fn answered_elsewhere(previous: &[Request], snapshot: &Snapshot, answered_here: &BTreeSet<String>, now: i64) -> Vec<Answer> {
    let open: BTreeSet<&str> = snapshot.requests.iter().map(|request| request.member.id.as_str()).collect();
    previous
        .iter()
        .filter_map(|request| {
            let id = request.member.id.as_str();
            if open.contains(id) || answered_here.contains(id) {
                return None;
            }
            if let Some(member) = snapshot.members.iter().find(|member| member.id() == id) {
                return Some(Answer { request: request.clone(), allowed: true, member: Some(member.clone()) });
            }
            (request.until > now).then(|| Answer { request: request.clone(), allowed: false, member: None })
        })
        .collect()
}

/// `answeredTitle`.
pub fn answered_title(answer: &Answer) -> &'static str {
    if answer.allowed { "Allowed on another computer" } else { "Denied on another computer" }
}

/// `answeredDetail`.
pub fn answered_detail(answer: &Answer) -> String {
    let access = answer.member.as_ref().map(|member| format!(" · {}", access_label(member.access))).unwrap_or_default();
    format!("{}{access}. Nothing to do here.", answer.request.member.name)
}

/// `fleetNewRequests`: the requests whose members weren't there before.
pub fn new_requests(before: &BTreeSet<String>, snapshot: Option<&Snapshot>) -> Vec<Request> {
    snapshot
        .map(|snapshot| snapshot.requests.iter().filter(|request| !before.contains(&request.member.id)).cloned().collect())
        .unwrap_or_default()
}

impl Choice {
    /// What a request starts with: chats only, on the computers the member itself reaches.
    pub fn first(me: &Member) -> Choice {
        Choice { access: Access::Chats, computers: default_choice(me) }
    }
}
