//! The review panels: Changes, with the PR inside it, as the Changes dock card's content ([`changes`], [`pr`]), and
//! the diff that takes the Chat card's place ([`diff`]). The Browser card's tabs, address bar and page ([`browser`]).
//! The Simulator card and its pill's popover ([`simulator`]).

pub mod browser;
pub mod changes;
pub mod designs;
pub mod diff;
pub mod pr;
pub mod simulator;
pub mod terminal;
