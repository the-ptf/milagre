//! The phone pairing state the Node daemon keeps in a data directory, read and written in Node's exact files,
//! formats, modes and replace-by-rename writes: `relay-identity.json`, `relay-retired.json`, `relay-draining.json`
//! (`relay-identity.cjs`), `mobile.json` (`phone.cjs`) and `devices.json` with its `relay-phones.json` migration
//! (`devices.cjs`). Pairing windows, pending desktop approvals and connection generations live only in Node's memory,
//! so a restart (of either owner) starts with the window closed and no approval pending.
mod devices;
mod json;

use crate::host_proof::HostSigner;
use crate::{PublicKey, SecretKey};
pub use devices::{Device, Devices, Kind, Notices};
use rand_core::{CryptoRng, RngCore};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha512};
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub const IDENTITY_FILE: &str = "relay-identity.json";
pub const RETIRED_FILE: &str = "relay-retired.json";
pub const DRAINING_FILE: &str = "relay-draining.json";
pub const MOBILE_FILE: &str = "mobile.json";
const MAX_RETIRED: usize = 3;
const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

#[derive(Debug, thiserror::Error)]
pub enum ProfileError {
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error("Private path must not be a symlink: {0}")]
    Symlink(PathBuf),
    #[error("Private path must be owned by you with permissions {mode}: {path}")]
    NotPrivate { path: PathBuf, mode: &'static str },
    #[error("Unable to read {file}: {reason}")]
    Unreadable { file: &'static str, reason: String },
    #[error("phone access is off or has no pairing token")]
    Disabled,
}
pub type Result<T> = std::result::Result<T, ProfileError>;

/// `@milagre/core/private-files` `assertPrivate` on macOS and Linux.
pub(crate) fn assert_private(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return Err(ProfileError::Symlink(path.to_owned()));
    }
    let (want, mode) = if meta.is_dir() {
        (0o700, "0700")
    } else {
        (0o600, "0600")
    };
    if meta.uid() != rustix::process::getuid().as_raw() || meta.mode() & 0o777 != want {
        return Err(ProfileError::NotPrivate {
            path: path.to_owned(),
            mode,
        });
    }
    Ok(())
}

fn not_found(error: &ProfileError) -> bool {
    matches!(error, ProfileError::Io(e) if e.kind() == io::ErrorKind::NotFound)
}

/// Node reads with `fs.readFile(file, "utf8")`, which replaces invalid UTF-8 rather than failing.
fn read_json(path: &Path) -> Result<Value> {
    let bytes = fs::read(path)?;
    serde_json::from_str(&String::from_utf8_lossy(&bytes)).map_err(|e| ProfileError::Unreadable {
        file: "JSON",
        reason: e.to_string(),
    })
}

/// `relay-identity.cjs` `writePrivate`: a 0700 parent, an exclusive 0600 `<file>.<16 hex>.tmp`, rename over the file,
/// and the temporary file removed whatever happened. The temporary file is also synced before the rename, which Node
/// skips; nothing observable differs.
pub(crate) fn write_private(file: &Path, value: &Value) -> Result<()> {
    let parent = file.parent().unwrap_or(Path::new("."));
    DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(parent)?;
    let mut suffix = [0u8; 8];
    rand_core::OsRng.fill_bytes(&mut suffix);
    let hex: String = suffix.iter().map(|b| format!("{b:02x}")).collect();
    let mut name = file.as_os_str().to_owned();
    name.push(format!(".{hex}.tmp"));
    let temporary = PathBuf::from(name);
    let result = (|| -> Result<()> {
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temporary)?;
        out.write_all(json::stringify(value).as_bytes())?;
        out.sync_all()?;
        fs::rename(&temporary, file)?;
        Ok(())
    })();
    match fs::remove_file(&temporary) {
        Err(e) if e.kind() != io::ErrorKind::NotFound && result.is_ok() => Err(e.into()),
        _ => result,
    }
}

