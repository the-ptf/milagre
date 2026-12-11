const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");
const { createWorkSuggestions } = require("./work-suggestions.cjs");
const { setup: setupOrchestrator, until } = require("./service-test-helpers.cjs");
const { placedColumn, taskBlockedText } = require("@milagre/shared/orchestrator");
const { withTaskChat } = require("../runtime/orchestrator-wiring.cjs");
const { createTaskTools } = require("./task-tools.cjs");

function setup() {
  let state = { sessions: { 1: { id: 1 }, 2: { id: 2, orchestrator: { taskId: "t2", hidden: true } } } };
  const sessionId = (chatId) => Number(chatId.split("#")[1]);
  const tools = createTaskTools({
    taskOf: (chatId) => state.sessions[sessionId(chatId)]?.orchestrator ?? null,
    mark: (chatId, patch) =>
      new Promise((resolve) =>
        setImmediate(() => {
          state = withTaskChat(state, sessionId(chatId), patch);
          resolve();
        }),
      ),
    now: () => 42,
  });
  return { tools, session: (id) => state.sessions[id], settled: () => new Promise((resolve) => setImmediate(resolve)) };
}

test("only an Orchestrator task Chat's agent gets task_blocked", () => {
  const { tools } = setup();
  assert.deepEqual(tools.definitions("/p#1"), []);
  assert.deepEqual(
    tools.definitions("/p#2").map((tool) => [tool.name, tool.readOnly]),
    [["task_blocked", false]],
  );
});

test("task_blocked keeps the task in Needs you with its reason until the next turn starts", async () => {
  const { tools, session, settled } = setup();
  const [blocked] = tools.definitions("/p#2");
  const reply = await blocked.run({ reason: "Sign in to the resend MCP server with /mcp,\nthen reply continue." });
  assert.match(reply, /Needs you/);
  assert.deepEqual(session(2).orchestrator.blocked, { reason: "Sign in to the resend MCP server with /mcp, then reply continue.", at: 42 });
  assert.equal(taskBlockedText(session(2)), "Blocked: Sign in to the resend MCP server with /mcp, then reply continue.");
  tools.observe("/p#2", { type: "turn-completed" });
  await settled();
  assert.ok(session(2).orchestrator.blocked, "ending the turn keeps it");
  tools.observe("/p#2", { type: "turn-started" });
  await settled();
  assert.equal(Object.hasOwn(session(2).orchestrator, "blocked"), false);
  assert.equal(session(2).orchestrator.taskId, "t2", "clearing it keeps the task mark");
  await assert.rejects(blocked.run({ reason: " \n " }), /what the owner must do/);
});

test("a column the owner moved a task to holds until its next turn starts", async () => {
  const { tools, session, settled } = setup();
  tools.observe("/p#2", { type: "turn-started" });
  await settled();
  assert.deepEqual(session(2).orchestrator, { taskId: "t2", hidden: true }, "nothing to clear leaves the Chat alone");
  Object.assign(session(2), withTaskChat({ sessions: { 2: session(2) } }, 2, { column: "review" }).sessions[2]);
  assert.equal(placedColumn(session(2)), "review");
  tools.observe("/p#2", { type: "turn-completed" });
  await settled();
  assert.equal(placedColumn(session(2)), "review");
  tools.observe("/p#2", { type: "turn-started" });
  await settled();
  assert.equal(placedColumn(session(2)), null);
});

const executionScopeForChat = (_chat, permissionMode = "ask") => ({ projectPaths: ["/p/happiergym"], permissionMode });

