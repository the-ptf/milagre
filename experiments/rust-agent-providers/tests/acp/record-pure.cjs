#!/usr/bin/env node
// Records what Node's pure ACP functions return for a fixed set of inputs: the model lists in packages/shared and
// the agent configs in packages/core. `pure_parity.rs` checks the Rust ports against this output, which lives in
// tests/fixtures/acp/pure.json; rerun with `node record-pure.cjs > ../fixtures/acp/pure.json` after a Node change.
const path = require("node:path");
const Module = require("node:module");

const root = path.resolve(__dirname, "../../../..");
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  const shared = /^@milagre\/shared\/(.+)$/.exec(request);
  if (shared) return path.join(root, "packages/shared/src", `${shared[1]}.mjs`);
  return resolveFilename.call(this, request, ...rest);
};

const agents = path.join(root, "packages/core/src/agents");
const shared = path.join(root, "packages/shared/src");
const antigravityModels = require(path.join(shared, "antigravity-models.mjs"));
const kiroModels = require(path.join(shared, "kiro-models.mjs"));
const grokModels = require(path.join(shared, "grok-models.mjs"));
const { antigravityAcp } = require(path.join(agents, "antigravity-acp.cjs"));
const { kiroAcp } = require(path.join(agents, "kiro-acp.cjs"));
const { grokAcp } = require(path.join(agents, "grok-acp.cjs"));
const { acpPermissionRequest, pickOption } = require(path.join(agents, "acp-session.cjs"));

const configs = { antigravity: antigravityAcp, kiro: kiroAcp, grok: grokAcp };
const vendors = Object.keys(configs);
const records = [];
const record = (fn, input, output) => records.push({ fn, input, output: output === undefined ? null : output });

const names = [
  "Gemini 4 Argon (Medium)",
  "  Gemini 3.8 Flash ( high )  ",
  "Claude Sonnet 5.5 (Thinking)",
  "GPT-OSS 120B (Medium)",
  "Model (x-1)",
  "Ünïcode Model!! v2",
  "(Low)",
  "plain",
  "Weird  --  name..",
];
for (const name of names) {
  record("familySlug", { name }, antigravityModels.familySlug(name));
  record("splitModelName", { name }, antigravityModels.splitModelName(name));
}