/// `relay-crypto.mjs` `b64url`.
pub fn b64url(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    URL_SAFE_NO_PAD.encode(bytes)
}
/// `relay-crypto.mjs` `fromB64url`: any length, trailing bits dropped, only the alphabet checked.
pub fn from_b64url(text: &str) -> Option<Vec<u8>> {
    let mut bytes = Vec::with_capacity(text.len() * 3 / 4);
    let (mut bits, mut value) = (0u32, 0u32);
    for c in text.bytes() {
        let digit = ALPHABET.iter().position(|a| *a == c)? as u32;
        value = (value << 6) | digit;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((value >> bits) as u8);
        }
        value &= (1 << bits) - 1;
    }
    Some(bytes)
}
/// `hostIdOf`, over a key of any length as Node computes it for retired keys.
pub fn host_id_of(sign_public: &[u8]) -> String {
    b64url(&Sha512::digest(sign_public)[..16])
}

/// The current identity: the Ed25519 key the relay room is proven with and the NaCl box key phones encrypt to.
pub struct Identity {
    host_id: String,
    sign_public: [u8; 32],
    sign_secret: [u8; 64],
    box_secret: SecretKey,
}
impl Identity {
    pub fn host_id(&self) -> &str {
        &self.host_id
    }
    pub fn sign_public(&self) -> [u8; 32] {
        self.sign_public
    }
    pub fn box_public(&self) -> PublicKey {
        self.box_secret.public_key()
    }
    pub fn box_secret(&self) -> SecretKey {
        self.box_secret.clone()
    }
    pub fn signer(&self) -> HostSigner {
        let mut seed = [0u8; 32];
        seed.copy_from_slice(&self.sign_secret[..32]);
        HostSigner::from_seed(&seed)
    }
    fn to_value(&self) -> Value {
        json!({
            "sign": { "publicKey": b64url(&self.sign_public), "secretKey": b64url(&self.sign_secret) },
            "box": { "publicKey": b64url(self.box_public().as_bytes()), "secretKey": b64url(&self.box_secret.to_bytes()) },
        })
    }
    fn generate(rng: &mut (impl RngCore + CryptoRng)) -> Self {
        let mut seed = [0u8; 32];
        rng.fill_bytes(&mut seed);
        let sign_public = HostSigner::from_seed(&seed).public_key();
        let mut sign_secret = [0u8; 64];
        sign_secret[..32].copy_from_slice(&seed);
        sign_secret[32..].copy_from_slice(&sign_public);
        let mut box_bytes = [0u8; 32];
        rng.fill_bytes(&mut box_bytes);
        Self {
            host_id: crate::host_proof::host_id(&sign_public),
            sign_public,
            sign_secret,
            box_secret: SecretKey::from_bytes(box_bytes),
        }
    }
    /// Node's `decode` plus the checks Node defers until it signs or opens a box: exact key lengths, and public keys
    /// that belong to their secret keys. A file that fails them is refused and left as it is.
    fn from_value(value: &Value) -> Result<Self> {
        let bad = |reason: &str| ProfileError::Unreadable {
            file: IDENTITY_FILE,
            reason: reason.into(),
        };
        let key = |pair: &str, field: &str| -> Result<Vec<u8>> {
            value
                .get(pair)
                .and_then(|p| p.get(field))
                .and_then(Value::as_str)
                .and_then(from_b64url)
                .ok_or_else(|| bad("missing or malformed key"))
        };
        let sign_public: [u8; 32] = key("sign", "publicKey")?
            .try_into()
            .map_err(|_| bad("signing public key is not 32 bytes"))?;
        let sign_secret: [u8; 64] = key("sign", "secretKey")?
            .try_into()
            .map_err(|_| bad("signing secret key is not 64 bytes"))?;
        let box_public: [u8; 32] = key("box", "publicKey")?
            .try_into()
            .map_err(|_| bad("box public key is not 32 bytes"))?;
        let box_secret: [u8; 32] = key("box", "secretKey")?
            .try_into()
            .map_err(|_| bad("box secret key is not 32 bytes"))?;
        let mut seed = [0u8; 32];
        seed.copy_from_slice(&sign_secret[..32]);
        let derived = HostSigner::from_seed(&seed).public_key();
        if derived != sign_public || sign_secret[32..] != sign_public {
            return Err(bad("signing keys do not match"));
        }
        let box_secret = SecretKey::from_bytes(box_secret);
        if box_secret.public_key().as_bytes() != &box_public {
            return Err(bad("box keys do not match"));
        }
        Ok(Self {
            host_id: crate::host_proof::host_id(&sign_public),
            sign_public,
            sign_secret,
            box_secret,
        })
    }
}

