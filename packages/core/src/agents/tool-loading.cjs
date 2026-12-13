const ALWAYS_LOADED = [
  { tool: "tasks_set", why: "The system prompt asks for a plan on any multi-step work, before the agent has a reason to search for it." },
  { tool: "task_update", why: "Marks each step of that plan as the agent works, unprompted." },
  { tool: "phase_set", why: "The system prompt asks the agent to move the Chat's phase as the work moves on, unprompted." },
  { tool: "secrets_list", why: "The system prompt sends the agent here first whenever a credential comes up." },
  { tool: "request_secret", why: "The only safe way to ask for a credential; without it at hand the agent asks in plain chat." },
];

const SEARCH_HINTS = {
  design_show: "screen, mockup, wireframe, UI prototype",
  design_apply: "revise a design",
  artifact_show: "HTML page, report, explainer",
  html_render: "chart or visual inside the reply",
  delegate: "ask another Worktree's agent for changes",
  create_advisor: "second opinion from another model",
  chat_btw: "side question",
  heartbeat_create: "recurring check on this Chat: PR, deploy, job",
  routine_create: "scheduled or Linear-triggered runs",
  orchestrator_send: "Angelo task",
  simulator_attach: "show an iOS simulator or Android emulator",
  browser_open: "Browser panel web page",
  chat_document_attach: "Notion page",
  validation_run: "Project checks: tests, lint",
  import_scan: "T3 Code, Paseo, Orca",
};

const alwaysLoaded = new Set(ALWAYS_LOADED.map((entry) => entry.tool));

function loading(name) {
  return { ...(alwaysLoaded.has(name) ? { alwaysLoad: true } : {}), ...(SEARCH_HINTS[name] ? { searchHint: SEARCH_HINTS[name] } : {}) };
}

function directExposure() {
  return Object.fromEntries(ALWAYS_LOADED.map((entry) => [entry.tool, "direct"]));
}

function toolSearchEnv(env) {
  return /^auto(?::\d+)?$/i.test(env.ENABLE_TOOL_SEARCH ?? "") ? { ENABLE_TOOL_SEARCH: "true" } : {};
}

module.exports = { ALWAYS_LOADED, SEARCH_HINTS, directExposure, loading, toolSearchEnv };
