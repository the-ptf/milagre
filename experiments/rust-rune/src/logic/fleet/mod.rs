//! After `packages/shared/src/fleet.mjs` and `fleet-devices.ts`: the Fleet directory the host keeps, the rules the
//! Devices page and the join requests follow, and the commands they send through `fleet:command`.
//!
//! Keys, invitations and codes are secrets. They live in [`Secret`], which prints as hidden in `Debug` and in errors,
//! so a log line or a failed assertion never carries one; [`Secret::reveal`] is the only way to read it, and the views
//! that draw a code or a QR are its only callers.

pub mod pending;
pub mod rules;

#[cfg(test)]
mod tests;

use serde_json::Value;

/// A key, an invitation or a code: shown on screen on purpose, never printed.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(text: impl Into<String>) -> Secret {
        Secret(text.into())
    }

    /// The text, for drawing and for the host's commands.
    pub fn reveal(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(hidden)")
    }
}

/// `FleetPermission["role"]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Admin,
    Approver,
    Member,
}

impl Role {
    pub fn id(self) -> &'static str {
        match self {
            Role::Admin => "admin",
            Role::Approver => "approver",
            Role::Member => "member",
        }
    }

    pub fn from_id(id: &str) -> Role {
        match id {
            "admin" => Role::Admin,
            "approver" => Role::Approver,
            _ => Role::Member,
        }
    }
}

/// `FleetPermission["access"]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Chats,
    Full,
}

impl Access {
    pub fn id(self) -> &'static str {
        match self {
            Access::Chats => "chats",
            Access::Full => "full",
        }
    }

    pub fn from_id(id: &str) -> Access {
        if id == "full" { Access::Full } else { Access::Chats }
    }
}

/// `FleetPermission["scope"]` and `FleetComputerChoice`: every computer, or these.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Scope {
    All,
    Some(Vec<String>),
}

impl Scope {
    pub fn read(value: &Value) -> Scope {
        match value.as_array() {
            Some(ids) => Scope::Some(ids.iter().filter_map(Value::as_str).map(str::to_owned).collect()),
            None => Scope::All,
        }
    }

    pub fn json(&self) -> Value {
        match self {
            Scope::All => Value::String("all".into()),
            Scope::Some(ids) => Value::Array(ids.iter().cloned().map(Value::String).collect()),
        }
    }

    pub fn includes(&self, id: &str) -> bool {
        match self {
            Scope::All => true,
            Scope::Some(ids) => ids.iter().any(|other| other == id),
        }
    }
}

/// `FleetIdentity["kind"]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Phone,
    Computer,
}

/// `FleetIdentity`: a device asking to join, or a member before its permissions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Identity {
    pub id: String,
    pub name: String,
    pub key: Secret,
    pub last_seen: Option<i64>,
    pub kind: Kind,
    /// The relay host id of a computer that shares its Projects.
    pub host: Option<String>,
}

/// `FleetMember`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub identity: Identity,
    pub role: Role,
    pub access: Access,
    pub scope: Scope,
}

impl Member {
    pub fn id(&self) -> &str {
        &self.identity.id
    }

    pub fn name(&self) -> &str {
        &self.identity.name
    }

    pub fn is_computer(&self) -> bool {
        self.identity.kind == Kind::Computer
    }

    /// `canReach`: whether this member can use `computer`.
    pub fn can_reach(&self, computer: &Member) -> bool {
        self.id() != computer.id() && computer.is_computer() && self.scope.includes(computer.id())
    }
}

/// One of `FleetSnapshot["requests"]`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Request {
    pub member: Identity,
    pub code: Secret,
    pub until: i64,
}

/// `FleetSnapshot`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub me: String,
    pub revision: i64,
    pub members: Vec<Member>,
    pub requests: Vec<Request>,
}

impl Snapshot {
    pub fn me(&self) -> Option<&Member> {
        self.members.iter().find(|member| member.id() == self.me)
    }
}

/// What the directory says about this computer: a join waiting for approval, or the fleet itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Directory {
    Pending { code: Secret, until: i64 },
    Snapshot(Snapshot),
}

/// `FleetState`: what `fleet:command` answers.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct FleetState {
    pub fleet: Option<Secret>,
    pub directory: Option<Directory>,
    pub checked: i64,
    pub excluded: Vec<String>,
    pub migrated: Vec<String>,
    /// The invitation `invite` made, and when it stops working.
    pub link: Option<Secret>,
    pub until: Option<i64>,
}

impl std::fmt::Debug for FleetState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FleetState")
            .field("in_fleet", &self.fleet.is_some())
            .field("directory", &self.directory)
            .field("checked", &self.checked)
            .field("excluded", &self.excluded)
            .field("migrated", &self.migrated)
            .field("invitation", &self.link.as_ref().map(|_| "hidden"))
            .field("until", &self.until)
            .finish()
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn secret(value: &Value, key: &str) -> Secret {
    Secret::new(text(value, key).unwrap_or_default())
}

