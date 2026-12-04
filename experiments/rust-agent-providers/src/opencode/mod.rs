//! OpenCode, through the local server every OpenCode Chat on this computer shares (`opencode-session.cjs`,
//! `opencode-server.cjs`, `opencode-events.cjs`, `opencode-model-list.cjs`).
pub mod events;
pub mod http;
pub mod js;
pub mod lease;
pub mod models;
pub mod permissions;
pub mod server;
pub mod start;
pub mod steps;
