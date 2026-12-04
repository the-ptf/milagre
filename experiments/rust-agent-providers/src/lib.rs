//! Provider adapters for the Rust ChatHost beyond Claude and Codex: Antigravity, Kiro and Grok over ACP, OpenCode's
//! HTTP server and Pi's RPC mode. Each is a [`milagre_owner_store::chat_host::Provider`] built on [`adapter::Adapter`],
//! which owns the event queue, the per-Chat session tasks and their generations; a provider module drives only its
//! own protocol. Behaviour follows the Node session classes in `packages/core/src/agents`.

pub mod acp;
pub mod adapter;
pub mod messages;
pub mod opencode;
pub mod pending;
pub mod pi;
