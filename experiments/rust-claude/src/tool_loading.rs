//! Which Milagre tools Claude Code loads up front, and the words its tool search finds the others by.
//! Ported from `packages/core/src/agents/tool-loading.cjs`; `tests/conformance.rs` compares the two.

/// The tools an agent needs before it has a reason to search for them.
pub const ALWAYS_LOADED: [&str; 5] = ["tasks_set", "task_update", "phase_set", "secrets_list", "request_secret"];

/// Extra search words for tools whose names don't say what they are for.
pub const SEARCH_HINTS: [(&str, &str); 15] = [
    ("design_show", "screen, mockup, wireframe, UI prototype"),
    ("design_apply", "revise a design"),
    ("artifact_show", "HTML page, report, explainer"),
    ("html_render", "chart or visual inside the reply"),
    ("delegate", "ask another Worktree's agent for changes"),
    ("create_advisor", "second opinion from another model"),
    ("chat_btw", "side question"),
    ("heartbeat_create", "recurring check on this Chat: PR, deploy, job"),
    ("routine_create", "scheduled or Linear-triggered runs"),
    ("orchestrator_send", "Angelo task"),
    ("simulator_attach", "show an iOS simulator or Android emulator"),
    ("browser_open", "Browser panel web page"),
    ("chat_document_attach", "Notion page"),
    ("validation_run", "Project checks: tests, lint"),
    ("import_scan", "T3 Code, Paseo, Orca"),
];

/// Whether `name` is loaded up front.
pub fn always_loaded(name: &str) -> bool {
    ALWAYS_LOADED.contains(&name)
}

/// The search words of `name`, when it has any.
pub fn search_hint(name: &str) -> Option<&'static str> {
    SEARCH_HINTS.iter().find(|(tool, _)| *tool == name).map(|(_, hint)| *hint)
}
