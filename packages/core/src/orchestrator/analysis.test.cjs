const assert = require("node:assert/strict");
const test = require("node:test");
const { setup, until, settled } = require("./service-test-helpers.cjs");
const { createOrchestratorStore } = require("./store.cjs");
const path = require("node:path");

const analysis = { provider: "codex", model: "gpt-6.2-astra" };
const models = async () => ({ codex: [{ id: analysis.model, name: "GPT-6.2-Astra", recommended: true }], claude: [] });

test("text, voice and structured analysis select the same model without changing task defaults", async (t) => {
  const variants = [
    ["/analyze codex/gpt-6.2-astra: review happiergym authentication", {}],
    ["Analyze with Codex 6.2 Astra: review happiergym authentication", { call: "voice-call" }],
    ["Analyze happiergym authentication with Codex 6.2 Astra.", {}],
    ["Use Codex 6.2 Astra to analyze happiergym authentication", { call: "voice-call" }],
    ["review happiergym authentication", { analysis }],
    ["/analyze codex: review happiergym authentication", {}],
  ];
  for (const [prompt, options] of variants) {
    const { orchestrator, store, calls, dir } = setup(t, {
      reply: { intent: "assist", reply: "Looking at authentication." },
      extraPorts: { models },
    });
    orchestrator.saveSettings({ outcome: "merged" });
    const task = await orchestrator.send(prompt, options);
    await settled(orchestrator, task.id);
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.sent[0].provider, "codex");
    assert.equal(calls.sent[0].model, analysis.model);
    assert.match(calls.sent[0].prompt, /Do not edit files/);
    assert.doesNotMatch(calls.sent[0].prompt, /only after its pull request is merged/);
    assert.deepEqual(store.task(task.id).analysis, analysis);
    assert.equal(store.task(task.id).outcome, "reply");
    assert.equal(store.read().settings.outcome, "merged");
    assert.equal(store.read().messages.find((message) => message.role === "user").text, prompt);
    const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json"), emit: () => {} });
    assert.deepEqual(reloaded.task(task.id).analysis, analysis);
    await orchestrator.messageTask(task.id, "Explain the risks in more detail");
    assert.equal(calls.sent[1].model, analysis.model);
    assert.match(calls.sent[1].prompt, /Do not edit files/);
  }
});

test("unavailable, ambiguous and malformed choices do not create a task or use a fallback", async (t) => {
  const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
  for (const text of ["/analyze codex/missing: review happiergym", "/analyze unknown/model: review happiergym", "/analyze codex", "/analyze codex:   "]) {
    await assert.rejects(orchestrator.send(text));
  }
  assert.equal(store.read().tasks.length, 0);
  assert.equal(calls.sent.length, 0);
  await assert.rejects(orchestrator.send("/analyze codex: review happiergym", { analysis }), /not both/);
  const ambiguous = setup(t, {
    extraPorts: {
      models: async () => ({
        codex: [
          { id: "one", name: "Astra" },
          { id: "two", name: "Astra" },
        ],
      }),
    },
  });
  await assert.rejects(ambiguous.orchestrator.send("Analyze with Codex Astra: review happiergym"), /ambiguous/);
});

test("a selected analysis keeps its model through project selection and rerouting", async (t) => {
  const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
  const task = await orchestrator.send("/analyze codex/gpt-6.2-astra: review authentication");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "needs-project");
  assert.equal(store.read().messages.at(-1).text, "Which Project is this for?");
  await orchestrator.pickProject(task.id, "/p/happiergym");
  await until(() => calls.sent.length === 1);
  await orchestrator.reroute(task.id, { role: "build" });
  await until(() => calls.sent.length === 2);
  assert.equal(calls.sent[1].model, analysis.model);
  assert.match(calls.sent[1].prompt, /Do not edit files/);
});

