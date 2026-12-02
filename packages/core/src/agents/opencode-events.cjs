const path = require("node:path");
const { capText } = require("./permissions.cjs");
const { claudeStep, claudeStepResult, code, thinkingEnd, thinkingStep } = require("./steps.cjs");

const now = (state) => (state.now ?? Date.now)();
const str = (value) => (typeof value === "string" ? value : "");

// OpenCode's own tools. Any other name is an MCP tool, `<server>_<tool>`.
const BUILT_IN = new Set([
  "shell",
  "bash",
  "read",
  "write",
  "edit",
  "multiedit",
  "patch",
  "apply_patch",
  "grep",
  "glob",
  "list",
  "lsp",
  "codesearch",
  "webfetch",
  "websearch",
  "todowrite",
  "todoread",
  "question",
  "subagent",
  "task",
  "skill",
  "execute",
]);

const absolute = (cwd, file) => (typeof file === "string" && file ? (path.isAbsolute(file) ? file : path.resolve(cwd ?? process.cwd(), file)) : undefined);

/** `{ server, tool }` for an MCP tool's name; `servers` maps the names Milagre registered to the names it shows. */
function mcpTool(name, servers = {}) {
  if (BUILT_IN.has(name) || !name.includes("_")) return null;
  const registered = Object.keys(servers)
    .toSorted((a, b) => b.length - a.length)
    .find((server) => name.startsWith(`${server}_`));
  if (registered) return { server: servers[registered], tool: name.slice(registered.length + 1) };
  const cut = name.indexOf("_");
  return { server: name.slice(0, cut), tool: name.slice(cut + 1) };
}

// OpenCode's tools, as the Claude Code tools Milagre already knows how to show and ask about.
function asClaudeTool(name, input = {}, cwd, servers) {
  switch (name) {
    case "shell":
    case "bash":
      return { name: "Bash", input: { command: str(input.command), ...(input.description ? { description: input.description } : {}) } };
    case "read":
      return { name: "Read", input: { file_path: absolute(cwd, input.path ?? input.filePath) } };
    case "write":
      return { name: "Write", input: { file_path: absolute(cwd, input.path ?? input.filePath), content: str(input.content) } };
    case "edit":
      return {
        name: "Edit",
        input: { file_path: absolute(cwd, input.path ?? input.filePath), old_string: str(input.oldString), new_string: str(input.newString) },
      };
    case "grep":
      return { name: "Grep", input: { pattern: str(input.pattern), path: input.path } };
    case "glob":
      return { name: "Glob", input: { pattern: str(input.pattern) } };
    case "webfetch":
      return { name: "WebFetch", input: { url: str(input.url) } };
    case "websearch":
      return { name: "WebSearch", input: { query: str(input.query) } };
    case "todowrite":
      return { name: "TodoWrite", input: { todos: Array.isArray(input.todos) ? input.todos : [] } };
    case "subagent":
    case "task":
      return { name: "Task", input: { description: str(input.description), prompt: str(input.prompt), subagent_type: input.agent ?? input.subagent_type } };
    default: {
      const mcp = mcpTool(name, servers);
      return mcp ? { name: `mcp__${mcp.server}__${mcp.tool}`, input } : { name, input };
    }
  }
}

const patchFiles = (metadata) => (Array.isArray(metadata?.files) ? metadata.files.filter((file) => file && typeof file === "object") : []);

function patchDetail(metadata) {
  const patches = patchFiles(metadata)
    .map((file) => str(file.patch))
    .filter(Boolean);
  return patches.length ? capText(patches.join("\n")) : undefined;
}

function openCodeStep(id, name, input, cwd, servers) {
  if (name === "list") return { id: String(id), kind: "read", title: `Listed ${code(input?.path || ".")}` };
  if (name === "apply_patch" || name === "patch") return { id: String(id), kind: "edit", title: "Edited files" };
  if (name === "execute") return { id: String(id), kind: "other", title: "Ran code", detail: capText(str(input?.code)) || undefined };
  if (name === "skill") return { id: String(id), kind: "other", title: `Used the ${code(input?.name ?? "a")} skill` };
  const tool = asClaudeTool(name, input, cwd, servers);
  return claudeStep(id, tool.name, tool.input);
}

/** The text a tool's result carries, or its error's message. */
function resultText(data) {
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const text = blocks.map((block) => (block?.type === "text" ? str(block.text) : "")).join("");
  return text || str(data?.error?.message);
}

function openCodeStepResult(id, call, data, failed, cwd, servers) {
  const detail = patchDetail(data?.metadata);
  if (!failed && detail) return { id: String(id), status: "done", detail };
  if (call.name === "apply_patch" || call.name === "patch" || call.name === "execute" || call.name === "list" || call.name === "skill") {
    const text = resultText(data);
    return { id: String(id), status: failed ? "failed" : "done", ...(text ? { detail: capText(text) } : {}) };
  }
  const tool = asClaudeTool(call.name, call.input, cwd, servers);
  return claudeStepResult({ id, name: tool.name, input: tool.input }, { is_error: failed, content: [{ type: "text", text: resultText(data) }] }, null);
}

function closeThinking(state) {
  const thinking = state.thinking;
  if (!thinking) return [];
  state.thinking = null;
  return [{ type: "step-completed", ...thinkingEnd(thinking.id, now(state) - thinking.startedAt, thinking.text) }];
}

function textDelta(state, value) {
  const events = [];
  if (state.hasText && state.textBreak) events.push({ type: "text-delta", messageId: state.turnId, text: "\n\n", startsMessage: true });
  state.textBreak = false;
  state.hasText = true;
  events.push({ type: "text-delta", messageId: state.turnId, text: value });
  return events;
}

