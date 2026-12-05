//! `apps/daemon/src/devices.cjs` `createDevices`, with the clock passed to each call. Same file, same normalization
//! on read (unknown fields dropped, invalid entries skipped, last 32 kept), same write after the same operations, and
//! the same refusal of an unreadable store: loading fails, nothing is written, and the next call reads again.
use super::{assert_private, read_json, write_private, ProfileError, Result};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_DEVICES: usize = 32;
const SEEN_WRITE_MS: f64 = 60_000.0;
const CLAIM_MS: f64 = 60_000.0;
pub const DEVICES_FILE: &str = "devices.json";
pub const LEGACY_FILE: &str = "relay-phones.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Phone,
    Computer,
}
impl Kind {
    pub fn parse(kind: &str) -> Option<Self> {
        match kind {
            "phone" => Some(Self::Phone),
            "computer" => Some(Self::Computer),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Phone => "phone",
            Self::Computer => "computer",
        }
    }
}

/// A paired device as `devices.json` keeps it. Times are JavaScript numbers (ms since the epoch).
#[derive(Clone, Debug, PartialEq)]
pub struct Device {
    pub key: String,
    pub kind: Kind,
    pub name: Option<String>,
    pub paired_at: Option<f64>,
    pub last_seen: Option<f64>,
    pub is_new: bool,
    pub announced: bool,
}
impl Device {
    fn read(value: &Value) -> Option<Self> {
        let time = |field: &str| value.get(field).and_then(Value::as_f64);
        Some(Self {
            key: value.get("key")?.as_str()?.to_owned(),
            kind: Kind::parse(value.get("kind")?.as_str()?)?,
            name: value
                .get("name")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
                .map(str::to_owned),
            paired_at: time("pairedAt"),
            last_seen: time("lastSeen"),
            is_new: value.get("isNew") == Some(&Value::Bool(true)),
            announced: value.get("announced") != Some(&Value::Bool(false)),
        })
    }
    fn to_value(&self) -> Value {
        let mut map = Map::new();
        map.insert("key".into(), self.key.clone().into());
        map.insert("kind".into(), self.kind.as_str().into());
        map.insert(
            "name".into(),
            self.name.clone().map_or(Value::Null, Value::String),
        );
        map.insert("pairedAt".into(), number(self.paired_at));
        map.insert("lastSeen".into(), number(self.last_seen));
        map.insert("isNew".into(), self.is_new.into());
        map.insert("announced".into(), self.announced.into());
        Value::Object(map)
    }
}
fn number(value: Option<f64>) -> Value {
    value.map_or(Value::Null, Value::from)
}

/// `takeNotices`' result; its devices are listed without `announced`, as Node's `shown` drops it.
#[derive(Debug, PartialEq)]
pub struct Notices {
    pub claim: Option<String>,
    pub devices: Vec<Device>,
}

