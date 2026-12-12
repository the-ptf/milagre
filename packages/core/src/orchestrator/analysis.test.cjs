const assert = require("node:assert/strict");
const test = require("node:test");
const { setup, until, settled } = require("./service-test-helpers.cjs");
const { createOrchestratorStore } = require("./store.cjs");
const path = require("node:path");

const analysis = { provider: "codex", model: "gpt-6.2-astra" };
const models = async () => ({ codex: [{ id: analysis.model, name: "GPT-6.2-Astra", recommended: true }], claude: [] });

test("an unquoted analysis command or model selection takes precedence over an open choice", async (t) => {
  const { orchestrator, store } = setup(t, { extraPorts: { models } });
  for (const [label, options] of [
    ["/analyze codex: review happiergym", {}],
    ["All PRs", { analysis }],
  ]) {
    const ask = store.addMessage({ role: "user", text: "Which PRs merged?" });
    store.addMessage({ role: "bot", answers: ask.id, choices: [label, "Other"], text: "Which scope?" });
    const task = await orchestrator.send(label, options);
    await settled(orchestrator, task.id);
    assert.deepEqual(store.task(task.id).analysis, analysis);
    assert.equal(store.task(task.id).scopeQuestion, undefined);
    assert.equal(store.read().messages.findLast((message) => message.role === "user").replyTo, null);
  }
});

test("an MCP execution handoff keeps the caller's mode and Project grant through storage and rerouting", async (t) => {
  const { orchestrator, store, calls, dir } = setup(t);
  orchestrator.saveSettings({ permissionMode: "full", startDelaySeconds: 0 });
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const mcp = orchestratorMcpMethods({ send: orchestrator.send, callerMode: async () => "ask" });
  const context = { caller: "/p/happiergym#1", currentScope: () => ({ projectPaths: ["/p/happiergym"], capabilities: ["create"] }) };
  const task = await mcp.orchestratorSend({ prompt: "Remove duplicates in happiergym", execution: true }, () => {}, context);
  await settled(orchestrator, task.id);
  assert.equal(calls.sent[0].permissionMode, "ask");
  assert.deepEqual(store.task(task.id).executionGrant, { projectPaths: ["/p/happiergym"], permissionMode: "ask" });
  const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  assert.deepEqual(reloaded.task(task.id).executionGrant, store.task(task.id).executionGrant);
  await orchestrator.reroute(task.id, { projectPath: "/p/rdfood" });
  await until(() => store.task(task.id).state === "failed");
  assert.match(store.task(task.id).error, /originating MCP grant/);
  assert.equal(calls.sent.length, 1);
});

test("out-of-scope MCP execution never creates a local Chat or starts on another computer", async (t) => {
  const invoked = [];
  const remote = { enabled: () => true, list: () => [{ id: "other" }], invoke: async (...args) => invoked.push(args) };
  const { orchestrator, store, calls } = setup(t, { remote });
  orchestrator.saveSettings({ permissionMode: "full", startDelaySeconds: 0 });
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const mcp = orchestratorMcpMethods({ send: orchestrator.send, callerMode: async () => "ask" });
  await assert.rejects(
    mcp.orchestratorSend({ prompt: "Remove duplicates in happiergym", execution: true }, () => {}, {
      currentScope: () => ({ projectPaths: ["/p/rdfood"], capabilities: ["create"] }),
    }),
    /The task did not start: Project is outside the originating MCP grant/,
  );
  const [task] = store.read().tasks;
  assert.equal(task.state, "failed");
  assert.equal(calls.emptyChats.length, 0);
  assert.equal(calls.sent.length, 0);
  assert.equal(invoked.filter(([, method]) => method === "orchestrator:start-here").length, 0);
});

test("a delayed execution handoff cannot raise its persisted permission ceiling", async (t) => {
  const { orchestrator, store, calls } = setup(t);
  orchestrator.saveSettings({ autoStart: false, permissionMode: "full" });
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const mcp = orchestratorMcpMethods({ send: orchestrator.send, callerMode: async () => "ask" });
  const task = await mcp.orchestratorSend({ prompt: "Remove duplicates in happiergym", execution: true }, () => {}, {
    caller: "/p/happiergym#1",
    currentScope: () => ({ projectPaths: ["/p/happiergym"], capabilities: ["create"] }),
  });
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "waiting");
  store.updateTask(task.id, () => ({ permissionMode: "full" }));
  await orchestrator.startNow(task.id);
  assert.equal(store.task(task.id).state, "failed");
  assert.match(store.task(task.id).error, /originating MCP permission mode/);
  assert.equal(calls.emptyChats.length, 0);
});