test("a pinned analysis never changes provider on a usage limit", async (t) => {
  const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
  const task = await orchestrator.send("review happiergym authentication", { analysis });
  await settled(orchestrator, task.id);
  const saved = store.task(task.id);
  orchestrator.observe(`${saved.projectPath}#${saved.sessionId}`, { type: "turn-failed", limit: { provider: "codex" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.sent.length, 1);
  assert.equal(store.task(task.id).limit.provider, "codex");
  const next = await orchestrator.send("review happiergym timer", { analysis });
  await settled(orchestrator, next.id);
  assert.equal(store.task(next.id).state, "failed");
  assert.match(store.task(next.id).error, /usage limit/);
  assert.equal(calls.sent.length, 1);
});

test("another computer honors the selected analysis even with a different role and outcome", async (t) => {
  const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
  const task = await orchestrator.startHere({
    prompt: "review authentication",
    title: "Authentication review",
    origin: "git@github.com:me/happiergym",
    role: "build",
    outcome: "merged",
    permissionMode: "ask",
    analysis,
  });
  await until(() => calls.sent.length === 1);
  assert.equal(store.task(task.id).outcome, "reply");
  assert.deepEqual(store.task(task.id).analysis, analysis);
  assert.equal(calls.sent[0].model, analysis.model);
  assert.equal(calls.sent[0].permissionMode, "ask");
  await assert.rejects(
    orchestrator.startHere({ prompt: "review", origin: "git@github.com:me/happiergym", analysis: { provider: "codex", model: "missing" } }),
    /unavailable/,
  );
});

test("a new analysis choice on a reply starts its own task and MCP forwards the same options", async (t) => {
  const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
  const first = await orchestrator.send("review happiergym", { analysis });
  await settled(orchestrator, first.id);
  const replyTo = store.read().messages.find((message) => message.role === "user").id;
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const mcp = orchestratorMcpMethods({ send: orchestrator.send });
  const second = await mcp.orchestratorSend({ prompt: "review happiergym again", analysis, replyTo }, () => {});
  await settled(orchestrator, second.id);
  assert.notEqual(first.id, second.id);
  assert.equal(calls.emptyChats.length, 2);
  assert.deepEqual(store.task(second.id).analysis, analysis);
});

test("placement sends the exact choice only to computers that support analysis selection", async (t) => {
  for (const supported of [false, true]) {
    const invoked = [];
    const remote = {
      enabled: () => true,
      list: () => [{ id: "other", name: "Other computer" }],
      invoke: async (id, method, args) => {
        invoked.push([method, args]);
        if (method === "orchestrator:capacity")
          return {
            cpu: 0,
            memoryFree: 1,
            agents: 0,
            analysisSelection: supported,
            projects: [{ path: "/other/happiergym", origin: "git@github.com:me/happiergym" }],
          };
        if (method === "orchestrator:read")
          return { tasks: [{ id: "remote", state: "started", analysis, provider: analysis.provider, model: analysis.model, sessionId: 99, reason: {} }] };
        return { id: "remote" };
      },
    };
    const { orchestrator, store, calls } = setup(t, { remote, extraPorts: { models } });
    const task = await orchestrator.send("review happiergym", { analysis });
    await until(() => store.task(task.id).state === "started");
    const handoff = invoked.find(([method]) => method === "orchestrator:start-here");
    if (supported) {
      assert.deepEqual(handoff[1][0].analysis, analysis);
      assert.equal(handoff[1][0].outcome, "reply");
      assert.equal(calls.sent.length, 0);
    } else {
      assert.equal(handoff, undefined);
      assert.equal(calls.sent[0].model, analysis.model);
    }
  }
});

test("ordinary analysis wording still uses the router instead of being treated as a model command", async (t) => {
  for (const prompt of ["Use the profiler to analyze happiergym", "Analyze with care: review happiergym", "Please analyze happiergym with the security tool"]) {
    const { orchestrator, store, calls } = setup(t);
    const task = await orchestrator.send(prompt);
    await settled(orchestrator, task.id);
    assert.equal(store.task(task.id).analysis, null);
    assert.equal(calls.sent[0].body, prompt);
    assert.equal(calls.sent[0].model, "claude-opus-5-5");
  }
});

test("voice requests keep their model through polite wording and spoken version numbers", async (t) => {
  for (const prompt of [
    "Can you analyze authentication in happiergym using Codex six point two Astra please",
    "Could you please use Codex six point two Astra to analyze happiergym authentication",
    "Please analyze happiergym authentication with Codex 6 point 2 Astra, please.",
    "Would you analyze happiergym authentication with Codex six dot two Astra?",
  ]) {
    const { orchestrator, store, calls } = setup(t, { extraPorts: { models } });
    const task = await orchestrator.send(prompt, { call: "voice-call" });
    await settled(orchestrator, task.id);
    assert.deepEqual(store.task(task.id).analysis, analysis, prompt);
    assert.equal(calls.sent[0].model, analysis.model);
    const message = store.read().messages.find((entry) => entry.role === "user");
    assert.equal(message.text, prompt);
    assert.equal(message.call, "voice-call");
  }
});