function toolCalled(data, state) {
  const id = str(data.id);
  if (!id || state.calls.has(id)) return [];
  const name = str(data.name) || state.names.get(id) || "tool";
  const input = data.input && typeof data.input === "object" ? data.input : {};
  state.calls.set(id, { name, input });
  state.textBreak = true;
  if (name === "question") return closeThinking(state);
  return [...closeThinking(state), { type: "step-started", step: openCodeStep(id, name, input, state.cwd, state.servers) }];
}

function toolEnded(data, state, failed) {
  const id = str(data.id);
  const call = state.calls.get(id);
  if (!call) return [];
  if (call.name === "subagent" || call.name === "task") {
    const child = data.metadata?.sessionID ?? /sessionID:\s*(ses_\w+)/.exec(resultText(data))?.[1];
    // A subagent runs in the background: its step ends when its own session does (opencode-session.cjs).
    if (!failed && typeof child === "string") {
      state.subagents.set(child, { stepId: id, text: "" });
      return [];
    }
  }
  state.calls.delete(id);
  if (call.name === "question") return [];
  return [{ type: "step-completed", ...openCodeStepResult(id, call, data, failed, state.cwd, state.servers) }];
}

/** Milagre events for one OpenCode event in the turn's own session. `state` carries the turn: text, thinking and tool calls. */
function mapOpenCodeEvent(event, state) {
  const data = event?.data ?? {};
  switch (event?.type) {
    case "session.step.started":
      if (state.hasText) state.textBreak = true;
      return [];
    case "session.reasoning.started":
      state.thinkingCount = (state.thinkingCount ?? 0) + 1;
      state.thinking = { id: `thinking-${state.turnId}-${state.thinkingCount}`, text: "", startedAt: now(state) };
      state.textBreak = true;
      return [{ type: "step-started", step: thinkingStep(state.thinking.id) }];
    case "session.reasoning.delta": {
      const value = str(data.delta);
      if (!state.thinking || !value) return [];
      state.thinking.text += value;
      return [{ type: "step-output", id: state.thinking.id, text: value }];
    }
    case "session.reasoning.ended":
      if (state.thinking && typeof data.text === "string") state.thinking.text = data.text;
      return closeThinking(state);
    case "session.text.delta": {
      const value = str(data.delta);
      return value ? [...closeThinking(state), ...textDelta(state, value)] : [];
    }
    case "session.tool.input.started":
      if (data.id && data.name) state.names.set(String(data.id), String(data.name));
      return [];
    case "session.tool.called":
      return toolCalled(data, state);
    case "session.tool.success":
      return toolEnded(data, state, false);
    case "session.tool.failed":
      return toolEnded(data, state, true);
    case "session.step.ended":
    case "session.step.failed":
      if (data.tokens) state.lastTokens = data.tokens;
      if (Number(data.cost) > 0) state.cost = (state.cost ?? 0) + Number(data.cost);
      return [];
    case "session.compaction.started":
      return [{ type: "context-compacting" }];
    case "session.compaction.ended":
      return [{ type: "context-compacted", trigger: data.reason === "manual" ? "manual" : "auto" }];
    default:
      return [];
  }
}

/** The context the last model call used, as a `context-usage` event, against the model's context window. */
function contextUsage(state, size) {
  const tokens = state.lastTokens;
  if (!tokens || !(size > 0)) return null;
  const used = [tokens.input, tokens.output, tokens.cache?.read, tokens.cache?.write].reduce((sum, value) => sum + (Number(value) || 0), 0);
  if (!(used > 0)) return null;
  return { type: "context-usage", used, size, ...(state.cost > 0 ? { cost: state.cost } : {}) };
}

const LIMIT_TYPES = new Set([
  "provider.rate-limit",
  "provider.go-limit",
  "provider.free-limit",
  "provider.budget-limit",
  "provider.model-budget-limit",
  "provider.chatgpt-limit",
]);

function bodyOf(error) {
  try {
    return JSON.parse(error?.response?.body ?? "null");
  } catch {
    return null;
  }
}

/** When a usage limit resets, as an ISO time, from the error's body or its retry delay. */
function limitReset(error, clock = Date.now) {
  const body = bodyOf(error);
  const reset = body?.resetsAt ?? body?.error?.resetsAt;
  if (typeof reset === "number" && reset > 0) return new Date(reset < 1e12 ? reset * 1000 : reset).toISOString();
  if (typeof reset === "string" && !Number.isNaN(Date.parse(reset))) return new Date(reset).toISOString();
  if (Number(error?.retryAfterMs) > 0) return new Date(clock() + Number(error.retryAfterMs)).toISOString();
  return undefined;
}

/** A Go window, Zen's free tier or a budget that ran out. An empty Zen balance (402) never resets, so it isn't one. */
const isUsageLimit = (error) => LIMIT_TYPES.has(error?.type) || (error?.type === "provider.quota" && error.status !== 402);

const isLoginError = (error) => error?.type === "provider.auth" || error?.status === 401;

/** OpenCode's error as one line: its message, else the title its provider's body gives, else the HTTP status. */
function errorText(error) {
  const message = str(error?.message).trim();
  if (message && message !== "<none>") return message;
  const body = bodyOf(error);
  const title = str(body?.error?.message ?? body?.message ?? body?.title).trim();
  if (title) return title;
  return error?.status ? `HTTP ${error.status}` : "OpenCode stopped with an error.";
}

module.exports = { asClaudeTool, closeThinking, contextUsage, errorText, isLoginError, isUsageLimit, limitReset, mapOpenCodeEvent, mcpTool };