pub struct Devices {
    file: PathBuf,
    legacy: PathBuf,
    devices: Vec<Device>,
    removed: IndexMap<String, f64>,
    loaded: bool,
    written_at: f64,
    claims: HashMap<String, (String, f64)>,
    next_claim: u64,
}
impl Devices {
    pub fn new(dir: &Path) -> Self {
        Self {
            file: dir.join(DEVICES_FILE),
            legacy: dir.join(LEGACY_FILE),
            devices: Vec::new(),
            removed: IndexMap::new(),
            loaded: false,
            written_at: f64::NEG_INFINITY,
            claims: HashMap::new(),
            next_claim: 0,
        }
    }
    fn write(&self) -> Result<()> {
        let devices: Vec<Value> = self.devices.iter().map(Device::to_value).collect();
        let removed: Vec<Value> = self
            .removed
            .iter()
            .map(|(key, at)| json!({ "key": key, "removedAt": at }))
            .collect();
        write_private(
            &self.file,
            &json!({ "devices": devices, "removed": removed }),
        )
    }
    fn legacy_devices(&self) -> Option<Vec<Device>> {
        assert_private(&self.legacy).ok()?;
        let Value::Array(phones) = read_json(&self.legacy).ok()?.get("phones")?.clone() else {
            return None;
        };
        let keys: Vec<String> = phones
            .into_iter()
            .filter_map(|key| key.as_str().map(str::to_owned))
            .collect();
        let start = keys.len().saturating_sub(MAX_DEVICES);
        Some(
            keys[start..]
                .iter()
                .map(|key| Device {
                    key: key.clone(),
                    kind: Kind::Phone,
                    name: None,
                    paired_at: None,
                    last_seen: None,
                    is_new: false,
                    announced: true,
                })
                .collect(),
        )
    }
    fn read(&mut self) -> Result<()> {
        let value = match assert_private(&self.file).and_then(|()| read_json(&self.file)) {
            Ok(value) => value,
            Err(ProfileError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => {
                let migrated = self.legacy_devices();
                self.removed = IndexMap::new();
                let Some(migrated) = migrated else {
                    self.devices = Vec::new();
                    return Ok(());
                };
                self.devices = migrated;
                if self.write().is_ok() {
                    let _ = fs::remove_file(&self.legacy);
                }
                return Ok(());
            }
            Err(e) => {
                return Err(ProfileError::Unreadable {
                    file: DEVICES_FILE,
                    reason: e.to_string(),
                })
            }
        };
        let mut removed = IndexMap::new();
        if let Some(Value::Array(entries)) = value.get("removed") {
            for entry in entries {
                if let (Some(key), Some(at)) = (
                    entry.get("key").and_then(Value::as_str),
                    entry.get("removedAt").and_then(Value::as_f64),
                ) {
                    removed.insert(key.to_owned(), at);
                }
            }
        }
        let devices: Vec<Device> = match value.get("devices") {
            Some(Value::Array(items)) => items.iter().filter_map(Device::read).collect(),
            _ => Vec::new(),
        };
        let start = devices.len().saturating_sub(MAX_DEVICES);
        self.devices = devices[start..].to_vec();
        self.removed = removed;
        Ok(())
    }
    /// `load`: reads the file again. On failure the store stays unloaded and every later call tries again.
    pub fn load(&mut self) -> Result<()> {
        self.loaded = false;
        self.read()?;
        self.loaded = true;
        Ok(())
    }
    fn ready(&mut self) -> Result<()> {
        if self.loaded {
            Ok(())
        } else {
            self.load()
        }
    }
    fn find(&self, key: &str) -> Option<usize> {
        self.devices.iter().position(|d| d.key == key)
    }
    pub fn is_known(&self, key: &str) -> bool {
        self.find(key).is_some()
    }
    pub fn count(&self) -> usize {
        self.devices.len()
    }
    pub fn list(&self) -> &[Device] {
        &self.devices
    }
    pub fn removed(&self) -> impl Iterator<Item = (&str, f64)> {
        self.removed.iter().map(|(k, at)| (k.as_str(), *at))
    }
    pub fn removed_at(&self, key: &str) -> Option<f64> {
        self.removed.get(key).copied()
    }
    pub fn kind_of(&self, key: &str) -> Option<Kind> {
        self.find(key).map(|i| self.devices[i].kind)
    }
    pub fn add(&mut self, key: &str, kind: Kind, name: Option<&str>, now: f64) -> Result<()> {
        self.ready()?;
        let previous = self.find(key).map(|i| self.devices[i].clone());
        let phone = kind == Kind::Phone;
        let device = Device {
            key: key.to_owned(),
            kind,
            name: name
                .map(str::to_owned)
                .or_else(|| previous.as_ref().and_then(|p| p.name.clone())),
            paired_at: previous.and_then(|p| p.paired_at).or(Some(now)),
            last_seen: Some(now),
            is_new: phone,
            announced: !phone,
        };
        self.devices.retain(|d| d.key != key);
        self.devices.push(device);
        let start = self.devices.len().saturating_sub(MAX_DEVICES);
        self.devices.drain(..start);
        self.removed.shift_remove(key);
        self.claims.remove(key);
        self.written_at = now;
        self.write()
    }
    pub fn seen(&mut self, key: &str, name: Option<&str>, now: f64) -> Result<()> {
        self.ready()?;
        let Some(i) = self.find(key) else {
            return Ok(());
        };
        let device = &mut self.devices[i];
        let renamed = name.is_some_and(|n| Some(n) != device.name.as_deref());
        device.last_seen = Some(now);
        if renamed {
            device.name = name.map(str::to_owned);
        }
        if !renamed && now - self.written_at < SEEN_WRITE_MS {
            return Ok(());
        }
        self.written_at = now;
        self.write()
    }
    pub fn take_notices(&mut self, now: f64) -> Result<Notices> {
        self.ready()?;
        let held = |claims: &HashMap<String, (String, f64)>, key: &str| {
            claims.get(key).is_some_and(|(_, at)| now - at < CLAIM_MS)
        };
        let due: Vec<Device> = self
            .devices
            .iter()
            .filter(|d| !d.announced && !held(&self.claims, &d.key))
            .cloned()
            .collect();
        if due.is_empty() {
            return Ok(Notices {
                claim: None,
                devices: Vec::new(),
            });
        }
        self.next_claim += 1;
        let claim = format!("n{}", self.next_claim);
        for device in &due {
            self.claims.insert(device.key.clone(), (claim.clone(), now));
        }
        Ok(Notices {
            claim: Some(claim),
            devices: due,
        })
    }
    fn claimed(&self, key: &str, claim: &str) -> bool {
        self.claims.get(key).is_some_and(|(id, _)| id == claim)
    }
    pub fn confirm_notices(&mut self, claim: &str) -> Result<usize> {
        self.ready()?;
        let confirmed: Vec<usize> = (0..self.devices.len())
            .filter(|&i| !self.devices[i].announced && self.claimed(&self.devices[i].key, claim))
            .collect();
        if confirmed.is_empty() {
            return Ok(0);
        }
        for &i in &confirmed {
            self.devices[i].announced = true;
        }
        if let Err(e) = self.write() {
            for &i in &confirmed {
                self.devices[i].announced = false;
            }
            return Err(e);
        }
        for &i in &confirmed {
            let key = self.devices[i].key.clone();
            if self.claimed(&key, claim) {
                self.claims.remove(&key);
            }
        }
        Ok(confirmed.len())
    }
    pub fn release_notices(&mut self, claim: &str) {
        self.claims.retain(|_, (id, _)| id != claim);
    }
    pub fn acknowledge(&mut self, keys: &[&str]) -> Result<usize> {
        self.ready()?;
        let changed: Vec<usize> = (0..self.devices.len())
            .filter(|&i| self.devices[i].is_new && keys.contains(&self.devices[i].key.as_str()))
            .collect();
        if changed.is_empty() {
            return Ok(0);
        }
        for &i in &changed {
            self.devices[i].is_new = false;
        }
        if let Err(e) = self.write() {
            for &i in &changed {
                self.devices[i].is_new = true;
            }
            return Err(e);
        }
        Ok(changed.len())
    }
    pub fn remove(&mut self, key: &str, now: f64) -> Result<bool> {
        self.ready()?;
        if self.find(key).is_none() {
            return Ok(false);
        }
        self.devices.retain(|d| d.key != key);
        self.removed.shift_remove(key);
        self.removed.insert(key.to_owned(), now);
        while self.removed.len() > MAX_DEVICES {
            self.removed.shift_remove_index(0);
        }
        self.write()?;
        Ok(true)
    }
    pub fn clear(&mut self) -> Result<()> {
        self.ready()?;
        self.devices.clear();
        self.removed = IndexMap::new();
        self.claims.clear();
        self.write()
    }
}