test("separate work is opt-in, scoped to the calling Chat, and resolved once across clients", async (t) => {
  const { store, orchestrator, calls, dir } = setupOrchestrator(t, { reply: { project: "/p/rdfood", role: "build", title: "Fix rotation", confidence: 0.95 } });
  const session = { id: 1, permissionMode: "ask" };
  const source = "/p/happiergym#1";
  const service = createWorkSuggestions({ store, orchestrator, executionScopeForChat, sessionOf: (key) => (key === source ? session : null) });
  assert.deepEqual(service.tools(source), []);
  orchestrator.saveSettings({ suggestSeparateWorkInChats: true, autoStart: false, permissionMode: "full" });
  const [tool] = service.tools(source);
  const input = { title: "Fix rotation", brief: "Reconfigure the decoder when the screen rotates." };
  const propose = async () => JSON.parse(await tool.run(input));
  const { suggestionId } = await propose();
  assert.equal((await propose()).suggestionId, suggestionId);
  assert.equal(store.read().tasks.length, 0);
  await Promise.all([service.resolve(suggestionId, "accept"), service.resolve(suggestionId, "accept")]);
  await until(() => store.task(suggestionId)?.state === "waiting");
  assert.equal(store.task(suggestionId).projectPath, "/p/happiergym");
  const saved = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") }).read();
  assert.equal(saved.suggestions[0].status, "accepted");
  assert.equal(saved.tasks[0].sourceChatId, source);
  assert.equal(saved.messages.find((message) => message.taskId === suggestionId && message.role === "user").sourceChatId, source);
  assert.equal(saved.tasks[0].request, input.title);
  assert.equal(saved.tasks[0].permissionMode, "ask");
  assert.deepEqual(saved.tasks[0].executionGrant.projectPaths, ["/p/happiergym"]);
  await assert.rejects(tool.run({ title: "Another fix", brief: "Different work" }), /can still be undone/);
  assert.equal(store.read().tasks.length, 1);
  assert.equal(calls.sent.length, 0);
  await service.resolve(suggestionId, "undo");
  assert.equal(store.read().tasks.length, 0);
  const pending = store.read().suggestions[0];
  assert.notEqual(pending.id, suggestionId);
  assert.equal(pending.status, "pending");
  await assert.rejects(service.resolve(suggestionId, "accept"), /no longer available/);
  await service.resolve(pending.id, "accept-brief");
  assert.equal(store.task(pending.id).request, input.title + "\n\n" + input.brief);
  await until(() => store.task(pending.id)?.state === "waiting");
  await service.resolve(pending.id, "undo");
  await service.resolve(store.read().suggestions[0].id, "dismiss");
  assert.equal((await propose()).status, "dismissed");
  session.routine = { runId: "run" };
  assert.deepEqual(service.tools(source), []);
  orchestrator.saveSettings({ suggestionScope: "all" });
  const routine = JSON.parse(await tool.run({ title: "Follow up", brief: "Review the other decoder" }));
  assert.equal(routine.status, "pending");
  orchestrator.saveSettings({ suggestionScope: "personal" });
  assert.deepEqual(store.read().suggestions, []);
  orchestrator.saveSettings({ suggestSeparateWorkInChats: false });
  assert.equal((await propose()).status, "disabled");
});

