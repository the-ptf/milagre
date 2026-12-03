//! Commands enabled only by the explicit synthetic-provider composition.
pub const METHODS: &[&str] = &[
    "chat:send",
    "chat:send-status",
    "chat:all-messages",
    "chat:search",
    "chat:subagent",
    "chat:queue-send",
    "chat:queue-remove",
    "agent:interrupt",
];

/// Chat lifecycle and account commands of the same composition (`lifecycle.rs`).
pub const LIFECYCLE: &[&str] = &[
    "chat:delete",
    "chat:reload",
    "chat:fork",
    "chat:detach",
    "subagent:stop",
    "chat:limit-switch",
    "chat:limit-resume",
    "chat:limit-resume:cancel",
    "accounts:list",
    "accounts:scope",
    "accounts:select",
    "accounts:assign",
];