const offered = [
  { value: "gemini-4-argon-low", name: "Gemini 4 Argon (Low)" },
  { value: "gemini-4-argon-high", name: "Gemini 4 Argon (High)" },
  { value: "gemini-4-argon-ultra", name: "Gemini 4 Argon (Ultra)" },
  { value: "gemini-4-argon-high-2", name: "Gemini 4 Argon (High)" },
  { value: "claude-sonnet-5.5", name: "Claude Sonnet 5.5 (Thinking)" },
  { value: "claude-sonnet-5.5-low", name: "Claude Sonnet 5.5 (Low)" },
  { value: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
  { value: "bare-model" },
  { value: "", name: "Empty" },
  { name: "No value" },
  null,
  { value: "odd", name: "  " },
  { value: "construct", name: "Odd (constructor)" },
  { value: "dup", name: "Twin A (Low)" },
  { value: "dup", name: "Twin B (High)" },
];
const lists = { antigravityDefault: antigravityModels.ANTIGRAVITY_AGENT_OPTIONS, antigravityOffered: offered, empty: [], none: null, bad: "bad" };
for (const options of ["antigravityDefault", "antigravityOffered", "empty", "none"]) {
  for (const current of [undefined, "gemini-3.8-flash-medium", "gemini-4-argon-low", "claude-sonnet-5.5-low", "dup", "nope"]) {
    record("antigravityFamilies", { options, current: current ?? null }, antigravityModels.antigravityFamilies(lists[options], current));
  }
}
const models = [
  null,
  "",
  "gemini-4-argon",
  "gemini-3.8-flash",
  "gemini-3.8-flash-high",
  "gemini-4-argon-ultra",
  "claude-sonnet-5.5",
  "antigravity:claude-sonnet-5.5",
  "gpt-oss-120b",
  "bare-model",
  "nope",
];
for (const options of ["antigravityDefault", "antigravityOffered"]) {
  const families = antigravityModels.antigravityFamilies(lists[options]);
  for (const model of models) {
    for (const effort of [null, "", "low", "high", "ultra", "max"]) {
      record("resolveAntigravityModel", { options, model, effort }, antigravityModels.resolveAntigravityModel(families, model, effort));
    }
  }
}

const kiroOffered = [
  { value: "auto", name: "Auto", description: "  Picks for you  ", _meta: { kiro: { rateMultiplier: 1 } } },
  { value: "claude-opus-5.5", name: " Claude Opus 5.5 ", _meta: { kiro: { rateMultiplier: 2, effortLevels: ["max", "low", "high"], defaultEffortLevel: "high" } } },
  { value: "gpt-5.6-sol", name: "GPT", _meta: { kiro: { rateMultiplier: 0, effortLevels: ["none", "low", 3, "high"], defaultEffortLevel: "none" } } },
  { value: "cheap", _meta: { kiro: { rateMultiplier: 0.06, effortLevels: "low" } } },
  { value: "", name: "Empty" },
  { name: "No value" },
  null,
];
Object.assign(lists, { kiroDefault: kiroModels.KIRO_AGENT_OPTIONS, kiroOffered });
for (const options of ["kiroDefault", "kiroOffered", "empty", "none", "bad"]) {
  record("kiroModels", { options }, kiroModels.kiroModels(lists[options]));
}

const grokAvailable = [
  {
    modelId: "grok-4.7",
    name: "Grok 4.7",
    description: "Frontier",
    _meta: {
      totalContextTokens: 256000,
      reasoningEfforts: [{ id: "high", default: true }, { id: "low" }, { id: "xhigh" }, { id: "turbo" }],
    },
  },
  { modelId: "grok-fast", name: "Fast", _meta: { supportsReasoningEffort: false, reasoningEfforts: [{ id: "low", default: true }] } },
  { modelId: "grok-old", name: "Old", description: "", _meta: { totalContextTokens: "128000", reasoningEfforts: [{ id: "turbo", default: true }] } },
  { modelId: "", name: "Empty" },
  { name: "No id" },
  null,
];
Object.assign(lists, { grokAvailable });
for (const available of ["grokAvailable", "empty", "none"]) {
  record("grokOptionsFrom", { available }, grokModels.grokOptionsFrom(lists[available]));
}
const grokOffered = [
  ...grokModels.grokOptionsFrom(grokAvailable),
  { value: "grok-plain", name: "  ", description: "  spaced  " },
  { value: "grok-efforts", name: "E", efforts: ["xhigh", "low", "max"], contextWindow: 0 },
];
Object.assign(lists, { grokDefault: grokModels.GROK_AGENT_OPTIONS, grokOffered });
for (const options of ["grokDefault", "grokOffered", "empty", "none"]) {
  record("grokModels", { options }, grokModels.grokModels(lists[options]));
}

for (const vendor of vendors) {
  const config = configs[vendor];
  const named = vendor === "antigravity" ? ["empty", "antigravityOffered"] : vendor === "kiro" ? ["kiroDefault", "empty"] : ["empty"];
  for (const listName of named) {
    const offeredList = lists[listName];
    for (const model of [null, "", `${vendor}:x-model`, "claude-opus-5.5", "kiro:claude-opus-5.5", "grok:grok-4", "gemini-4-argon", "gemini-3.8-flash-low", "auto"]) {
      for (const effort of [null, "", "low", "high", "minimal", "max", "none"]) {
        const input = { vendor, model, effort, offered: listName };
        record("resolveModel", input, config.resolveModel({ model: model ?? undefined, effort: effort ?? undefined, offered: offeredList }));
        const resolved = config.resolveModel({ model: model ?? undefined, effort: effort ?? undefined, offered: offeredList });
        record(
          "resolveEffort",
          { ...input, model: resolved ?? null },
          config.resolveEffort?.({ model: resolved, effort: effort ?? undefined, offered: offeredList }) ?? null,
        );
      }
    }
  }
}

const stderrs = [
  "",
  "\n\n",
  "just a line",
  "I0102 03:04:05.678 123 server.go:45] starting\nE0102 03:04:06.000 123 rpc.go:88] model unavailable\nI0102 03:04:07.000 123 server.go:50] bye",
  "W0102 03:04:05.678 123 server.go:45] warn\nValueError: bad value\nsomething after",
  "Traceback (most recent call last):\n  File x\nmodule.RuntimeException: boom",
  "F0102 03:04:05 9 main.cc:1] fatal thing",
  "2026-01-02T03:04:05Z INFO agent::turn: starting\n2026-01-02T03:04:06Z ERROR agent::rpc: model stream closed\n2026-01-02T03:04:07Z INFO done",
  "error: could not connect\n",
  "Error: Something failed\ntrailing",
  "INFO fine\nlast words",
  "  2026 WARN x::y: careful  \n  ",
];
for (const vendor of vendors) {
  for (const stderr of stderrs) record("crashDetail", { vendor, stderr }, configs[vendor].crashDetail(stderr));
}

const errors = [
  { code: -32000, message: "Authentication required" },
  { code: -32000, message: "SUBSCRIPTION_REQUIRED: not eligible" },
  { code: -32603, message: "Please sign in first" },
  { code: -32603, message: "Internal error", data: "API key is missing" },
  { code: -32603, message: "Internal error", data: { reason: "token has expired" } },
  { code: -32603, message: "Run kiro-cli login" },
  { code: -32603, message: "grok login needed" },
  { code: -32000, message: "monthly limit", data: { errorType: "UsageLimitReachedError" } },
  { code: -32603, message: "Model overloaded" },
  { code: -32603, message: "", data: "Unauthorized" },
];
for (const vendor of vendors) {
  const config = configs[vendor];
  for (const rpc of errors) {
    const error = { message: rpc.message, rpcError: rpc };
    record("isLoginError", { vendor, error: rpc }, config.isLoginError(error));
    record("isSubscriptionError", { vendor, error: rpc }, config.isSubscriptionError?.(error) ?? false);
    record("isUsageLimit", { vendor, error: rpc }, config.isUsageLimit?.(error) ?? false);
  }
}

const calls = [
  { toolCallId: "1", title: "Execute `ls` \u2014 hook 'global/milagre:ask' asks: Allow?", kind: "execute", rawInput: { command: "ls" } },
  { toolCallId: "2", title: "use_tool", kind: "other", rawInput: { tool_name: "linear__create_issue", tool_input: { title: "Bug" } }, _meta: { "x.ai/tool": { name: "use_tool" } } },
  { toolCallId: "3", title: "use_tool", kind: "other", rawInput: { tool_name: "create_issue" }, _meta: { "x.ai/tool": { name: "use_tool" } } },
  { toolCallId: "4", title: "use_tool", kind: "other", rawInput: { tool_name: "__odd" }, _meta: { "x.ai/tool": { name: "use_tool" } } },
  { toolCallId: "5", title: "Read file", kind: "read", rawInput: { tool_name: "a__b" }, _meta: { "x.ai/tool": { name: "read_file" } } },
  { toolCallId: "6", title: 7, kind: "other" },
];
for (const call of calls) record("normalizeCall", { call }, grokAcp.normalizeCall(call, []));

const baseEnv = { PATH: "/usr/bin", HOME: "/home/u", GEMINI_API_KEY: "k", GEMINI_HOME: "/profile", BROWSER: "x", ELECTRON_RUN_AS_NODE: "1" };
const envCases = [
  { env: baseEnv, command: "/opt/agy/bin/agy", harness: null, tmpdir: "/tmp/run", platform: "darwin" },
  { env: baseEnv, command: "/opt/agy/bin/agy.exe", harness: null, tmpdir: "C:/tmp", platform: "win32" },
  { env: { PATH: "/bin", GEMINI_HOME: "" }, command: "agy", harness: null, tmpdir: null, platform: "linux" },
  { env: { PATH: "/bin" }, command: "/opt/x/../bin/agy", harness: null, tmpdir: "", platform: "darwin" },
  { env: { PATH: "/bin" }, command: "/opt/agy", harness: "/custom/harness", tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: "/opt/agy", harness: "", tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: "./bin/../agy", harness: null, tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: "../tools/agy", harness: null, tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: "", harness: null, tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: null, harness: null, tmpdir: null, platform: "darwin" },
  { env: { PATH: "/bin" }, command: "/agy", harness: null, tmpdir: null, platform: "darwin" },
];
for (const input of envCases) {
  const { antigravityEnv } = require(path.join(agents, "antigravity-acp.cjs"));
  const output = antigravityEnv({ ...input, command: input.command ?? undefined, harness: input.harness ?? undefined, tmpdir: input.tmpdir ?? undefined });
  record("antigravityEnv", input, output);
}
for (const vendor of vendors) {
  for (const platform of ["darwin", "linux", "win32"]) {
    for (const args of [null, ["--flag"]]) {
      const input = { vendor, command: "/opt/bin/agent", args, harness: null, env: { PATH: "/bin" }, tmpdir: "/tmp/run", platform };
      const launch = configs[vendor].spawn({ ...input, args: args ?? undefined, harness: undefined });
      record("spawn", input, { command: launch.command, args: [...launch.args], env: launch.env });
    }
  }
}

const optionSets = [
  [{ optionId: "a1", kind: "allow_once" }, { optionId: "a2", kind: "allow_always" }, { optionId: "r1", kind: "reject_once" }],
  [{ optionId: "a2", kind: "allow_always" }, { optionId: "r2", kind: "reject_always" }],
  [],
];
for (const options of optionSets) {
  for (const decision of ["allow", "allow-for-chat", "deny", "other"]) {
    for (const once of [false, true]) record("pickOption", { options, decision, once }, pickOption(options, decision, { once }));
  }
}

const permissionCalls = [
  { toolCallId: "c1", kind: "execute", title: "ls", rawInput: { command: ["bash", "-lc", "git status"], cwd: "/w" } },
  { toolCallId: 9, kind: "execute", rawInput: { command: "git push origin main" } },
  { toolCallId: "e1", kind: "edit", content: [{ type: "diff", path: "/w/a.txt", oldText: "a", newText: "b" }] },
  { toolCallId: "e2", kind: "edit", content: [{ type: "diff", path: "/w/new.txt", oldText: null, newText: "x" }] },
  { toolCallId: "e3", kind: "edit", content: [{ type: "diff", path: "/w/a.txt", oldText: "a", newText: "b" }], locations: [{ path: "/w/b.txt" }] },
  { toolCallId: "d1", kind: "delete", locations: [{ path: "/w/gone.txt" }] },
  { toolCallId: "m1", kind: "move" },
  { toolCallId: "o1", kind: "other", title: "mcp__linear__create_issue", rawInput: { title: "Bug" } },
  { toolCallId: "o2", kind: "fetch", title: "Fetch the page?" },
];
for (const call of permissionCalls) {
  for (const options of optionSets.slice(0, 2)) {
    record("permissionRequest", { requestId: "1:7", call, options }, acpPermissionRequest("1:7", call, options));
  }
}

const lines = (items) => items.map((item) => JSON.stringify(item)).join(",\n");
const named = Object.entries(lists).map(([name, list]) => `${JSON.stringify(name)}: ${JSON.stringify(list)}`);
process.stdout.write(`{"lists": {\n${named.join(",\n")}\n},\n"records": [\n${lines(records)}\n]}\n`);
