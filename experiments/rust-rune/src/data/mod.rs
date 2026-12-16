//! Domain data: what the UI shows, independent of how it is drawn, in the shapes the daemon sends.
//!
//! | File          | Types                                                                            | TypeScript source                                                                             |
//! | ------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
//! | `provider.rs` | `Provider` (picker order: Codex, Claude, Antigravity, Kiro)                      | `ModelProvider` in `packages/shared/src/model.ts`; order and names in `shared/src/providers.mjs` |
//! | `project.rs`  | `Computer`, `ComputersSnapshot`, `ScopeKey`, `Project`, `ProjectKind`,           | `ComputerView`, `ComputersSnapshot`, `StateStamp`, `ProjectRead` in `apps/desktop/app/src/electron.d.ts`; |
//! |               | `OpenProject`, `StateStamp`, `StateRead`, `ScopeState`, `Worktree`, `DiffStat`   | `RecentProject` in `apps/desktop/app/src/lib/project-list.ts`; `OpenProject`, `CoordinatorState`, `Worktree` in `model.ts` |
//! | `chat.rs`     | `Chat`, `ChatSummary`, `Subagent`, `BackgroundTask`, `RoutineRef`, `Outcome`, ... | `AgentSession`, `ChatSummary`, `Subagent`, `BackgroundTask`, `QueuedMessage` in `model.ts`     |
//! | `runs.rs`     | `ChatRuns`, `AgentRun`, `PermissionRequest`, `QuestionRequest`                   | `AgentRun` in `packages/shared/src/agent-runs.d.mts`; `PermissionRequest`, `QuestionRequest` in `model.ts` |
//! | `message.rs`  | `ChatMessage`, `ChatContext`, `ChatStep`, `PageRequest`, `MessagePage`, ...      | `ChatMessage`, `ChatContext`, `ChatStep` in `model.ts`; `MessageChanges` in `electron.d.ts`    |
//! | `pr.rs`       | `PullRequest` (= `logic::prs`'s), `PullRequestSnapshot`                          | `PullRequest`, `PullRequestSnapshot` in `model.ts`                                             |
//! | `usage.rs`    | `UsageSnapshot`, `ProviderUsage` (around `logic::usage`'s `AccountUsage`)        | `UsageSnapshot`, `ProviderUsage`, `UsageWindow` in `model.ts`                                  |
//! | `color.rs`    | `Rgba` and `hex`: a colour as plain floats, for a fixture tile or a brand colour  |                                                                                               |
//! | `image.rs`    | `ImageData`, `ImageFormat`: an image's encoded bytes, decoded by the UI           | `project:image`                                                                               |
//! | `edge.rs`     | Conversions into the `src/logic` rules' input structs                            |                                                                                               |
//! | `send.rs`     | `Skill`, `OutgoingMessage`, `NewChatRequest`, `Action`, `Recorder`: the composer's writes | `ChatSendRequest`, `SkillOption` in `model.ts`                                                 |
//! | `actions.rs` | `ChatAction`, `ActionReply`, `Checkpoint`: what the Chat column asks a host to do | the daemon methods named on each variant |
//! | `transcript_fixture.rs` | The open Chat's long transcript: every message, step and context kind |  |
//! | `source.rs`   | The read-only [`DataSource`] trait, one method per daemon method                 | the daemon methods named on each method                                                       |
//! | `write.rs`    | [`HostWrite`]: the writes views send through [`DataSource::write`]                |                                                                                               |
//! | `settings_host/` | [`settings_host::MemoryHost`]: the daemon methods Settings pages call, kept in memory for the fixture | the daemon methods named in each file |
//! | `routines/`   | `Routine`, `Run`, `FlowStep`, `FlowRun`, `RoutineCall`; the fixture Routines and their memory store | `Routine`, `RoutineRun`, `RoutineFlow`, `FlowRun` in `model.ts`; the `routines:*` methods in `preload.cjs` |
//! | `fixture.rs`  | [`FixtureSource`]: three computers, their Projects and Chats, behind the trait   |                                                                                               |
//!
//! Where a `src/logic` module already had the full TypeScript shape, this module re-exports it instead of copying it
//! (`PullRequest`, `AgentQuestion`, `QuestionOption`, `StepKind`, `ContextUsage`, the usage windows and accounts,
//! the subagent transcript entries and progress). Where a rule reads only a few fields, its input struct stays in
//! `src/logic` and `edge.rs` builds it from the domain type, which is the one place the field lives.
//!
//! Plain data: no UI framework types, no I/O, no serde. Decoding the daemon's JSON into these types is the adapter's
//! (`experiments/rust-daemon-client`); `serde_json::Value` appears only where a message context kind is kept whole.
//! Views turn domain types into their own view models (the sidebar's `ChatRow`), so this module never depends on
//! `workspace/` or `ui/`.

mod actions;
mod btw;
mod canvas;
pub mod canvas_fixture;
mod chat;
mod color;
mod edge;
pub mod fixture;
mod image;
mod message;
pub mod panel;
mod pr;
mod project;
mod provider;
pub mod review;
pub mod routines;
mod runs;
mod send;
pub mod settings;
pub mod settings_host;
mod source;
pub mod terminal;
pub mod transcript_fixture;
mod usage;
mod write;

#[cfg(test)]
mod tests;

pub use actions::*;
pub use btw::*;
pub use canvas::*;
pub use chat::*;
pub use color::{Rgba, hex};
pub use fixture::FixtureSource;
pub use image::{ImageData, ImageFormat};
pub use message::*;
pub use pr::*;
pub use project::*;
pub use provider::Provider;
pub use runs::*;
pub use send::*;
pub use settings::{MemorySettings, SettingsMap};
pub use source::{
    DataFuture, DataSource, HOST_SETTINGS, MODELS, Picture, Polled, StillLoading, block_on, now, poll_once, ready, repo_step, then,
};
pub use usage::*;
pub use write::*;
