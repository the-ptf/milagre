//! Phone & sharing's data in the daemon's shapes (`PhoneStatus`, `PairedDevice`, `BaguetteStatus`,
//! `SimlockSettings`) and the words main says about them (`lib/phone.ts`, `lib/devices.ts`,
//! `baguetteStatusLine`).

use serde_json::Value;

/// `this Mac` on a Mac, `this computer` elsewhere (`thisComputer` in `shortcut-hints.ts`).
pub fn this_computer() -> &'static str {
    if cfg!(target_os = "macos") { "this Mac" } else { "this computer" }
}

/// [`this_computer`] at the start of a sentence (`ThisComputer`).
pub fn this_computer_title() -> &'static str {
    if cfg!(target_os = "macos") { "This Mac" } else { "This computer" }
}

/// Now, in ms since the epoch.
pub fn system_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// `ago` in `main-sync.ts`.
pub fn ago(at: i64, now: i64) -> String {
    const MINUTE: i64 = 60_000;
    const HOUR: i64 = 60 * MINUTE;
    const DAY: i64 = 24 * HOUR;
    let elapsed = now - at;
    if elapsed < MINUTE {
        "just now".into()
    } else if elapsed < HOUR {
        format!("{} min ago", elapsed / MINUTE)
    } else if elapsed < DAY {
        format!("{} h ago", elapsed / HOUR)
    } else {
        format!("{} d ago", elapsed / DAY)
    }
}

/// The host a URL names, with its port when `keep_port` (`new URL(url).host` or `.hostname`).
pub fn url_host(url: &str, keep_port: bool) -> Option<String> {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit_once('@').map_or(authority, |(_, host)| host);
    let host = if keep_port { authority } else { authority.rsplit_once(':').map_or(authority, |(host, _)| host) };
    (!host.is_empty()).then(|| host.to_string())
}

/// One way to pair (`pairingOptions[]`): its id, label, the link it carries and whether the host drew its own code.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairingOption {
    pub id: String,
    pub label: String,
    pub link: String,
    pub own_code: bool,
}

/// `PhoneStatus.lan`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lan {
    pub enabled: bool,
    pub addresses: Vec<String>,
    pub error: Option<String>,
}

/// `phone:status`'s answer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PhoneStatus {
    pub enabled: bool,
    /// `off`, `starting`, `on` or `error`.
    pub state: String,
    pub error: Option<String>,
    /// `none`, `relay` or `cloudflare`.
    pub remote: String,
    /// `connecting`, `online` or `offline`.
    pub relay: Option<String>,
    pub pairing_until: Option<i64>,
    pub lan: Option<Lan>,
    pub local_url: Option<String>,
    pub public_url: Option<String>,
    pub pairing_link: Option<String>,
    pub computer_link: Option<String>,
    pub has_code: bool,
    pub pairing_options: Vec<PairingOption>,
}

