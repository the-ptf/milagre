// A stand-in ACP agent for the Node/Rust differential: JSON-RPC 2.0 over stdio in the shapes of Antigravity, Kiro
// and Grok (FAKE_VENDOR), playing one FAKE_SCENARIO per prompt. Deterministic: no clock, no randomness.
const { createInterface } = require("node:readline");

const vendor = process.env.FAKE_VENDOR || "antigravity";
const scenario = process.env.FAKE_SCENARIO || "reply";
let sessions = 0;
let nextServerId = 0;
let waiting = null;
let promptWaiter = null;
let prompts = 0;
let model = { antigravity: "gemini-3.8-flash-high", kiro: "auto", grok: "grok-code-fast-1" }[vendor];
let mode = vendor === "kiro" ? "vibe" : "default";
let effortLevel = null;
let reasoningEffort = null;
let autopilot = "off";
let opened = null;

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId, body) => send({ method: "session/update", params: { sessionId, update: body } });
const text = (sessionId, value) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
const thought = (sessionId, value) => update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: value } });

const KIRO_MODELS = [
  { value: "auto", name: "Auto", description: "Models chosen by task", _meta: { kiro: { rateMultiplier: 1, rateUnit: "Credit" } } },
  {
    value: "claude-opus-5.5",
    name: "Claude Opus 5.5",
    description: "Claude Opus 5.5 model with 1M context window",
    _meta: { kiro: { rateMultiplier: 2, rateUnit: "Credit", effortLevels: ["low", "medium", "high"], defaultEffortLevel: "medium" } },
  },
];

function configOptions() {
  if (vendor === "kiro")
    return [
      { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: mode, options: [{ value: "vibe", name: "vibe" }] },
      { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: KIRO_MODELS },
      ...(effortLevel ? [{ id: "effortLevel", name: "Effort", type: "select", currentValue: effortLevel, options: [] }] : []),
      {
        id: "autopilot",
        name: "Autopilot",
        type: "select",
        currentValue: autopilot,
        options: [
          { value: "on", name: "on" },
          { value: "off", name: "off" },
        ],
      },
    ];
  if (vendor === "grok")
    return [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: model,
        options: [
          { value: "grok-code-fast-1", name: "Grok Code Fast 1" },
          { value: "grok-4", name: "Grok 4" },
        ],
      },
      ...(reasoningEffort ? [{ id: "reasoning_effort", name: "Reasoning", type: "select", currentValue: reasoningEffort, options: [] }] : []),
    ];
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: model,
      options: [
        { value: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)", description: "gemini-3.8-flash-high" },
        { value: "flash-lite-agent", name: "Gemini 3.8 Flash (Low)", description: "flash-lite-agent" },
        { value: "gemini-pro-agent", name: "Gemini 3.1 Pro (High)", description: "gemini-pro-agent" },
      ],
    },
    {
      id: "mode",
      name: "Session Mode",
      category: "mode",
      type: "select",
      currentValue: mode,
      options: ["default", "auto_edit", "yolo"].map((value) => ({ value, name: value })),
    },
  ];
}

const sessionResult = (sessionId) => ({
  ...(sessionId ? { sessionId } : {}),
  modes: { currentModeId: mode, availableModes: [{ id: "default" }, { id: "auto_edit" }, { id: "yolo" }] },
  configOptions: configOptions(),
});

const OPTIONS = [
  { optionId: "allow_always", name: "Allow Always", kind: "allow_always" },
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "deny", name: "Deny", kind: "reject_once" },
];

function ask(params) {
  const id = nextServerId++;
  send({ id, method: "session/request_permission", params });
  return new Promise((resolve) => {
    waiting = { id, resolve };
  });
}
const picked = (result) => (result?.outcome?.outcome === "selected" ? result.outcome.optionId : "cancelled");

function crash() {
  if (vendor === "antigravity") {
    process.stderr.write("I1007 21:18:18.878412 8444297088 server.py:2824] Starting the turn\n");
    process.stderr.write("E1007 21:18:19.000000 8444297088 server.py:99] boom: model unavailable\n");
    process.stderr.write("W1007 21:18:19.100000 8444297088 telemetry.py:431] dropping telemetry batch\n");
  } else {
    process.stderr.write("2026-01-02T03:04:05Z INFO agent::turn: starting\n");
    process.stderr.write("2026-01-02T03:04:06Z ERROR agent::rpc: model stream closed\n");
  }
  setTimeout(() => process.exit(1), 20);
}

