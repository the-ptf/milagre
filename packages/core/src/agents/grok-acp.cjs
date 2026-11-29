const { resolveGrokModel } = require("@milagre/shared/grok-models");

// Grok is xAI's coding agent (the Grok Build CLI, `grok`) over ACP; see docs/providers.md. This is everything
// AcpSession needs to know about it.

// `--permission-mode default` holds Grok at its ask mode on every process, new and resumed. Grok runs from Milagre's
// profile, whose hook sends every call except reads to session/request_permission (grok-profile.cjs); Milagre's mode
// decides what reaches a card.
const ACP_ARGS = ["--permission-mode", "default", "agent", "stdio"];

// Milagre never switches Grok's mode: the flag above fixes it for the process.
const MODES = {};

const EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh"]);

function grokSpawn({ command, args, env }) {
  return { command, args: args ?? ACP_ARGS, env: { ...env } };
}

function crashDetail(stderr) {
  const lines = String(stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const error = lines.findLast((line) => /\bERROR\b|^error:/i.test(line));
  return (error ?? lines.at(-1) ?? "").replace(/^error:\s*/i, "");
}

const errorText = (error) => {
  const data = error?.rpcError?.data;
  return `${error?.message ?? ""} ${typeof data === "string" ? data : data ? JSON.stringify(data) : ""}`;
};

// ACP's "authentication required" is -32000; Grok points to `grok login` when its session token is missing or can't refresh.
function isLoginError(error) {
  if (!error?.rpcError) return false;
  if (error.rpcError.code === -32000) return true;
  return /not logged in|not signed in|grok login|authenticat|sign[ -]?in|token (?:has )?expired|unauthori[sz]ed/i.test(errorText(error));
}

// Grok names the hook that asked in the request's title: "Execute `ls` — hook 'global/milagre:…' asks: …".
const HOOK_NOTE = /\s+\u2014\s+hook '[^']*' asks:[\s\S]*$/;

/**
 * Grok runs every MCP tool through its own `use_tool`, naming it `<server>__<tool>` (or only `<tool>`, which is a
 * milagre tool when Milagre linked one by that name). The call, with the hook's note off its title, as an ACP MCP call.
 */
function normalizeCall(call, tools = []) {
  const { _meta: meta } = call ?? {};
  const title = typeof call?.title === "string" ? call.title.replace(HOOK_NOTE, "") : call?.title;
  const name = call?.rawInput?.tool_name;
  if (meta?.["x.ai/tool"]?.name !== "use_tool" || typeof name !== "string") return { ...call, title };
  const split = name.indexOf("__");
  const known = tools.some((item) => item.name === name);
  const [server, tool] = split > 0 ? [name.slice(0, split), name.slice(split + 2)] : known ? ["milagre", name] : [null, name];
  if (!server) return { ...call, title };
  return { ...call, title: tool, kind: "other", rawInput: { arguments: call.rawInput.tool_input ?? {} }, _meta: { ...meta, mcp: { server, tool } } };
}

/** Grok's model id for Milagre's `grok:` id. */
const resolveModel = ({ model }) => resolveGrokModel(model);

/**
 * The `reasoning_effort` to set, or null. Grok applies it to the current model and drops it, with a warning, when the
 * model doesn't advertise reasoning effort, so any level it names is safe to send.
 */
function resolveEffort({ effort }) {
  return typeof effort === "string" && EFFORTS.has(effort) ? effort : null;
}

const grokAcp = {
  provider: "grok",
  name: "Grok",
  modes: MODES,
  effortOption: "reasoning_effort",
  spawn: grokSpawn,
  crashDetail,
  isLoginError,
  resolveModel,
  resolveEffort,
  normalizeCall,
  // Grok asks before most commands; in Auto, Milagre lets the ones that stay inside the worktree run (command-risk.cjs).
  riskFilter: true,
};

module.exports = { grokAcp, grokSpawn, crashDetail, isLoginError, normalizeCall, resolveEffort, GROK_ACP_ARGS: ACP_ARGS, GROK_MODES: MODES };