impl PhoneStatus {
    pub fn read(value: &Value) -> PhoneStatus {
        let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).map(str::to_owned);
        let lan = value.get("lan").filter(|lan| lan.is_object()).map(|lan| Lan {
            enabled: lan.get("enabled") == Some(&Value::Bool(true)),
            addresses: lan
                .get("addresses")
                .and_then(Value::as_array)
                .map(|list| list.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default(),
            error: text(lan, "error").filter(|e| !e.is_empty()),
        });
        let pairing_options = value
            .get("pairingOptions")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|option| {
                        Some(PairingOption {
                            id: text(option, "id")?,
                            label: text(option, "label").unwrap_or_default(),
                            link: text(option, "link").unwrap_or_default(),
                            own_code: option.get("qrSvg").and_then(Value::as_str).is_some_and(|svg| !svg.is_empty()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        PhoneStatus {
            enabled: value.get("enabled") == Some(&Value::Bool(true)),
            state: text(value, "state").unwrap_or_else(|| "off".into()),
            error: text(value, "error"),
            remote: text(value, "remote").unwrap_or_else(|| "none".into()),
            relay: text(value, "relay"),
            pairing_until: value.get("pairingUntil").and_then(Value::as_f64).map(|at| at as i64),
            lan,
            local_url: text(value, "localUrl"),
            public_url: text(value, "publicUrl"),
            pairing_link: text(value, "pairingLink"),
            computer_link: text(value, "computerLink"),
            has_code: text(value, "qrSvg").is_some_and(|svg| !svg.is_empty()),
            pairing_options,
        }
    }

    /// The code shows: on, with a code and a link to scan.
    pub fn showing_code(&self) -> bool {
        self.state == "on" && self.has_code && self.pairing_link.as_deref().is_some_and(|link| !link.is_empty())
    }

    /// The option `route` names, else the first.
    pub fn option(&self, route: &str) -> Option<&PairingOption> {
        self.pairing_options.iter().find(|option| option.id == route).or_else(|| self.pairing_options.first())
    }

    /// The link the code encodes for `route`: the option's own when the host drew one, else the pairing link.
    pub fn code_link(&self, route: &str) -> Option<String> {
        match self.option(route) {
            Some(option) if option.own_code => Some(option.link.clone()),
            _ => self.pairing_link.clone(),
        }
    }

    /// The link Copy link copies for `route`.
    pub fn copy_link(&self, route: &str) -> Option<String> {
        self.option(route)
            .map(|option| option.link.clone())
            .filter(|l| !l.is_empty())
            .or_else(|| self.computer_link.clone())
            .or_else(|| self.pairing_link.clone())
    }
}

/// `phoneStatusLine`.
pub fn phone_status_line(status: Option<&PhoneStatus>) -> String {
    let Some(status) = status else { return "Checking…".into() };
    match status.state.as_str() {
        "off" => "Off".into(),
        "starting" => "Starting…".into(),
        "error" => status.error.clone().filter(|e| !e.is_empty()).unwrap_or_else(|| "Phone access stopped.".into()),
        _ => {
            if status.remote == "cloudflare"
                && let Some(host) = status.public_url.as_deref().and_then(|url| url_host(url, true))
            {
                return format!("Reachable at {host}");
            }
            if status.remote == "relay" {
                return match status.relay.as_deref() {
                    Some("online") => "On, reachable from any network".into(),
                    Some("offline") => "On, can't reach the relay. Retrying…".into(),
                    _ => "On, connecting to the relay…".into(),
                };
            }
            let host = status.local_url.as_deref().and_then(|url| url_host(url, false)).unwrap_or_else(|| "127.0.0.1".into());
            format!("{} only — {host}", this_computer_title())
        }
    }
}

/// `phoneLanLine`.
pub fn phone_lan_line(status: &PhoneStatus) -> Option<String> {
    let lan = status.lan.as_ref()?;
    Some(if !lan.enabled {
        "Off".into()
    } else if let Some(error) = &lan.error {
        format!("Couldn't listen on the local network: {error}")
    } else if lan.addresses.is_empty() {
        "Not connected to a local network".into()
    } else {
        format!("Reachable at {}", lan.addresses.join(", "))
    })
}

/// `cloudflarePhonesNote`.
pub fn cloudflare_phones_note(status: Option<&PhoneStatus>) -> Option<&'static str> {
    (status?.remote == "cloudflare").then_some("Phones on your Cloudflare tunnel keep access until Reset access.")
}

/// `pairingWindow`: open with the minutes left, or closed.
pub fn pairing_window(status: Option<&PhoneStatus>, now: i64) -> Option<(bool, i64)> {
    let left = status?.pairing_until? - now;
    Some(if left > 0 { (true, (left + 59_999) / 60_000) } else { (false, 0) })
}

/// `PairedDevice`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairedDevice {
    pub key: String,
    pub computer: bool,
    pub name: Option<String>,
    pub last_seen: Option<i64>,
    pub is_new: bool,
    /// `lan` or `relay` while connected.
    pub route: Option<String>,
}

impl PairedDevice {
    pub fn read_list(value: &Value) -> Vec<PairedDevice> {
        value
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|item| {
                        Some(PairedDevice {
                            key: item.get("key")?.as_str()?.to_owned(),
                            computer: item.get("kind").and_then(Value::as_str) == Some("computer"),
                            name: item.get("name").and_then(Value::as_str).map(str::to_owned),
                            last_seen: item.get("lastSeen").and_then(Value::as_f64).map(|at| at as i64),
                            is_new: item.get("isNew") == Some(&Value::Bool(true)),
                            route: item.get("route").and_then(Value::as_str).map(str::to_owned),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// `deviceName`.
    pub fn name(&self) -> String {
        self.name.clone().unwrap_or_else(|| if self.computer { "Computer" } else { "Phone" }.into())
    }

    /// `deviceSeenLine`.
    pub fn seen_line(&self, now: i64) -> String {
        match (self.route.as_deref(), self.last_seen) {
            (Some("lan"), _) => "Connected now, same network".into(),
            (Some("relay"), _) => "Connected now, relay".into(),
            (_, None) => "Not seen yet".into(),
            (_, Some(at)) => format!("Last seen {}", ago(at, now)),
        }
    }

    /// `removeDeviceQuestion`.
    pub fn remove_question(&self) -> String {
        format!("Remove {}? It can pair again from Pair a device.", self.name())
    }
}

/// `devicesByKind`: computers and phones, connected first, then the most recently seen.
pub fn by_kind(devices: &[PairedDevice]) -> (Vec<PairedDevice>, Vec<PairedDevice>) {
    let sorted = |computer: bool| {
        let mut list: Vec<PairedDevice> = devices.iter().filter(|d| d.computer == computer).cloned().collect();
        list.sort_by(|a, b| b.route.is_some().cmp(&a.route.is_some()).then(b.last_seen.unwrap_or(-1).cmp(&a.last_seen.unwrap_or(-1))));
        list
    };
    (sorted(true), sorted(false))
}

/// `BaguetteStatus`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Baguette {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub supported: bool,
    pub min_version: String,
    pub serving: bool,
}

impl Baguette {
    pub fn read(value: &Value) -> Option<Baguette> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        value.is_object().then(|| Baguette {
            found: value.get("found") == Some(&Value::Bool(true)),
            path: text("path"),
            version: text("version"),
            supported: value.get("supported") == Some(&Value::Bool(true)),
            min_version: text("minVersion").unwrap_or_default(),
            serving: value.get("serving") == Some(&Value::Bool(true)),
        })
    }

    /// `baguetteStatusLine`.
    pub fn line(&self) -> String {
        if !self.found {
            return "Baguette isn't installed. Install it with brew install baguette, then reopen Settings.".into();
        }
        if !self.supported {
            return format!(
                "Baguette {} is too old. Update it to {} or later with brew upgrade baguette.",
                self.version.as_deref().unwrap_or("of an unknown version"),
                self.min_version
            );
        }
        format!(
            "Baguette {} is installed{}.",
            self.version.as_deref().unwrap_or_default(),
            if self.serving { " and streaming now" } else { "" }
        )
    }
}

/// `SimlockSettings`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SimlockSettings {
    pub enabled: bool,
    pub saved_gateway_url: String,
    /// `settings`, `env` or `worker`.
    pub token_source: Option<String>,
    /// The detected gateway and whether a Simlock worker (else agent-device) points at it.
    pub detected: Option<(String, bool)>,
    pub max_leases: u32,
    pub max_lease_minutes: u32,
}

impl SimlockSettings {
    pub fn read(value: &Value) -> Option<SimlockSettings> {
        let detected = value
            .get("detected")
            .filter(|d| d.is_object())
            .and_then(|d| Some((d.get("gatewayUrl")?.as_str()?.to_owned(), d.get("source").and_then(Value::as_str) == Some("worker"))));
        value.is_object().then(|| SimlockSettings {
            enabled: value.get("enabled") == Some(&Value::Bool(true)),
            saved_gateway_url: value.get("savedGatewayUrl").and_then(Value::as_str).unwrap_or_default().to_owned(),
            token_source: value.get("tokenSource").and_then(Value::as_str).map(str::to_owned),
            detected,
            max_leases: value.get("maxLeases").and_then(Value::as_u64).unwrap_or(1) as u32,
            max_lease_minutes: value.get("maxLeaseMinutes").and_then(Value::as_u64).unwrap_or(60) as u32,
        })
    }

    /// The Agent token field's placeholder.
    pub fn token_hint(&self) -> &'static str {
        match self.token_source.as_deref() {
            Some("settings") => "Saved",
            Some(_) => "This Mac's Simlock token",
            None => "slk_...",
        }
    }

    /// The Gateway field's description.
    pub fn gateway_hint(&self) -> String {
        let using = match &self.detected {
            Some((url, worker)) => format!("this Mac's {} at {url}", if *worker { "Simlock worker" } else { "agent-device setup" }),
            None => "a Simlock worker started on this Mac".into(),
        };
        format!("A Simlock gateway or worker's address. Leave it empty to use {using}.")
    }

    /// Return a device after: the presets and the current value, in order.
    pub fn lease_minutes(&self) -> Vec<u32> {
        let mut all = vec![15, 30, 60, 120, 240];
        if !all.contains(&self.max_lease_minutes) {
            all.push(self.max_lease_minutes);
        }
        all.sort_unstable();
        all
    }
}

/// `15 min`, `2 h`.
pub fn minutes_label(minutes: u32) -> String {
    if minutes < 60 {
        format!("{minutes} min")
    } else if minutes.is_multiple_of(60) {
        format!("{} h", minutes / 60)
    } else {
        format!("{} h", minutes as f32 / 60.0)
    }
}

/// Devices at once's choices.
pub const MAX_LEASES: [u32; 6] = [1, 2, 3, 4, 6, 8];