async function runPrompt(id, sessionId, prompt) {
  const end = (stopReason = "end_turn") => send({ id, result: { stopReason } });
  prompts += 1;
  const play = scenario === "two-turns" && prompts === 2 ? "second" : scenario;
  switch (play) {
    case "second":
    case "echo":
    case "set-mode":
      text(sessionId, JSON.stringify({ prompt, opened, model, mode, effortLevel, reasoningEffort, autopilot }));
      return end();
    case "stream":
      thought(sessionId, "Pondering");
      thought(sessionId, " more");
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "cmd-1",
        title: "ls",
        kind: "execute",
        status: "pending",
        rawInput: { CommandLine: "ls", Cwd: "/w" },
      });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "cmd-1", status: "in_progress", rawInput: { command_line: "ls" } });
      update(sessionId, { sessionUpdate: "usage_update", used: 1200, size: 1048576 });
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId: "cmd-1",
        status: "completed",
        rawOutput: { exitCode: 0, combinedOutput: "a.txt\nb.txt\n" },
      });
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "read-1",
        title: "Read notes.txt",
        kind: "read",
        status: "in_progress",
        locations: [{ path: "/w/notes.txt" }],
      });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "read-1", status: "completed" });
      update(sessionId, {
        sessionUpdate: "plan",
        entries: [
          { content: "Read", status: "completed", priority: "high" },
          { content: "Write", status: "in_progress", priority: "medium" },
        ],
      });
      text(sessionId, "Two files.");
      return end();
    case "permission": {
      const call = { toolCallId: "cmd-1", title: "rm -rf build", kind: "execute", status: "pending", rawInput: { CommandLine: "rm -rf build", Cwd: "/w" } };
      update(sessionId, { sessionUpdate: "tool_call", ...call });
      const result = await ask({ sessionId, toolCall: call, options: OPTIONS });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "cmd-1", status: picked(result).startsWith("allow") ? "completed" : "failed" });
      text(sessionId, `picked:${picked(result)}`);
      return end();
    }
    case "grok-tools": {
      const hooked = {
        toolCallId: "call-1",
        title: "Execute `git push origin main` — hook 'global/milagre:guard' asks: allow?",
        kind: "execute",
        status: "pending",
        rawInput: { command: "git push origin main" },
      };
      update(sessionId, { sessionUpdate: "tool_call", ...hooked });
      const first = picked(await ask({ sessionId, toolCall: hooked, options: OPTIONS }));
      const plan = {
        toolCallId: "call-2",
        title: "use_tool",
        kind: "other",
        status: "pending",
        rawInput: { tool_name: "milagre__tasks_set", tool_input: { tasks: [] } },
        _meta: { "x.ai/tool": { name: "use_tool" } },
      };
      update(sessionId, { sessionUpdate: "tool_call", ...plan });
      const second = picked(await ask({ sessionId, toolCall: plan, options: OPTIONS }));
      const issue = {
        toolCallId: "call-3",
        title: "use_tool",
        kind: "other",
        status: "pending",
        rawInput: { tool_name: "github__create_issue", tool_input: { title: "Bug" } },
        _meta: { "x.ai/tool": { name: "use_tool" } },
      };
      update(sessionId, { sessionUpdate: "tool_call", ...issue });
      const third = picked(await ask({ sessionId, toolCall: issue, options: OPTIONS }));
      text(sessionId, `picked:${first},${second},${third}`);
      return end();
    }
    case "kiro-tools": {
      const edit = { type: "diff", path: `${process.cwd()}/notes.txt`, oldText: null, newText: "hello\n" };
      const results = [];
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "edit-1",
        title: "Edit notes.txt",
        kind: "edit",
        status: "pending",
        content: [edit],
        locations: [{ path: edit.path }],
      });
      results.push(picked(await ask({ sessionId, toolCall: { toolCallId: "edit-1", title: "Edit notes.txt" }, options: OPTIONS })));
      for (const [toolCallId, command] of [
        ["run-1", "git status --short"],
        ["run-2", "git push origin main"],
      ]) {
        update(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId,
          title: "Run Command",
          kind: "execute",
          status: "pending",
          rawInput: { command, cwd: process.cwd() },
        });
        results.push(picked(await ask({ sessionId, toolCall: { toolCallId, title: command }, options: OPTIONS })));
      }
      text(sessionId, `picked:${results.join(",")}`);
      return end();
    }
    case "question": {
      const result = await ask({
        sessionId,
        toolCall: { toolCallId: "interaction_7", title: "Which color?", kind: "other", status: "pending" },
        options: [
          { optionId: "red", name: "Red", kind: "allow_once" },
          { optionId: "green", name: "Green", kind: "allow_once" },
        ],
      });
      text(sessionId, `picked:${picked(result)}`);
      return end();
    }
    case "typed-answer": {
      if (prompts > 1) {
        text(sessionId, JSON.stringify({ prompt }));
        return end();
      }
      text(sessionId, "Choosing");
      promptWaiter = { id, sessionId };
      await ask({
        sessionId,
        toolCall: { toolCallId: "interaction_7", title: "Which color?", kind: "other", status: "pending" },
        options: [{ optionId: "red", name: "Red", kind: "allow_once" }],
      });
      return undefined;
    }
    case "steer":
      if (prompts > 1) {
        text(sessionId, JSON.stringify({ prompt }));
        return end();
      }
      thought(sessionId, "Thinking it over");
      text(sessionId, "Working");
      promptWaiter = { id, sessionId };
      return undefined;
    case "slow":
    case "stubborn":
      thought(sessionId, "Thinking it over");
      text(sessionId, "Working");
      promptWaiter = { id, sessionId };
      return undefined;
    case "crash":
      text(sessionId, "Starting");
      return crash();
    case "usage-limit":
      return send({
        id,
        error: { code: -32603, message: "You have reached your monthly limit. (Request ID: abc-123)", data: { errorType: "UsageLimitReachedError" } },
      });
    case "prompt-login":
      return send({ id, error: { code: -32000, message: "Authentication required" } });
    case "prompt-error":
      return send({ id, error: { code: -32603, message: "" } });
    default:
      text(sessionId, "Hel");
      text(sessionId, "lo");
      if (vendor === "kiro")
        update(sessionId, {
          sessionUpdate: "session_info_update",
          _meta: { kiro: { kind: "turn_completion", promptTurnSummaries: [{ unit: "credit", unitPlural: "credits", usage: 0.03 }] } },
        });
      return end();
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const { id, method, params = {} } = message;
  if (method === undefined) {
    if (waiting && waiting.id === id) {
      const { resolve } = waiting;
      waiting = null;
      resolve(message.result ?? null);
    }
    return;
  }
  switch (method) {
    case "initialize":
      return send({
        id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, sessionCapabilities: scenario === "no-resume" ? { list: {} } : { list: {}, resume: {} } },
          authMethods: [],
          agentInfo: { name: `${vendor}-fake`, version: "1.0.0" },
        },
      });
    case "session/new":
      if (scenario === "logged-out") return send({ id, error: { code: -32000, message: "Authentication required" } });
      if (scenario === "subscription") return send({ id, error: { code: -32000, message: "SUBSCRIPTION_REQUIRED: not eligible" } });
      sessions += 1;
      opened = { cwd: params.cwd, mcpServers: params.mcpServers };
      // Before the answer: Node takes lines that share a read with an answer ahead of the code awaiting it.
      update(`sess-${sessions}`, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "Free up context" }] });
      return send({ id, result: sessionResult(`sess-${sessions}`) });
    case "session/resume":
      if (params.sessionId === "missing") return send({ id, error: { code: -32002, message: "Session not found" } });
      return send({ id, result: sessionResult() });
    case "session/load":
      if (params.sessionId === "missing") return send({ id, error: { code: -32002, message: "Session not found" } });
      update(params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "old question" } });
      text(params.sessionId, "old answer");
      return send({ id, result: sessionResult() });
    case "session/set_config_option":
      if (params.configId === "model") {
        if (params.value === "nope") return send({ id, error: { code: -32602, message: "Unknown model" } });
        model = params.value;
        if (vendor === "kiro") effortLevel = KIRO_MODELS.find((item) => item.value === model)?._meta.kiro.defaultEffortLevel ?? null;
      }
      if (params.configId === "mode") {
        if (scenario === "set-mode") return send({ id, error: { code: -32601, message: "Use session/set_mode" } });
        mode = params.value;
      }
      if (params.configId === "effortLevel") effortLevel = params.value;
      if (params.configId === "reasoning_effort") reasoningEffort = params.value;
      if (params.configId === "autopilot") autopilot = params.value;
      return send({ id, result: { configOptions: configOptions() } });
    case "session/set_mode":
      mode = params.modeId;
      return send({ id, result: {} });
    case "session/prompt":
      return void runPrompt(id, params.sessionId, params.prompt);
    case "session/cancel":
      if (["steer", "typed-answer"].includes(scenario) && promptWaiter) {
        text(promptWaiter.sessionId, "The request was cancelled by the client.");
        text(promptWaiter.sessionId, " Stopping there.");
      }
      if (["slow", "steer", "typed-answer"].includes(scenario) && promptWaiter) {
        send({ id: promptWaiter.id, result: { stopReason: "cancelled" } });
        promptWaiter = null;
      }
      return undefined;
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: `unknown method ${method}` } });
      return undefined;
  }
});