test("remote execution narrows the grant to the destination Project and refuses receivers without grant enforcement", async (t) => {
  for (const supported of [true, false]) {
    const there = setup(t, {
      extraPorts: {
        projects: async () => [
          { path: "/other/happiergym", name: "happiergym" },
          { path: "/p/rdfood", name: "rdfood" },
        ],
        capacity: async () => ({ cpu: 0, memoryFree: 1, agents: 0 }),
      },
    });
    const remote = {
      enabled: () => true,
      list: () => [{ id: "other", name: "Other computer" }],
      invoke: async (_id, method, args) => {
        if (method === "orchestrator:capacity") return { ...(await there.orchestrator.capacity()), executionGrants: supported };
        if (method === "orchestrator:start-here") return there.orchestrator.startHere(args[0]);
        if (method === "orchestrator:read") return there.orchestrator.snapshot();
        if (method === "orchestrator:task:undo") return there.orchestrator.undo(args[0]);
        throw new Error(`Unexpected remote command: ${method}`);
      },
    };
    const here = setup(t, { remote });
    here.orchestrator.saveSettings({ permissionMode: "full", startDelaySeconds: 0 });
    const { orchestratorMcpMethods } = require("./mcp.cjs");
    const mcp = orchestratorMcpMethods({ send: here.orchestrator.send, callerMode: async () => "ask" });
    const task = await mcp.orchestratorSend({ prompt: "Remove duplicates in happiergym", execution: true }, () => {}, {
      caller: "/p/happiergym#1",
      currentScope: () => ({ projectPaths: ["/p/happiergym"], capabilities: ["create"] }),
    });
    await until(() => here.store.task(task.id).state === "started");
    assert.deepEqual(here.store.task(task.id).executionGrant.projectPaths, ["/p/happiergym"]);
    if (!supported) {
      assert.equal(there.calls.sent.length, 0);
      assert.equal(here.calls.sent[0].permissionMode, "ask");
      continue;
    }
    assert.equal(here.calls.sent.length, 0);
    assert.equal(there.calls.sent[0].permissionMode, "ask");
    const received = there.store.read().tasks[0];
    assert.deepEqual(received.executionGrant.projectPaths, ["/other/happiergym"]);
    await there.orchestrator.reroute(received.id, { projectPath: "/p/rdfood" });
    await until(() => there.store.task(received.id).state === "failed");
    assert.equal(there.calls.sent.length, 1);
    await here.orchestrator.reroute(task.id, { projectPath: "/p/happiergym" });
    await until(() => here.calls.sent.length === 1);
    assert.equal(here.calls.sent[0].permissionMode, "ask");
  }
});

test("a receiver rejects a remote task outside its carried grant before creating a Chat", async (t) => {
  const { orchestrator, store, calls } = setup(t);
  const request = { prompt: "Fix validation", origin: "git@github.com:me/happiergym", execution: true, permissionMode: "ask" };
  await assert.rejects(orchestrator.startHere({ ...request, executionGrant: { projectPaths: ["/p/rdfood"], permissionMode: "ask" } }), /originating MCP grant/);
  await assert.rejects(
    orchestrator.startHere({ ...request, permissionMode: "full", executionGrant: { projectPaths: ["/p/happiergym"], permissionMode: "ask" } }),
    /originating MCP permission mode/,
  );
  assert.equal(store.read().tasks.length, 0);
  assert.equal(calls.emptyChats.length, 0);
});

