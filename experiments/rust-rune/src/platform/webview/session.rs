//! Where a page keeps its sign-ins (ADR-0013's sessions). Main keeps one Electron partition per computer:
//! `persist:milagre-browser` for this Mac, `persist:milagre-browser-computer-<hash>` for each paired one, whose
//! traffic leaves through that computer's SOCKS5 proxy. Here each is a Chromium request context whose profile folder
//! is named after the same partition ([`super::profiles`]), so every Chat of one computer shares its sign-ins, and
//! Sign out moves that computer to a fresh folder.

/// The name of this Mac's partition.
pub const THIS_COMPUTER: &str = "persist:milagre-browser";

/// A page's sign-ins and network route.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Session {
    /// The partition name its profile folder derives from; `None` keeps nothing (artifact pages).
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

    /// The profile folder's name: the partition without `persist:`; `None` for a session that keeps nothing.
    pub fn dir_name(&self) -> Option<&str> {
        let name = self.partition.as_deref()?;
        Some(name.strip_prefix("persist:").unwrap_or(name))
    }

    /// Whether two sessions keep the same sign-ins, whatever route their traffic takes.
    pub fn same_store(&self, other: &Session) -> bool {
        self.partition.is_some() && self.partition == other.partition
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
        assert_eq!(mac.dir_name(), Some("milagre-browser"));
        let tianxu = Session::for_computer("tianxu", Some(51000));
        assert_eq!(tianxu.dir_name(), Session::computer("tianxu", None).dir_name(), "the proxy port doesn't change the sign-ins");
        assert!(tianxu.same_store(&Session::computer("tianxu", None)));
        assert_ne!(tianxu.dir_name(), mac.dir_name());
        assert_ne!(tianxu.dir_name(), Session::for_computer("santo", None).dir_name());
        assert!(Session::isolated().dir_name().is_none());
        assert!(!Session::isolated().same_store(&Session::isolated()), "pages that keep nothing share nothing");
        let name = tianxu.dir_name().unwrap();
        assert!(name.starts_with("milagre-browser-computer-") && name.len() == "milagre-browser-computer-".len() + 24);
        assert!(!Session::computer("tianxu", None).partition.unwrap().contains("tianxu"));
    }
}
