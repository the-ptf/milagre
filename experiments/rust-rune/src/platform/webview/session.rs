//! Where a page keeps its sign-ins (ADR-0013's sessions). Main keeps one Electron partition per computer:
//! `persist:milagre-browser` for this Mac, `persist:milagre-browser-computer-<hash>` for each paired one, whose
//! traffic leaves through that computer's SOCKS5 proxy. Here each is a WebKit data store with a stable
//! identifier derived from the same name, so every Chat of one computer shares its sign-ins, and Sign out removes
//! that store.

/// The name of this Mac's partition.
pub const THIS_COMPUTER: &str = "persist:milagre-browser";

/// A page's sign-ins and network route.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Session {
    /// The partition name the store derives from; `None` keeps nothing (artifact pages).
    pub partition: Option<String>,
    /// The local SOCKS5 port the page's traffic goes through, for another computer's pages.
    pub proxy: Option<u16>,
}

impl Session {
    /// This Mac's shared session.
    pub fn this_computer() -> Session {
        Session { partition: Some(THIS_COMPUTER.to_owned()), proxy: None }
    }

    /// A paired computer's shared session, its traffic through `proxy`.
    pub fn computer(id: &str, proxy: Option<u16>) -> Session {
        Session { partition: Some(format!("persist:milagre-browser-computer-{}", short_hash(id))), proxy }
    }

    /// The session of a Chat on `computer` (`local` for this Mac).
    pub fn for_computer(computer: &str, proxy: Option<u16>) -> Session {
        if computer.is_empty() || computer == crate::data::LOCAL { Session::this_computer() } else { Session::computer(computer, proxy) }
    }

    /// A session that keeps nothing, for agent-written pages.
    pub fn isolated() -> Session {
        Session { partition: None, proxy: None }
    }

    /// The WebKit data store this session lives in: a version 4 UUID from the partition name.
    pub fn store(&self) -> Option<[u8; 16]> {
        let name = self.partition.as_deref()?;
        let mut id = [0u8; 16];
        id[..8].copy_from_slice(&fnv(name, 0xcbf2_9ce4_8422_2325).to_be_bytes());
        id[8..].copy_from_slice(&fnv(name, 0x6c62_272e_07bb_0142).to_be_bytes());
        id[6] = (id[6] & 0x0f) | 0x40;
        id[8] = (id[8] & 0x3f) | 0x80;
        Some(id)
    }
}

fn fnv(text: &str, seed: u64) -> u64 {
    text.bytes().fold(seed, |hash, byte| (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3))
}

/// 24 hex characters naming a computer, as main's `sha256(computerId).slice(0, 24)` does in spirit: stable and
/// not the id itself.
fn short_hash(id: &str) -> String {
    format!("{:016x}{:08x}", fnv(id, 0xcbf2_9ce4_8422_2325), fnv(id, 0x84222325) as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_computer_has_one_stable_store() {
        let mac = Session::for_computer("local", None);
        assert_eq!(mac, Session::this_computer());
        assert_eq!(mac.store(), Session::this_computer().store());
        let tianxu = Session::for_computer("tianxu", Some(51000));
        assert_eq!(tianxu.store(), Session::computer("tianxu", None).store(), "the proxy port doesn't change the sign-ins");
        assert_ne!(tianxu.store(), mac.store());
        assert_ne!(tianxu.store(), Session::for_computer("santo", None).store());
        assert!(Session::isolated().store().is_none());
        let id = mac.store().unwrap();
        assert_eq!(id[6] >> 4, 4, "a version 4 UUID");
        assert!(!Session::computer("tianxu", None).partition.unwrap().contains("tianxu"));
    }
}
