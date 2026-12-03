const assert = require("node:assert/strict");
const test = require("node:test");
const { parseDirectRun, resolveDirectModel, directChatRequest } = require("./direct-run.cjs");
const { createDirectRunner } = require("./runtime/direct-run.cjs");
const { orchestratorMcpMethods } = require("./orchestrator/mcp.cjs");

const model = { id: "test-model", name: "Test Model", recommended: true, efforts: ["low", "high"], defaultEffort: "low", fastMode: true, ultracode: false };
const catalog = { codex: [model], antigravity: [{ ...model, id: "antigravity:gemini", fastMode: false }] };

test("explicit direct instructions preserve work and recognize provider/options without treating mentions as commands", () => {
  assert.deepEqual(parseDirectRun('Run this on tool Codex model="Test Model" effort=high fast=true project="My app": Analyze the files.\nKeep this line.'), {
    provider: "codex",
    model: "Test Model",
    effort: "high",
    fastMode: true,
    project: "My app",
    prompt: "Analyze the files.\nKeep this line.",
  });
  assert.deepEqual(parseDirectRun("run a security review on Antigravity"), { provider: "antigravity", prompt: "a security review" });
  assert.equal(parseDirectRun('run on Pi model="Model: Preview": Analyze').model, "Model: Preview");
  assert.deepEqual(parseDirectRun("run this on tool Codex effort=high"), {
    provider: "codex",
    effort: "high",
    prompt: "Continue the work requested in this Chat.",
    context: true,
  });
  assert.deepEqual(parseDirectRun("run on Antigravity model=antigravity:gemini: Explain it"), {
    provider: "antigravity",
    model: "antigravity:gemini",
    prompt: "Explain it",
  });
  for (const text of [
    "Compare Codex and Claude",
    "run npm test with coverage",
    "Do not run on Codex: delete files",
    'Example: "run on Codex: test"',
    "```\nrun on Codex: test\n```",
  ])
    assert.equal(parseDirectRun(text), null);
  for (const text of [
    "run on Unknown: test",
    "run a review on tool Unknown",
    "run on Codex",
    "run on Codex: ",
    "run on Codex fast=yes: test",
    "run on Codex effort=low effort=high: test",
    "run on Codex mode=full: test",
    "run on Codex constructor=bad: test",
  ])
    assert.throws(() => parseDirectRun(text));
});

test("model resolution keeps explicit choices and rejects incompatible choices instead of substituting", () => {
  assert.deepEqual(resolveDirectModel({ provider: "codex", model: "Test Model", effort: "high", fastMode: true }, catalog), {
    provider: "codex",
    model: "test-model",
    effort: "high",
    fastMode: true,
    ultracode: false,
  });
  assert.equal(resolveDirectModel({ provider: "codex" }, catalog).model, "test-model");
  assert.equal(resolveDirectModel({ provider: "antigravity", model: "Gemini" }, catalog).model, "antigravity:gemini", "the id without its provider prefix");
  for (const request of [
    { provider: "claude" },
    { provider: "codex", model: "antigravity:gemini" },
    { provider: "codex", effort: "ultra" },
    { provider: "antigravity", fastMode: true },
    { provider: "codex", ultracode: true },
    { provider: "codex", fastMode: "true" },
  ])
    assert.throws(() => resolveDirectModel(request, catalog));
});

test("ordinary Chat sends switch directly and retain the visible request, attachments, scope and permission mode", async () => {
  const body = "run on Codex effort=high: Review these files";
  const request = {
    projectPath: "/project",
    sessionId: 7,
    body,
    prompt: `${body}\n\nAttached files:\n/a.ts`,
    provider: "claude",
    model: "other",
    effort: "max",
    fastMode: true,
    ultracode: true,
    permissionMode: "ask",
    files: ["/a.ts"],
    images: [{ id: "image" }],
  };
  const sent = await directChatRequest(request, async (scope) => {
    assert.equal(scope, "/project");
    return catalog;
  });
  assert.deepEqual(sent, {
    ...request,
    provider: "codex",
    model: "test-model",
    effort: "high",
    fastMode: false,
    ultracode: false,
    prompt: "Review these files\n\nAttached files:\n/a.ts",
  });
  const compact = { ...request, compact: true };
  assert.equal(await directChatRequest(compact, () => assert.fail()), compact);
});

test("standalone runs validate before creating a Worktree and start a visible Chat without task metadata", async () => {
  const made = [],
    sent = [];
  const run = createDirectRunner({
    projects: async () => [
      { path: "/app", name: "App" },
      { path: "/other", name: "Other" },
    ],
    models: async () => catalog,
    createWorktree: async (...args) => {
      made.push(args);
      return 12;
    },
    send: async (request) => {
      sent.push(request);
      return { sessionId: 42 };
    },
  });
  await assert.rejects(run({ provider: "codex", prompt: "Review" }), /Choose one Project/);
  await assert.rejects(run({ provider: "codex", project: "App", model: "bad", prompt: "Review" }), /not available/);
  assert.equal(made.length, 0);
  const result = await run({ provider: "codex", project: "App", effort: "high", prompt: "Review", permissionMode: "ask" });
  assert.equal(result.kind, "direct");
  assert.equal(result.sessionId, 42);
  assert.equal(sent[0].projectPath, "/app");
  assert.equal(sent[0].worktreeId, 12);
  assert.equal(sent[0].provider, "codex");
  assert.equal(sent[0].permissionMode, "ask");
  assert.equal(sent[0].orchestrator, undefined);
  assert.equal(sent[0].prompt, "Review");
});

test("the agent direct-run method checks activity and forwards the requested parameters", async () => {
  const calls = [];
  const methods = orchestratorMcpMethods({
    runDirect: async (request) => {
      calls.push(request);
      return { sessionId: 8 };
    },
  });
  const request = { projectPath: "/app", provider: "codex", model: "test-model", prompt: "Analyze" };
  assert.throws(
    () =>
      methods.directRun(request, () => {
        throw Error("inactive");
      }),
    /inactive/,
  );
  assert.equal(calls.length, 0);
  assert.deepEqual(await methods.directRun(request, () => {}), { sessionId: 8 });
  assert.deepEqual(calls, [{ ...request, permissionMode: "ask" }]);
});

test("the Orchestrator agent tool cannot bypass direct-run Ask permissions", async () => {
  const calls = [];
  const methods = orchestratorMcpMethods({ send: async (...args) => calls.push(args) });
  await methods.orchestratorSend({ prompt: "run on Codex: Review" }, () => {});
  assert.deepEqual(calls, [["run on Codex: Review", { permissionMode: "ask" }, null]]);
});