test("actionable analysis dispatches a new execution task through MCP even when the router chooses the analysis as a follow-up", async (t) => {
  let route;
  const { orchestrator, store, calls, dir } = setup(t, {
    extraPorts: { models, routerCall: () => async () => JSON.stringify(route) },
  });
  orchestrator.saveSettings({ outcome: "merged", startDelaySeconds: 0 });
  route = { intent: "task", project: "/p/happiergym", role: "research" };
  const source = await orchestrator.send("Find removable duplicate code in happiergym", { analysis });
  await settled(orchestrator, source.id);
  route = { intent: "followup", task: source.id, reply: "Sent to the analysis." };
  const { orchestratorMcpMethods, orchestratorTools } = require("./mcp.cjs");
  const { z } = require("zod");
  const host = orchestratorMcpMethods({ send: orchestrator.send });
  const tool = orchestratorTools({
    currentScope: () => ({ projectPaths: ["/p/happiergym"], capabilities: ["create"] }),
    read: () => null,
    act: (name, description, _capability, input, run) => ({ name, description, input, run }),
    host,
    assertActive: () => {},
  }).find((entry) => entry?.name === "orchestrator_send");
  const prompt =
    "In happiergym, extract the duplicate validation in src/auth/login.ts:20 and src/auth/signup.ts:40 into a shared helper. Preserve behavior, test both callers and open a small PR.";
  const execution = await tool.run(z.object(tool.input).parse({ prompt, execution: true }));
  await settled(orchestrator, execution.id);
  assert.equal(store.read().tasks.length, 2);
  assert.equal(store.task(execution.id).state, "started");
  assert.equal(store.task(execution.id).analysis, null);
  assert.equal(store.task(execution.id).outcome, "merged");
  assert.notEqual(store.task(execution.id).sessionId, store.task(source.id).sessionId);
  assert.equal(calls.sent[1].body, prompt);
  assert.doesNotMatch(calls.sent[1].prompt, /<analysis_request>/);
  assert.match(calls.sent[1].prompt, /only after its pull request is merged/);
  assert.match(calls.sent[0].prompt, /orchestrator_send/);
  const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  assert.equal(reloaded.task(execution.id).execution, true);
});

test("execution handoffs respect the owner's manual start setting even when routing returns an answer", async (t) => {
  const { orchestrator, store, calls } = setup(t, { reply: { intent: "chat", reply: "Here are the findings." } });
  orchestrator.saveSettings({ autoStart: false, permissionMode: "ask" });
  const task = await orchestrator.send("Remove duplicate validation in happiergym", { execution: true });
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id)?.state, "waiting");
  assert.equal(store.task(task.id).startAt, null);
  assert.equal(calls.sent.length, 0);
  await orchestrator.startNow(task.id);
  assert.equal(calls.sent[0].permissionMode, "ask");
  assert.equal(store.task(task.id).state, "started");
});

test("execution cannot be redirected by analysis, direct-provider or reply options", async (t) => {
  const { orchestrator, store } = setup(t, { extraPorts: { models } });
  for (const [prompt, options] of [
    ["Fix happiergym", { analysis }],
    ["/analyze codex: review happiergym", {}],
    ["run on Codex: fix happiergym", {}],
    ["Fix happiergym", { replyTo: "analysis-message" }],
  ]) {
    await assert.rejects(orchestrator.send(prompt, { ...options, execution: true }), /execution task/);
  }
  assert.equal(store.read().tasks.length, 0);
});

test("execution survives remote placement and rerouting with its original outcome", async (t) => {
  const { orchestrator, store, calls } = setup(t, { reply: { intent: "assist", reply: "Checking the findings." } });
  orchestrator.saveSettings({ startDelaySeconds: 0 });
  const task = await orchestrator.startHere({
    prompt: "Remove duplicate validation in happiergym",
    title: "Remove duplicate validation",
    origin: "git@github.com:me/happiergym",
    role: "build",
    outcome: "merged",
    permissionMode: "ask",
    execution: true,
  });
  await until(() => calls.sent.length === 1);
  await orchestrator.reroute(task.id);
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).execution, true);
  assert.equal(store.task(task.id).outcome, "merged");
  assert.equal(calls.sent.length, 2);
  assert.equal(calls.sent[1].permissionMode, "ask");
  assert.doesNotMatch(calls.sent[1].prompt, /<analysis_request>/);
});

test("all analysis providers receive the same handoff and answer-only boundaries", async (t) => {
  for (const provider of ["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"]) {
    const model = provider === "pi" ? "pi:ollama/qwen3:8b" : "chosen-model";
    const { orchestrator, calls } = setup(t, { extraPorts: { models: async () => ({ [provider]: [{ id: model }] }) } });
    const task = await orchestrator.send("Find removable duplicates in happiergym", { analysis: { provider, model } });
    await settled(orchestrator, task.id);
    assert.equal(calls.sent[0].provider, provider);
    assert.match(calls.sent[0].prompt, /orchestrator_send\([\s\S]*execution: true/);
    assert.match(calls.sent[0].prompt, /Pure questions[\s\S]*answer-only/);
    assert.match(calls.sent[0].prompt, /report-only or no-follow-up requests[\s\S]*answer-only/);
    assert.doesNotMatch(calls.sent[0].prompt, /request separately/);
  }
});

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