fn strings(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default()
}

impl Identity {
    pub fn read(value: &Value) -> Option<Identity> {
        Some(Identity {
            id: text(value, "id")?,
            name: text(value, "name").unwrap_or_default(),
            key: secret(value, "key"),
            last_seen: value.get("lastSeen").and_then(Value::as_i64),
            kind: if text(value, "kind").as_deref() == Some("phone") { Kind::Phone } else { Kind::Computer },
            host: value.get("host").filter(|host| host.is_object()).and_then(|host| text(host, "hostId")),
        })
    }
}

impl Member {
    pub fn read(value: &Value) -> Option<Member> {
        Some(Member {
            identity: Identity::read(value)?,
            role: Role::from_id(text(value, "role").as_deref().unwrap_or("member")),
            access: Access::from_id(text(value, "access").as_deref().unwrap_or("chats")),
            scope: Scope::read(value.get("scope").unwrap_or(&Value::Null)),
        })
    }
}

impl Directory {
    pub fn read(value: &Value) -> Option<Directory> {
        if !value.is_object() {
            return None;
        }
        if value.get("pending").and_then(Value::as_bool) == Some(true) {
            return Some(Directory::Pending {
                code: secret(value, "code"),
                until: value.get("until").and_then(Value::as_i64).unwrap_or(0),
            });
        }
        let list = |key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
        Some(Directory::Snapshot(Snapshot {
            me: text(value, "me").unwrap_or_default(),
            revision: value.get("revision").and_then(Value::as_i64).unwrap_or(0),
            members: list("members").iter().filter_map(Member::read).collect(),
            requests: list("requests")
                .iter()
                .filter_map(|request| {
                    Some(Request {
                        member: Identity::read(request.get("member")?)?,
                        code: secret(request, "code"),
                        until: request.get("until").and_then(Value::as_i64).unwrap_or(0),
                    })
                })
                .collect(),
        }))
    }
}

impl FleetState {
    pub fn read(value: &Value) -> FleetState {
        FleetState {
            fleet: text(value, "fleet").map(Secret::new),
            directory: value.get("snapshot").and_then(Directory::read),
            checked: value.get("checked").and_then(Value::as_i64).unwrap_or(0),
            excluded: strings(value, "excluded"),
            migrated: strings(value, "migrated"),
            link: text(value, "link").map(Secret::new),
            until: value.get("until").and_then(Value::as_i64),
        }
    }
}

/// What a person chooses for a joining device: how much it can do and which computers it reaches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choice {
    pub access: Access,
    pub computers: Scope,
}

/// A command `fleet:command` takes (`FleetCommand`): its JSON, with the secrets in it.
#[derive(Clone, PartialEq)]
pub struct Command(Value);

impl std::fmt::Debug for Command {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Command({})", self.0.get("op").and_then(Value::as_str).unwrap_or("?"))
    }
}

impl Command {
    fn op(op: &str, rest: Value) -> Command {
        let mut value = rest;
        value["op"] = Value::String(op.into());
        Command(value)
    }

    pub fn json(&self) -> &Value {
        &self.0
    }

    pub fn local() -> Command {
        Command::op("local", serde_json::json!({}))
    }

    pub fn read() -> Command {
        Command::op("read", serde_json::json!({}))
    }

    pub fn create() -> Command {
        Command::op("create", serde_json::json!({}))
    }

    pub fn invite() -> Command {
        Command::op("invite", serde_json::json!({}))
    }

    pub fn leave() -> Command {
        Command::op("leave", serde_json::json!({}))
    }

    pub fn forget() -> Command {
        Command::op("forget", serde_json::json!({}))
    }

    pub fn join(link: &str) -> Command {
        Command::op("join", serde_json::json!({ "link": link }))
    }

    pub fn remove(id: &str) -> Command {
        Command::op("remove", serde_json::json!({ "id": id }))
    }

    pub fn exclude(excluded: &[String]) -> Command {
        Command::op("exclude", serde_json::json!({ "excluded": excluded }))
    }

    pub fn migrate(keys: &[String]) -> Command {
        Command::op("migrate", serde_json::json!({ "keys": keys }))
    }

    pub fn edit(id: &str, revision: i64, access: Access, scope: &Scope, role: Role) -> Command {
        Command::op(
            "edit",
            serde_json::json!({ "id": id, "revision": revision, "access": access.id(), "scope": scope.json(), "role": role.id() }),
        )
    }

    /// `fleetAllowCommand`.
    pub fn allow(request: &Request, choice: &Choice) -> Command {
        Command::op(
            "allow",
            serde_json::json!({
                "id": request.member.id,
                "code": request.code.reveal(),
                "access": choice.access.id(),
                "scope": choice.computers.json(),
                "role": "member",
            }),
        )
    }

    /// `fleetDenyCommand`.
    pub fn deny(request: &Request) -> Command {
        Command::op("deny", serde_json::json!({ "id": request.member.id, "code": request.code.reveal() }))
    }
}