test("undo while the router is running cannot resurrect the task", async (t) => {
  let finish;
  const { store, orchestrator, calls } = setupOrchestrator(t, {
    extraPorts: {
      routerCall: () => () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  orchestrator.saveSettings({ suggestSeparateWorkInChats: true, startDelaySeconds: 0 });
  const service = createWorkSuggestions({ store, orchestrator, executionScopeForChat, sessionOf: () => ({ id: 1 }) });
  const [tool] = service.tools("/p/happiergym#1");
  const { suggestionId } = JSON.parse(await tool.run({ title: "Fix rotation", brief: "Separate decoder change" }));
  await service.resolve(suggestionId, "accept");
  await until(() => Boolean(finish));
  await service.resolve(suggestionId, "undo");
  finish(JSON.stringify({ project: "/p/happiergym", role: "build", title: "Fix rotation", confidence: 1 }));
  await until(() => !orchestrator.isStarting(suggestionId));
  assert.equal(store.read().suggestions[0].status, "pending");
  assert.deepEqual(store.read().tasks, []);
  assert.deepEqual(calls.emptyChats, []);
});

test("a separate task cannot start in the source checkout when Worktree creation fails", async (t) => {
  const { store, orchestrator, calls } = setupOrchestrator(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix rotation", confidence: 1 },
    extraPorts: {
      createWorktree: async () => {
        throw new Error("Worktree unavailable");
      },
    },
  });
  orchestrator.saveSettings({ suggestSeparateWorkInChats: true, startDelaySeconds: 0 });
  const service = createWorkSuggestions({ store, orchestrator, executionScopeForChat, sessionOf: () => ({ id: 1 }) });
  const [tool] = service.tools("/p/happiergym#1");
  const { suggestionId } = JSON.parse(await tool.run({ title: "Fix rotation", brief: "Handle rotated frames" }));
  await service.resolve(suggestionId, "accept");
  await until(() => store.task(suggestionId)?.state === "failed");
  assert.match(store.task(suggestionId).error, /Worktree unavailable/);
  assert.deepEqual(calls.emptyChats, []);
  assert.equal(store.task(suggestionId).step, null);
  await service.resolve(suggestionId, "undo");
  assert.equal(store.task(suggestionId), null);
});

for (const phase of ["reply lost", "request lost", "peer swept", "move swept", "move missing", "another role", "legacy reservation", "replacement peer"]) {
  test(`Re-route reconciles a suggestion after a disconnected handoff (${phase})`, async (t) => {
    const delivered = ["reply lost", "peer swept", "move swept", "another role"].includes(phase);
    const peer = setupOrchestrator(t, { extraPorts: { capacity: async () => ({ cpu: 0.1, memoryFree: 0.8, agents: 0 }) } });
    let receiver = peer.orchestrator;
    let connected = false;
    let supportsIds = true;
    const requests = [];
    const origin = setupOrchestrator(t, {
      reply: { project: "/p/happiergym", role: "build", title: "Fix rotation", confidence: 1 },
      remote: {
        enabled: () => true,
        list: () => [{ id: "peer", name: "Studio" }],
        invoke: async (_id, method, args) => {
          if (connected && method === "orchestrator:cancel-handoff") return receiver.cancelHandoff(args[0]);
          if (connected && method === "orchestrator:task:reroute") return receiver.reroute(...args);
          if (method === "orchestrator:capacity") return { ...(await receiver.capacity()), suggestionHandoffIds: supportsIds };
          if (method === "orchestrator:read" && connected) return receiver.snapshot();
          if (method === "orchestrator:start-here") {
            requests.push(args[0]);
            if (connected) return receiver.startHere(args[0]);
            if (delivered) await peer.orchestrator.startHere(args[0]);
            throw new Error("Connection closed");
          }
          throw new Error(method);
        },
      },
    });
    origin.orchestrator.saveSettings({ suggestSeparateWorkInChats: true, startDelaySeconds: 0 });
    const service = createWorkSuggestions({
      store: origin.store,
      orchestrator: origin.orchestrator,
      executionScopeForChat,
      sessionOf: () => ({ permissionMode: "ask" }),
    });
    const [tool] = service.tools("/p/happiergym#1");
    const { suggestionId } = JSON.parse(await tool.run({ title: "Fix rotation", brief: "Update the decoder" }));
    await service.resolve(suggestionId, "accept");
    await until(() => origin.store.task(suggestionId)?.state === "failed" && !origin.orchestrator.isStarting(suggestionId));
    const persisted = createOrchestratorStore({ file: path.join(origin.dir, "orchestrator.json") });
    assert.equal(persisted.pendingHandoff(suggestionId).origin, requests[0].origin);
    assert.ok(!JSON.stringify(origin.orchestrator.snapshot()).includes(requests[0].origin));
    assert.equal(requests[0].sourceChatId, origin.store.handoffLedgerId() + "|/p/happiergym#1");
    assert.equal(peer.calls.emptyChats.length, delivered ? 1 : 0);
    await assert.rejects(origin.orchestrator.reroute(suggestionId));
    assert.equal(origin.store.task(suggestionId).state, "failed");
    connected = true;
    if (phase === "peer swept" || phase === "move swept") {
      const { createTaskSweep } = require("./task-sweep.cjs");
      const { createOrchestrator } = require("./service.cjs");
      const sweep = createTaskSweep({
        store: peer.store,
        ports: {
          ...peer.ports,
          doneSettings: () => ({ retentionHours: 24 }),
          busy: () => new Set(),
          heldState: () => ({ sessions: { 7: { archived: true } } }),
        },
      });
      assert.deepEqual(await sweep.sweep(), [suggestionId]);
      receiver = createOrchestrator({ store: createOrchestratorStore({ file: path.join(peer.dir, "orchestrator.json") }), ports: peer.ports });
      await assert.rejects(receiver.startHere({ ...requests[0], prompt: "Different work" }), /another task/);
      assert.deepEqual(await receiver.startHere(requests[0]), { id: suggestionId, retired: true });
      await origin.orchestrator.reroute(suggestionId, phase === "move swept" ? { projectPath: "/p/happiergym" } : {});
      assert.equal(origin.store.task(suggestionId), null);
      assert.equal(peer.calls.emptyChats.length, 1);
      assert.equal(origin.calls.emptyChats.length, 0);
      return;
    }
    if (phase === "legacy reservation" || phase === "replacement peer") {
      if (phase === "legacy reservation") origin.store.updateTask(suggestionId, () => ({}), { reservation: { id: suggestionId, handoff: null } });
      else receiver = setupOrchestrator(t).orchestrator;
      await assert.rejects(origin.orchestrator.reroute(suggestionId), /Cannot verify the original handoff/);
      assert.equal(requests.length, 1);
      assert.equal(origin.store.task(suggestionId).state, "failed");
      return;
    }
    if (phase === "move missing") {
      await origin.orchestrator.reroute(suggestionId, { projectPath: "/p/happiergym" });
      assert.deepEqual(await receiver.startHere(requests[0]), { id: suggestionId, retired: true });
      await until(() => origin.calls.sent.length === 1);
      assert.equal(peer.calls.emptyChats.length, 0);
      return;
    }
    if (phase === "another role") {
      await until(() => !receiver.isStarting(suggestionId));
      await origin.orchestrator.reroute(suggestionId, { role: "research" });
      await until(() => peer.calls.sent.length === 2 && origin.store.task(suggestionId).role === "research");
      assert.equal(origin.store.task(suggestionId).sourceChatId, "/p/happiergym#1");
      return;
    }
    if (!delivered) {
      supportsIds = false;
      await assert.rejects(origin.orchestrator.reroute(suggestionId), /cannot receive this suggestion/);
      assert.equal(requests.length, 1);
      assert.equal(origin.store.task(suggestionId).state, "failed");
      supportsIds = true;
    }
    await origin.orchestrator.reroute(suggestionId);
    await until(() => origin.store.task(suggestionId).state === "started");
    assert.equal(origin.store.pendingHandoff(suggestionId), undefined);
    assert.ok(!origin.store.read().messages.some((message) => message.kind === "failed" && message.text.startsWith("Could not confirm")));
    assert.ok(origin.store.read().messages.some((message) => message.kind === "started" && message.text.includes("Studio")));
    assert.deepEqual(requests, delivered ? [requests[0]] : [requests[0], requests[0]]);
    assert.equal(origin.store.task(suggestionId).remoteTaskId, suggestionId);
    assert.equal((await peer.orchestrator.startHere(requests[0])).id, suggestionId);
    assert.equal(peer.calls.emptyChats.length, 1);
    assert.equal(origin.calls.emptyChats.length, 0);
  });
}

test("a reserved peer start survives a restart and simultaneous delivery", async (t) => {
  const { createOrchestrator } = require("./service.cjs");
  const peer = setupOrchestrator(t);
  const id = require("node:crypto").randomUUID();
  const request = {
    suggestionId: id,
    prompt: "Review the decoder",
    title: "Decoder",
    sourceChatId: "sender|/source#1",
    role: "research",
    origin: await peer.ports.originOf("/p/happiergym"),
    reason: "Original route",
    checks: ["Review complete"],
  };
  const file = path.join(peer.dir, "orchestrator.json");
  const updateTask = peer.store.updateTask;
  peer.store.updateTask = () => {
    throw new Error("Interrupted before start");
  };
  await assert.rejects(peer.orchestrator.startHere(request), /Interrupted/);
  peer.store.updateTask = updateTask;
  const store = createOrchestratorStore({ file });
  const receiver = createOrchestrator({ store, ports: peer.ports });
  await Promise.all([receiver.startHere(request), receiver.startHere(request)]);
  await until(() => peer.calls.sent.length === 1);
  assert.equal(store.task(id).role, "research");
  assert.equal(store.task(id).reason.project, "Original route");
  assert.equal(peer.calls.emptyChats.length, 1);
});

test("a failed acceptance write leaves the conversation and suggestion retryable", async (t) => {
  const { store, orchestrator, calls } = setupOrchestrator(t, { reply: { project: "/p/happiergym", role: "build", title: "Decoder", confidence: 1 } });
  orchestrator.saveSettings({ suggestSeparateWorkInChats: true, startDelaySeconds: 0 });
  const service = createWorkSuggestions({ store, orchestrator, executionScopeForChat, sessionOf: () => ({ id: 1 }) });
  const [tool] = service.tools("/p/happiergym#1");
  const { suggestionId } = JSON.parse(await tool.run({ title: "Review the decoder", brief: "Check the reader" }));
  const update = store.update;
  store.update = (change, options) =>
    update((current) => {
      const next = change(current);
      if (next.messages.length > current.messages.length) throw new Error("Conversation write failed");
      return next;
    }, options);
  await assert.rejects(service.resolve(suggestionId, "accept"), /Conversation write failed/);
  assert.equal(store.read().suggestions[0].status, "pending");
  assert.equal(store.task(suggestionId), null);
  store.update = update;
  await Promise.all([service.resolve(suggestionId, "accept"), service.resolve(suggestionId, "accept")]);
  await until(() => calls.sent.length === 1);
  assert.equal(store.read().messages.filter((message) => message.role === "user").length, 1);
});

test("a peer cancellation fences an in-flight start before the row exists", async (t) => {
  const { orchestrator, ports, calls, store } = setupOrchestrator(t);
  const projects = await ports.projects();
  const validation = Promise.withResolvers();
  const entered = Promise.withResolvers();
  ports.projects = () => {
    entered.resolve();
    return validation.promise;
  };
  const id = require("node:crypto").randomUUID();
  const ledgerId = store.handoffLedgerId();
  const start = orchestrator.startHere({
    suggestionId: id,
    sourceChatId: "sender|/source#1",
    prompt: "Review the decoder",
    origin: await ports.originOf(projects[0].path),
    role: "build",
    title: "Decoder",
    handoffLedgerId: ledgerId,
  });
  await entered.promise;
  assert.deepEqual(await orchestrator.cancelHandoff({ id, ledgerId }), { id, cancelled: true });
  validation.resolve(projects);
  assert.deepEqual(await start, { id, retired: true });
  assert.equal(calls.emptyChats.length, 0);
});