/// `readIdentity`: a missing file makes a new identity; any other failure (not private, unreadable, malformed) is an
/// error and the file is left alone, so a broken file never silently unpairs every phone.
pub fn read_identity(dir: &Path, rng: &mut (impl RngCore + CryptoRng)) -> Result<Identity> {
    let file = dir.join(IDENTITY_FILE);
    match assert_private(&file).and_then(|()| read_json(&file)) {
        Ok(value) => Identity::from_value(&value),
        Err(e) if not_found(&e) => rotate_identity(dir, Rotation::default(), rng),
        Err(e) => Err(e),
    }
}

/// `rotateIdentity`'s options. Zero means "not given", as Node's truthiness check reads it.
#[derive(Clone, Copy, Debug, Default)]
pub struct Rotation {
    pub retire_until: Option<f64>,
    pub drain_until: Option<f64>,
    pub now: f64,
}

/// `rotateIdentity` (a Reset): keeps the old signing key in `relay-retired.json` (last three) and/or
/// `relay-draining.json` exactly as Node rewrites them, then writes a new identity.
pub fn rotate_identity(
    dir: &Path,
    rotation: Rotation,
    rng: &mut (impl RngCore + CryptoRng),
) -> Result<Identity> {
    let given = |v: Option<f64>| v.filter(|v| *v != 0.0 && !v.is_nan());
    let (retire, drain) = (given(rotation.retire_until), given(rotation.drain_until));
    if retire.is_some() || drain.is_some() {
        let old = read_json(&dir.join(IDENTITY_FILE))
            .ok()
            .and_then(|v| v.get("sign").cloned())
            .filter(truthy);
        if let Some(old) = old {
            let old_public = old.get("publicKey").cloned();
            let keep = |entry: &Value| {
                until(entry).is_some_and(|u| u > rotation.now)
                    && entry.get("sign").and_then(|s| s.get("publicKey")) != old_public.as_ref()
            };
            if let Some(until) = retire {
                let mut kept: Vec<Value> = read_keys_raw(&dir.join(RETIRED_FILE), "retired")
                    .into_iter()
                    .filter(keep)
                    .collect();
                kept.push(json!({ "sign": old, "until": until }));
                let kept = kept.split_off(kept.len().saturating_sub(MAX_RETIRED));
                write_private(&dir.join(RETIRED_FILE), &json!({ "retired": kept }))?;
            }
            if let Some(until) = drain {
                let mut kept: Vec<Value> = read_keys_raw(&dir.join(DRAINING_FILE), "draining")
                    .into_iter()
                    .filter(keep)
                    .collect();
                kept.push(json!({ "sign": old, "until": until }));
                write_private(&dir.join(DRAINING_FILE), &json!({ "draining": kept }))?;
            }
        }
    }
    let identity = Identity::generate(rng);
    write_private(&dir.join(IDENTITY_FILE), &identity.to_value())?;
    Ok(identity)
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
fn until(entry: &Value) -> Option<f64> {
    entry.get("until").and_then(Value::as_f64)
}

/// `readKeysRaw`: entries with string keys and a finite `until`, kept as raw JSON; any failure reads as none.
fn read_keys_raw(file: &Path, field: &str) -> Vec<Value> {
    let Ok(Value::Object(mut value)) = read_json(file) else {
        return Vec::new();
    };
    let Some(Value::Array(entries)) = value.remove(field) else {
        return Vec::new();
    };
    entries
        .into_iter()
        .filter(|entry| {
            let sign = entry.get("sign");
            sign.and_then(|s| s.get("publicKey"))
                .is_some_and(Value::is_string)
                && sign
                    .and_then(|s| s.get("secretKey"))
                    .is_some_and(Value::is_string)
                && until(entry).is_some()
        })
        .collect()
}

/// A replaced identity still held for its relay room: retired ones tell old phones this computer was reset,
/// draining ones hand over webhook deliveries.
#[derive(Debug, Clone, PartialEq)]
pub struct HeldKey {
    pub host_id: String,
    pub sign_public: Vec<u8>,
    pub sign_secret: Vec<u8>,
    pub until: f64,
}
fn decode_entries(entries: Vec<Value>, now: f64) -> Vec<HeldKey> {
    entries
        .into_iter()
        .filter_map(|entry| {
            let until = until(&entry).filter(|u| *u > now)?;
            let sign = entry.get("sign")?;
            let public = from_b64url(sign.get("publicKey")?.as_str()?)?;
            let secret = from_b64url(sign.get("secretKey")?.as_str()?)?;
            Some(HeldKey {
                host_id: host_id_of(&public),
                sign_public: public,
                sign_secret: secret,
                until,
            })
        })
        .collect()
}
/// `readRetired`.
pub fn read_retired(dir: &Path, now: f64) -> Vec<HeldKey> {
    decode_entries(read_keys_raw(&dir.join(RETIRED_FILE), "retired"), now)
}
/// `readDraining`.
pub fn read_draining(dir: &Path, now: f64) -> Vec<HeldKey> {
    decode_entries(read_keys_raw(&dir.join(DRAINING_FILE), "draining"), now)
}
/// `dropDraining`: rewrites only when an entry goes (undecodable entries go too).
pub fn drop_draining(dir: &Path, host_id: &str) -> Result<()> {
    let file = dir.join(DRAINING_FILE);
    let entries = read_keys_raw(&file, "draining");
    let before = entries.len();
    let kept: Vec<Value> = entries
        .into_iter()
        .filter(|entry| {
            entry
                .get("sign")
                .and_then(|s| s.get("publicKey"))
                .and_then(Value::as_str)
                .and_then(from_b64url)
                .is_some_and(|public| host_id_of(&public) != host_id)
        })
        .collect();
    if kept.len() != before {
        write_private(&file, &json!({ "draining": kept }))?;
    }
    Ok(())
}

/// `mobile.json`: `{ enabled, token, lan }`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MobileConfig {
    pub enabled: bool,
    pub token: Option<String>,
    pub lan: bool,
}
impl Default for MobileConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            token: None,
            lan: true,
        }
    }
}
fn valid_token(token: &str) -> bool {
    token.len() == 64
        && token
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
/// `phone.cjs` `load`: an unreadable file reads as phone access off with no token. A token that isn't a JSON string
/// counts as none (Node's regex test would stringify a one-element array).
pub fn read_mobile(dir: &Path) -> MobileConfig {
    let Ok(Value::Object(value)) = read_json(&dir.join(MOBILE_FILE)) else {
        return MobileConfig::default();
    };
    let token = value
        .get("token")
        .and_then(Value::as_str)
        .filter(|t| valid_token(t))
        .map(str::to_owned);
    MobileConfig {
        enabled: value.get("enabled") == Some(&Value::Bool(true)) && token.is_some(),
        token,
        lan: value.get("lan") != Some(&Value::Bool(false)),
    }
}
/// `phone.cjs` `save`.
pub fn save_mobile(dir: &Path, config: &MobileConfig) -> Result<()> {
    let mut value = Map::new();
    value.insert("enabled".into(), config.enabled.into());
    value.insert(
        "token".into(),
        config.token.clone().map_or(Value::Null, Value::String),
    );
    value.insert("lan".into(), config.lan.into());
    write_private(&dir.join(MOBILE_FILE), &Value::Object(value))
}
/// `setEnabled(true)`'s file change: a new token when there is none.
pub fn enable_mobile(dir: &Path, rng: &mut (impl RngCore + CryptoRng)) -> Result<MobileConfig> {
    let mut config = read_mobile(dir);
    config.enabled = true;
    if config.token.is_none() {
        let mut bytes = [0u8; 32];
        rng.fill_bytes(&mut bytes);
        config.token = Some(bytes.iter().map(|b| format!("{b:02x}")).collect());
    }
    save_mobile(dir, &config)?;
    Ok(config)
}

/// Everything a running phone host reads from the data directory, in Node's launch order: `mobile.json`, the
/// identity (made when missing, as `readIdentity`), then `devices.json` (an unreadable store fails the start).
pub struct PhoneProfile {
    pub dir: PathBuf,
    pub token: String,
    pub lan: bool,
    pub identity: Identity,
    pub devices: Devices,
}
impl PhoneProfile {
    pub fn open(dir: &Path, rng: &mut (impl RngCore + CryptoRng)) -> Result<Self> {
        let mobile = read_mobile(dir);
        let token = match (mobile.enabled, mobile.token) {
            (true, Some(token)) => token,
            _ => return Err(ProfileError::Disabled),
        };
        let identity = read_identity(dir, rng)?;
        let mut devices = Devices::new(dir);
        devices.load()?;
        Ok(Self {
            dir: dir.to_owned(),
            token,
            lan: mobile.lan,
            identity,
            devices,
        })
    }
}

#[cfg(test)]
mod tests;
