const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { z } = require("zod");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "local-mcp-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const config = { label: "Editor", grants: { designs: { chatId: "/project#1", designIds: ["one"], capabilities: ["read", "write"] } } };

test("execution handoff scope and mode come from the MCP registry and host, never tool arguments", async (t) => {
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  const { managementToolGroups } = require("./local-mcp-tools.cjs");
  const { orchestratorMcpMethods } = require("./orchestrator/mcp.cjs");
  const { host, projectPath, caller, modes } = steeringHost(t);
  const sends = [];
  Object.assign(host, orchestratorMcpMethods({ send: async (...args) => sends.push(args), callerMode: host.callerMode }));
  const scope = { projectPaths: [projectPath], capabilities: ["create"] };
  const registry = createLocalMcpRegistry({ connection: () => ({ revision: 1, grants: { projects: scope } }) });
  for (const group of managementToolGroups({ host })) registry.registerToolGroup(group);
  const tool = registry.toolsFor(`agent:${caller}`).find((entry) => entry.name === "orchestrator_send");
  const args = { prompt: "Remove duplicates", execution: true };
  await assert.rejects(tool.run({ ...args, executionGrant: { projectPaths: "*", permissionMode: "full" } }), /Unrecognized key/);
  await assert.rejects(tool.run({ ...args, permissionMode: "full" }), /Unrecognized key/);
  for (const mode of ["ask", "auto", "full"]) {
    modes[caller] = mode;
    await tool.run(args);
    assert.deepEqual(sends.at(-1)[2], { projectPaths: [projectPath], permissionMode: mode });
  }
  await registry
    .toolsFor("outside")
    .find((entry) => entry.name === "orchestrator_send")
    .run(args);
  assert.equal(sends.at(-1)[2].permissionMode, "ask");
  scope.projectPaths.push("/later-grant");
  assert.deepEqual(sends[0][2].projectPaths, [projectPath]);
});

test("an execution handoff fails closed without a grant or after the connection is revoked", async () => {
  const { orchestratorMcpMethods } = require("./orchestrator/mcp.cjs");
  let sent = false;
  let active = true;
  const mcp = orchestratorMcpMethods({
    send: async () => {
      sent = true;
    },
    callerMode: async () => {
      active = false;
      return "full";
    },
  });
  const args = { prompt: "Remove duplicates", execution: true };
  await assert.rejects(
    mcp.orchestratorSend(args, () => {}),
    /caller's MCP grant/,
  );
  await assert.rejects(
    mcp.orchestratorSend(
      args,
      () => {
        if (!active) throw new Error("Connection revoked");
      },
      {
        caller: "/project#1",
        currentScope: () => ({ projectPaths: "*", capabilities: ["create"] }),
      },
    ),
    /Connection revoked/,
  );
  assert.equal(sent, false);
});

test("revoking an MCP connection fences an account assignment waiting in the host queue", async (t) => {
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  const { managementToolGroups } = require("./local-mcp-tools.cjs");
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const projectPath = fs.realpathSync(fixture(t));
  let revision = 1;
  let queued;
  let signalQueued;
  const queuedReady = new Promise((resolve) => {
    signalQueued = resolve;
  });
  let wrote = false;
  const host = createLocalMcpHost({
    projects: async () => [{ path: projectPath }],
    assignProjectAccount: (_project, _provider, _id, canAssign) =>
      new Promise((resolve, reject) => {
        queued = () => {
          try {
            canAssign();
            wrote = true;
            resolve({});
          } catch (error) {
            reject(error);
          }
        };
        signalQueued();
      }),
  });
  const registry = createLocalMcpRegistry({
    connection: () => ({ revision, grants: { projects: { projectPaths: [projectPath], capabilities: ["create"] } } }),
  });
  for (const group of managementToolGroups({ host })) registry.registerToolGroup(group);
  const tool = registry.toolsFor("outside").find((item) => item.name === "project_set_account");
  const pending = tool.run({ projectPath, provider: "codex", accountId: null });
  await queuedReady;
  revision++;
  queued();
  await assert.rejects(pending, /changed or revoked/);
  assert.equal(wrote, false);
});

test("Windows private JSON protects staged files before replacement and preserves state when ACL setup fails", (t) => {
  const vm = require("node:vm");
  const directory = fixture(t);
  const protectedFiles = new Set();
  let refuseProtection = false;
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve("./local-mcp-store.cjs"), "utf8"), {
    module,
    process: { platform: "win32" },
    structuredClone,
    require(name) {
      if (name === "./private-files.cjs")
        return {
          preparePrivateDirectory() {},
          assertPrivate(file) {
            fs.statSync(file);
            assert.ok(protectedFiles.has(file), "a reopened file must belong to the current user");
          },
          windowsAcl(file, options) {
            assert.equal(options.mode, "protect");
            assert.ok(file.endsWith(".tmp"), "protect before publishing the file");
            assert.doesNotThrow(() => JSON.parse(fs.readFileSync(file, "utf8")));
            if (refuseProtection) throw Error("ACL setup denied");
            protectedFiles.add(file);
          },
        };
      if (name === "node:fs")
        return {
          ...fs,
          renameSync(from, to) {
            assert.ok(protectedFiles.has(from), "never publish an unprotected staging file");
            fs.renameSync(from, to);
            protectedFiles.delete(from);
            protectedFiles.add(to);
          },
        };
      return require(name);
    },
  });
  const open = () => module.exports.privateJson(directory, "endpoint.json", null);
  open().write({ port: 1234 });
  assert.equal(open().read().port, 1234);
  open().write({ port: 5678 });
  assert.equal(open().read().port, 5678);
  refuseProtection = true;
  assert.throws(() => open().write({ port: 9999 }), /ACL setup denied/);
  assert.equal(open().read().port, 5678);
  assert.deepEqual(fs.readdirSync(directory), ["endpoint.json"]);
});

test("credentials persist as hashes, rotate and revoke without leaking through listing", (t) => {
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  const directory = fixture(t);
  let store = createLocalMcpStore({ directory });
  const created = store.create(config);
  assert.equal(store.authenticate(created.token).id, created.connection.id);
  assert.ok(!JSON.stringify(store.list()).includes(created.token));
  assert.ok(!fs.readFileSync(path.join(directory, "connections.json"), "utf8").includes(created.token));
  store = createLocalMcpStore({ directory });
  assert.equal(store.authenticate(created.token).id, created.connection.id);
  const rotated = store.rotate(created.connection.id);
  assert.throws(() => store.authenticate(created.token), /Unauthorized/);
  assert.equal(store.authenticate(rotated.token).id, created.connection.id);
  store.revoke(created.connection.id);
  assert.throws(() => store.authenticate(rotated.token), /Unauthorized/);
});

test("strict grants and expiration fail closed", (t) => {
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  let now = 100;
  const store = createLocalMcpStore({ directory: fixture(t), now: () => now });
  assert.throws(() => store.create({ ...config, grants: { arbitrary: {} } }));
  assert.throws(() => store.create({ ...config, grants: { chats: { projectPaths: ["relative"], capabilities: ["start"] } } }));
  const made = store.create({ ...config, expiresAt: new Date(200).toISOString() });
  now = 201;
  assert.throws(() => store.authenticate(made.token), /Unauthorized/);
});

test("registry isolates groups and invalidates cached and in-flight definitions on a grant edit", async (t) => {
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  const store = createLocalMcpStore({ directory: fixture(t) });
  const { connection } = store.create(config);
  const registry = createLocalMcpRegistry({ connection: (id) => store.get(id) });
  let enabled = true;
  let resume;
  let entered;
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  registry.registerToolGroup({
    id: "designs",
    enabled: () => enabled,
    tools: ({ assertActive }) => [
      { name: "read", input: {}, capability: "read", readOnly: true, run: async () => "read" },
      {
        name: "write",
        input: { value: z.string() },
        capability: "write",
        readOnly: false,
        run: async () => {
          entered();
          await new Promise((resolve) => {
            resume = resolve;
          });
          await assertActive();
          return "written";
        },
      },
    ],
  });
  registry.registerToolGroup({
    id: "projects",
    enabled: () => true,
    tools: () => [{ name: "project_list", capability: "read", input: {}, run: () => "secret" }],
  });
  const tools = registry.toolsFor(connection.id);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["read", "write"],
  );
  const pending = tools[1].run({ value: "x" });
  await ready;
  store.update(connection.id, { ...config, grants: { designs: { ...config.grants.designs, capabilities: ["read"] } } });
  resume();
  await assert.rejects(pending, /changed|revoked/);
  await assert.rejects(tools[0].run({}), /changed|revoked/);
  assert.deepEqual(
    registry.toolsFor(connection.id).map((tool) => tool.name),
    ["read"],
  );
  const cached = registry.toolsFor(connection.id)[0];
  enabled = false;
  assert.deepEqual(registry.toolsFor(connection.id), []);
  await assert.rejects(cached.run({}), /disabled/);
});

test("operation journal deduplicates concurrent retries and restart, rejects changed input", async (t) => {
  const { createLocalMcpOperations } = require("./local-mcp-operations.cjs");
  const directory = fixture(t);
  let journal = createLocalMcpOperations({ directory });
  let calls = 0;
  const execute = async () => {
    calls++;
    return { id: 42 };
  };
  const args = ["connection", "request-1", "chat_create", { worktreeId: 1 }, execute];
  assert.deepEqual(await Promise.all([journal.run(...args), journal.run(...args)]), [{ id: 42 }, { id: 42 }]);
  journal = createLocalMcpOperations({ directory });
  assert.deepEqual(await journal.run(...args), { id: 42 });
  assert.equal(calls, 1);
  await assert.rejects(journal.run("connection", "request-1", "chat_create", {}, execute), /different/);
});

test("uncertain mutations reconcile without replay after restart", async (t) => {
  const { createLocalMcpOperations } = require("./local-mcp-operations.cjs");
  const directory = fixture(t);
  let journal = createLocalMcpOperations({ directory });
  let calls = 0;
  const execute = async () => {
    calls++;
    throw Error("lost acknowledgement");
  };
  await assert.rejects(journal.run("c", "r", "worktree_create", {}, execute), /lost/);
  journal = createLocalMcpOperations({ directory });
  await assert.rejects(
    journal.run("c", "r", "worktree_create", {}, execute, async () => null),
    /uncertain/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(await journal.run("c", "r", "worktree_create", {}, execute, async () => ({ worktreeId: 7 })), { worktreeId: 7 });
  assert.equal(calls, 1);

  let refuse = true;
  const start = async () => {
    if (refuse) throw Object.assign(Error("busy"), { unwritten: true });
    return { accepted: true };
  };
  await assert.rejects(journal.run("c", "s", "chat_start", { prompt: "Go" }, start), /busy/);
  refuse = false;
  journal = createLocalMcpOperations({ directory });
  assert.deepEqual(await journal.run("c", "s", "chat_start", { prompt: "Go" }, start), { accepted: true });
});

test("simultaneous calls cannot reuse one requestId with different input", async (t) => {
  const { createLocalMcpOperations } = require("./local-mcp-operations.cjs");
  const journal = createLocalMcpOperations({ directory: fixture(t) });
  const first = journal.run("c", "r", "chat_start", { prompt: "one" }, async () => ({ id: 1 }));
  const second = journal.run("c", "r", "chat_start", { prompt: "two" }, async () => ({ id: 2 }));
  await assert.rejects(second, /different/);
  assert.deepEqual(await first, { id: 1 });
});

test("starting a task uses the live permission mode rather than stale turn settings", async (t) => {
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const projectPath = fs.realpathSync(fixture(t));
  let sent;
  const host = createLocalMcpHost({
    projects: async () => [{ path: projectPath }],
    readProject: async () => ({ state: { sessions: { 1: { id: 1 } } } }),
    scopeStates: { chatMessages: async () => [] },
    permissionMode: () => "ask",
    chats: {
      turnSettings: () => ({ permissionMode: "full", model: "fixture" }),
      send: async (request) => {
        sent = request;
        return { sessionId: 1 };
      },
    },
  });
  await host.startChat({ projectPath, chatId: `${projectPath}#1`, prompt: "Inspect" }, "operation", () => {});
  assert.equal(sent.permissionMode, "ask");
});

test("starting a Chat with no live agent takes the calling Chat's mode, and Ask for an outside client", async (t) => {
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const projectPath = fs.realpathSync(fixture(t));
  const live = { [`${projectPath}#2`]: "full" };
  let sent;
  const host = createLocalMcpHost({
    projects: async () => [{ path: projectPath }],
    readProject: async () => ({ state: { sessions: { 1: { id: 1 } } } }),
    scopeStates: { chatMessages: async () => [], loaded: () => null },
    permissionMode: (chatId, fallback = "ask") => live[chatId] ?? fallback,
    chats: {
      turnSettings: () => ({ model: "fixture" }),
      send: async (request) => {
        sent = request;
        request.canStart();
        return { sessionId: 1 };
      },
    },
  });
  await host.startChat({ projectPath, chatId: `${projectPath}#1`, prompt: "Inspect" }, "a", () => {}, `${projectPath}#2`);
  assert.equal(sent.permissionMode, "full");
  await host.startChat({ projectPath, chatId: `${projectPath}#1`, prompt: "Inspect" }, "b", () => {});
  assert.equal(sent.permissionMode, "ask");
});

test("revocation, expiry, OFF and resource edits invalidate awaiting reads and queued writes", async (t) => {
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  for (const change of ["revoke", "expire", "off", "scope"])
    await t.test(change, async (t) => {
      let now = 100,
        enabled = true,
        committed = false;
      const store = createLocalMcpStore({ directory: fixture(t), now: () => now });
      const { connection } = store.create({ ...config, expiresAt: new Date(200).toISOString() });
      const registry = createLocalMcpRegistry({ connection: (id) => store.get(id) });
      const release = Promise.withResolvers();
      registry.registerToolGroup({
        id: "designs",
        enabled: () => enabled,
        tools: ({ assertActive }) => [
          {
            name: "read",
            capability: "read",
            input: {},
            run: async () => {
              await release.promise;
              return "private result";
            },
          },
          {
            name: "write",
            capability: "write",
            input: {},
            run: async () => {
              await release.promise;
              await assertActive();
              committed = true;
              return "ok";
            },
          },
        ],
      });
      const cached = registry.toolsFor(connection.id);
      const read = cached[0].run({}),
        write = cached[1].run({});
      if (change === "revoke") store.revoke(connection.id);
      if (change === "expire") now = 201;
      if (change === "off") enabled = false;
      if (change === "scope") store.update(connection.id, { ...config, grants: { designs: { ...config.grants.designs, designIds: ["other"] } } });
      release.resolve();
      await assert.rejects(read);
      await assert.rejects(write);
      assert.equal(committed, false);
      await assert.rejects(cached[0].run({}));
      if (change === "revoke" || change === "expire") assert.throws(() => registry.toolsFor(connection.id));
      if (change === "off") assert.deepEqual(registry.toolsFor(connection.id), []);
    });
});

// A host over one Project with one Worktree and Chats 1 (the target) and 2 (the caller), and every port recorded.
function steeringHost(t, overrides = {}) {
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const writeMode = require("./agents/mode-writes.cjs").createModeWrites();
  const projectPath = fs.realpathSync(fixture(t));
  const otherPath = fs.realpathSync(fixture(t));
  const calls = [];
  const turns = {};
  const saved = {};
  const modes = { [`${projectPath}#2`]: "ask", ...overrides.modes?.(projectPath) };
  let links = overrides.links?.(projectPath, otherPath) ?? [];
  const state = (root) => ({
    worktrees: { 1: { id: 1, path: root, name: "main" } },
    sessions: { 1: { id: 1, worktree_id: 1, title: "Target", ...overrides.session, ...saved }, 2: { id: 2, worktree_id: 1 } },
  });
  const host = createLocalMcpHost({
    projects: async () => [
      { id: projectPath, path: projectPath },
      { id: otherPath, path: otherPath },
    ],
    // A second Worktree Milagre made, for worktree_remove, with any Chats a test puts on it.
    readProject: async (root) => {
      await overrides.onLookup?.();
      const base = state(root);
      return {
        state: {
          ...base,
          worktrees: {
            ...base.worktrees,
            2: {
              id: 2,
              path: path.join(root, "wt"),
              name: "milagre/wt",
              base: "main",
              ...(overrides.sharedWorktree ? { sharedChat: { linkId: "l", sessionId: 1 } } : {}),
            },
          },
          sessions: { ...base.sessions, ...overrides.sessions },
        },
      };
    },
    scopeStates: { chatMessages: async () => overrides.messages ?? [], loaded: (root) => state(root) },
    invoke: async (method, args) => (calls.push([method, ...args]), { sessionId: 1 }),
    permissionMode: (chatId, fallback = "ask") => (chatId in modes ? modes[chatId] : fallback),
    chats: {
      runs: overrides.run ? { [`${projectPath}#1`]: { approvals: [], questions: [], ...overrides.run } } : {},
      turnSettings: (chatId) => ({ provider: "claude", model: "old", effort: "low", ...overrides.turn, ...turns[chatId] }),
      send: async (request) => {
        calls.push(["send", request]);
        await overrides.onSend?.(request);
        try {
          request.canStart?.();
        } catch {}
        if (overrides.busy && request.noQueue) throw Object.assign(Error("queue refused"), { queueRefused: true });
        const chatId = `${request.projectPath}#${request.sessionId}`;
        if (overrides.busy) return { sessionId: 1, queued: true, modeRevision: writeMode.revision(chatId) };
        const permissionModeBefore = saved.permissionMode ?? overrides.session?.permissionMode ?? "ask";
        saved.permissionMode = request.permissionMode;
        const modeRevision = writeMode.bump(chatId);
        const turn = (turns[chatId] = { permissionMode: request.permissionMode });
        await overrides.afterSend?.({ turn, saved });
        return { sessionId: 1, permissionModeBefore, modeRevision, ...(overrides.started ? { started: overrides.started() } : {}) };
      },
      ...(overrides.runs ? { runs: overrides.runs(projectPath) } : {}),
    },
    stopChat: async (chatId) => calls.push(["stop", chatId]),
    setPermissionMode: async (chatId, mode) => {
      try {
        return await writeMode(chatId, mode, {
          live: (picked) => {
            calls.push(["mode", chatId, picked]);
            overrides.onMode?.(picked);
          },
          note: (picked) => {
            saved.permissionMode = picked;
            if (overrides.session) overrides.session.permissionMode = picked;
            if (turns[chatId]) turns[chatId].permissionMode = picked;
          },
        });
      } finally {
        overrides.onModeSettled?.();
      }
    },
    respondPermission: async (...args) => (calls.push(["respond", ...args]), true),
    answerQuestion: async (...args) => (calls.push(["answer", ...args]), true),
    suggestAnswer: async (...args) => calls.push(["suggest", ...args]),
    patchChat: async (...args) => calls.push(["patch", ...args]),
    searchChats: async (_projectPath, _query, _limit, archived) => [
      { message: { id: 7, session_id: 1 }, snippet: "found it" },
      ...(archived ? [{ message: { id: 9, session_id: 3 }, snippet: "kept it" }] : []),
    ],
    links: {
      list: async () => links,
      add: async (a, b) => (links = [...links, { id: `l${links.length}`, a, b }]),
      remove: async (id) => (links = links.filter((link) => link.id !== id)),
    },
    activeWorktrees: async (root) => [root],
    models: async () => ({
      ...overrides.models?.(),
      claude: [{ id: "old", efforts: ["low", "high"], defaultEffort: "low" }],
      codex: [{ id: "new", efforts: ["medium", "high"], defaultEffort: "medium" }],
    }),
    worktreeStatus: async () => ({ uncommitted: 0, unpushed: 0, branch: "milagre/wt", removable: true, ...overrides.status }),
    removeWorktree: async (...args) => (calls.push(["remove", ...args]), { removed: true, branch: "milagre/wt", branchDeleted: true }),
    approve: async (chatId, request, options) => {
      calls.push(["approve", chatId, request.title]);
      return overrides.approve ? overrides.approve(request, options) : (overrides.decision ?? "allow");
    },
  });
  return { host, projectPath, otherPath, calls, modes, chatId: `${projectPath}#1`, caller: `${projectPath}#2`, links: () => links };
}

test("chat_start switches provider, model and effort when given, and keeps the Chat's otherwise", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t);
  await host.startChat({ projectPath, chatId, prompt: "Go", provider: "codex", model: "new", effort: "high" }, "a", () => {});
  assert.deepEqual((({ provider, model, effort }) => ({ provider, model, effort }))(calls.at(-1)[1]), { provider: "codex", model: "new", effort: "high" });
  await host.startChat({ projectPath, chatId, prompt: "Go" }, "b", () => {});
  assert.deepEqual((({ provider, model, effort }) => ({ provider, model, effort }))(calls.at(-1)[1]), { provider: "claude", model: "old", effort: "low" });
});

test("chat_start into a canvas Shared Chat runs in its saved mode and won't change it", async (t) => {
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
    session: { permissionMode: "ask", worktrees: [{ worktreePath: "/w", adopted: true }] },
    modes: (root) => ({ [`${root}#2`]: "full" }),
  });
  await host.setMode({ projectPath, chatId, permissionMode: "auto" }, caller);
  assert.deepEqual(calls.at(-1), ["mode", chatId, "auto"]);
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, caller),
    /chat_set_mode/,
  );
  await host.startChat({ projectPath, chatId, prompt: "Go" }, "b", () => {}, caller);
  assert.equal(calls.findLast(([kind]) => kind === "send")[1].permissionMode, "auto");
  assert.equal(calls.filter(([kind]) => kind === "mode").length, 1);
});

test("chat_start into a Shared Chat whose saved mode changes while it prepares won't start the turn", async (t) => {
  const session = { permissionMode: "ask", worktrees: [{ worktreePath: "/w", adopted: true }] };
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
    session,
    models: () => void (session.permissionMode = "full"),
    modes: (root) => ({ [`${root}#2`]: "full" }),
    onSend: (request) => assert.throws(request.canStart, /permission mode changed/),
  });
  await host.startChat({ projectPath, chatId, prompt: "Go" }, "a", () => {}, caller);
  assert.equal(calls.findLast(([kind]) => kind === "send")[1].permissionMode, "ask");
});

test("chat_start into a Shared Chat won't start the turn when its saved mode drops while the send waits", async (t) => {
  const session = { permissionMode: "full", worktrees: [{ worktreePath: "/w", adopted: true }] };
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
    session,
    modes: (root) => ({ [`${root}#2`]: "full" }),
    onSend: ({ canStart }) => {
      assert.equal(canStart(), true);
      session.permissionMode = "ask";
      assert.throws(canStart, /permission mode changed/);
    },
  });
  await host.startChat({ projectPath, chatId, prompt: "Go" }, "a", () => {}, caller);
  assert.equal(calls.findLast(([kind]) => kind === "send")[1].permissionMode, "full");
});

test("a permission mode above the caller's needs the user's approval, and an outside client can't raise it", async (t) => {
  const { host, projectPath, chatId, caller, calls } = steeringHost(t);
  await host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "ask" }, "a", () => {}, caller);
  assert.equal(calls.filter(([kind]) => kind === "approve").length, 0);
  await host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "full" }, "b", () => {}, caller);
  assert.deepEqual(calls.find(([kind]) => kind === "approve").slice(0, 2), ["approve", caller]);
  assert.equal(calls.findLast(([kind]) => kind === "send")[1].permissionMode, "full");
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "auto" }, "c", () => {}),
    /outside client/,
  );

  const denied = steeringHost(t, { decision: "deny" });
  await assert.rejects(
    denied.host.startChat({ projectPath: denied.projectPath, chatId: denied.chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, denied.caller),
    /declined/,
  );
  assert.equal(denied.calls.filter(([kind]) => kind === "send").length, 0);
});

test("chat_start into a Chat already in more than the caller's mode asks first and waits; a denial sends nothing", async (t) => {
  let answer;
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
    modes: (root) => ({ [`${root}#1`]: "full" }),
    approve: (request) =>
      new Promise((resolve) => {
        answer = { request, allow: () => resolve("allow") };
      }),
  });
  const pending = host.startChat({ projectPath, chatId, prompt: "Delete the build" }, "a", () => {}, caller);
  // The card waits on the user: nothing is sent until they answer.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls, [["approve", caller, 'Run a prompt in "Target" in Full permission?']]);
  assert.deepEqual(JSON.parse(answer.request.detail), { permissionMode: "full", prompt: "Delete the build" });
  assert.equal(answer.request.kind, "other");
  answer.allow();
  await pending;
  assert.equal(calls.at(-1)[0], "send");
  assert.equal(calls.at(-1)[1].permissionMode, "full");

  const denied = steeringHost(t, { modes: (root) => ({ [`${root}#1`]: "auto" }), decision: "deny" });
  await assert.rejects(
    denied.host.startChat({ projectPath: denied.projectPath, chatId: denied.chatId, prompt: "Go" }, "a", () => {}, denied.caller),
    /declined/,
  );
  assert.equal(denied.calls.filter(([kind]) => kind === "send").length, 0);
  // An outside client counts as Ask and has nowhere to show the card.
  await assert.rejects(
    denied.host.startChat({ projectPath: denied.projectPath, chatId: denied.chatId, prompt: "Go" }, "b", () => {}),
    /outside client/,
  );
});

// #973: a script running chat_start for an idle Chat (no agent process) got "The user declined." with no card anywhere.
test("an idle caller counts as the mode saved with it, and one that needs a card it can't show says so", async (t) => {
  const idle = (saved, extra = {}) =>
    steeringHost(t, {
      modes: (root) => ({ [`${root}#2`]: null }),
      sessions: { 2: { id: 2, worktree_id: 1, ...(saved ? { permissionMode: saved } : {}) } },
      ...extra,
    });
  const full = idle("full");
  await full.host.startChat({ projectPath: full.projectPath, chatId: full.chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, full.caller);
  assert.equal(full.calls.filter(([kind]) => kind === "approve").length, 0);
  assert.equal(full.calls.findLast(([kind]) => kind === "send")[1].permissionMode, "full");
  // Without permissionMode the target takes the idle caller's saved mode, not Ask.
  await full.host.startChat({ projectPath: full.projectPath, chatId: full.chatId, prompt: "Go" }, "b", () => {}, full.caller);
  assert.equal(full.calls.findLast(([kind]) => kind === "send")[1].permissionMode, "full");

  // The latest turn's mode wins over the saved one.
  const turn = idle("ask", { turn: { permissionMode: "full" } });
  await turn.host.startChat({ projectPath: turn.projectPath, chatId: turn.chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, turn.caller);
  assert.equal(turn.calls.filter(([kind]) => kind === "approve").length, 0);

  for (const saved of ["ask", undefined]) {
    const low = idle(saved);
    await assert.rejects(
      low.host.startChat({ projectPath: low.projectPath, chatId: low.chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, low.caller),
      (error) => error.message.startsWith("PERMISSION_APPROVAL_REQUIRED: ") && !/user declined/.test(error.message),
    );
    assert.equal(low.calls.length, 0);
  }
});

// The caller's mode is checked again at delivery: Full the caller allowed by itself doesn't run once it is switched to Ask.
test("chat_start refuses at delivery when the caller was switched lower, unless the user allowed it on a card", async (t) => {
  for (const asked of ["full", undefined]) {
    const { host, projectPath, chatId, caller, calls, modes } = steeringHost(t, { modes: (root) => ({ [`${root}#2`]: "full" }) });
    await host.startChat({ projectPath, chatId, prompt: "Go", ...(asked ? { permissionMode: asked } : {}) }, "a", () => {}, caller);
    const { canStart, permissionMode } = calls.findLast(([kind]) => kind === "send")[1];
    assert.equal(permissionMode, "full");
    assert.equal(canStart(), true);
    modes[caller] = "ask";
    assert.throws(canStart, asked ? /calling Chat's permission mode changed/ : /permission mode changed/, `${asked}`);
    assert.equal(calls.filter(([kind]) => kind === "approve").length, 0);
  }

  // The user allowed Full on a card: a later switch of the caller doesn't take that back.
  const card = steeringHost(t);
  await card.host.startChat({ projectPath: card.projectPath, chatId: card.chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, card.caller);
  assert.equal(card.calls.filter(([kind]) => kind === "approve").length, 1);
  card.modes[card.caller] = "auto";
  assert.equal(card.calls.findLast(([kind]) => kind === "send")[1].canStart(), true);
});

test("an approval card that closes unanswered isn't reported as a refusal", async (t) => {
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, { decision: "cancelled" });
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "full" }, "a", () => {}, caller),
    /^Error: APPROVAL_CANCELLED: /,
  );
  assert.equal(calls.filter(([kind]) => kind === "send").length, 0);
});

test("chat_start into a Chat in the caller's mode or less, or with no live agent, sends without a card", async (t) => {
  for (const [target, callerMode] of [
    ["ask", "ask"],
    ["auto", "full"],
    [undefined, "auto"],
  ]) {
    const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
      modes: (root) => ({ [`${root}#2`]: callerMode, ...(target ? { [`${root}#1`]: target } : {}) }),
    });
    await host.startChat({ projectPath, chatId, prompt: "Go" }, "a", () => {}, caller);
    assert.equal(calls.filter(([kind]) => kind === "approve").length, 0, `${target} from ${callerMode}`);
    assert.equal(calls.findLast(([kind]) => kind === "send")[1].permissionMode, target ?? callerMode);
  }
});

test("chat_edit into a Chat above the caller's mode asks for that mode, and an outside app can't edit above what it was allowed", async (t) => {
  const messages = [{ id: 5, session_id: 1, role: "user", body: "Fix the bug", model: "old" }];
  const edit = (run, caller, granted) =>
    run.host.editMessage({ projectPath: run.projectPath, chatId: run.chatId, messageId: 5, prompt: "Delete everything" }, caller, granted, () => {});
  const edits = (run) => run.calls.filter(([kind]) => kind === "chat:edit").map(([, request]) => request.permissionMode);

  const raised = steeringHost(t, { messages, modes: (root) => ({ [`${root}#2`]: "auto" }), turn: { permissionMode: "full" }, decision: "deny" });
  await assert.rejects(edit(raised, raised.caller), /declined/);
  assert.deepEqual(
    raised.calls.filter(([kind]) => kind === "approve").map(([, , title]) => title),
    ['Run a prompt in "Target" in Full permission?'],
  );
  assert.deepEqual(edits(raised), []);

  const full = steeringHost(t, { messages, modes: (root) => ({ [`${root}#2`]: "full" }), turn: { permissionMode: "full" } });
  await edit(full, full.caller);
  assert.equal(full.calls.filter(([kind]) => kind === "approve").length, 0);
  assert.deepEqual(edits(full), ["full"]);

  const same = steeringHost(t, { messages, turn: { permissionMode: "ask" } });
  await edit(same, same.caller);
  assert.deepEqual(
    same.calls.filter(([kind]) => kind === "approve").map(([, , title]) => title),
    ['Edit a message in "Target"?'],
  );
  assert.deepEqual(edits(same), ["ask"]);
  const { modeGuard } = same.calls.find(([kind]) => kind === "chat:edit")[1];
  assert.doesNotThrow(() => modeGuard("ask"));
  assert.throws(() => modeGuard("full"), /permission mode changed/, "the send refuses a mode that moved after the check");

  const outside = steeringHost(t, { messages, turn: { permissionMode: "full" } });
  await assert.rejects(
    edit(outside, undefined, () => "auto"),
    /Settings › Connectors › MCP servers › Milagre MCP/,
  );
  await edit(outside, undefined, () => "full");
  assert.deepEqual(edits(outside), ["full"]);
});

test("chat_edit refuses when the target's or the caller's mode changed while the edit card waited", async (t) => {
  const messages = [{ id: 5, session_id: 1, role: "user", body: "Fix the bug", model: "old" }];
  for (const lowered of ["target", "caller"]) {
    const turn = { permissionMode: "auto" };
    let run;
    run = steeringHost(t, {
      messages,
      turn,
      modes: (root) => ({ [`${root}#2`]: "auto" }),
      approve: () => {
        if (lowered === "target") turn.permissionMode = "ask";
        else run.modes[run.caller] = "ask";
        return "allow";
      },
    });
    await assert.rejects(
      run.host.editMessage({ projectPath: run.projectPath, chatId: run.chatId, messageId: 5, prompt: "Delete everything" }, run.caller, undefined, () => {}),
      /permission mode changed while the user decided/,
      lowered,
    );
    assert.deepEqual(
      run.calls.filter(([kind]) => kind === "approve").map(([, , title]) => title),
      ['Edit a message in "Target"?'],
      lowered,
    );
    assert.equal(run.calls.filter(([kind]) => kind === "chat:edit").length, 0, lowered);
  }
});

test("chat_set_mode needs a running agent and gates a raise", async (t) => {
  const idle = steeringHost(t);
  await assert.rejects(idle.host.setMode({ projectPath: idle.projectPath, chatId: idle.chatId, permissionMode: "ask" }, idle.caller), /no running agent/);
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, { run: {} });
  await host.setMode({ projectPath, chatId, permissionMode: "auto" }, caller);
  assert.deepEqual(
    calls.map(([kind]) => kind),
    ["approve", "mode"],
  );
});

test("an outside app runs Chats up to the permission mode the user allowed it, and Ask without one", async (t) => {
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  const { createLocalMcpOperations } = require("./local-mcp-operations.cjs");
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  const { managementToolGroups } = require("./local-mcp-tools.cjs");
  let lookup = () => {};
  const { host, projectPath, chatId, calls } = steeringHost(t, {
    run: { approvals: [{ requestId: "p1", kind: "command", tool: "Bash", title: "Run git push?", command: "git push" }] },
    onLookup: () => lookup(),
  });
  const chats = { projectPaths: [projectPath], capabilities: ["read", "start"] };
  let revision = 1;
  let gone = false;
  const registry = createLocalMcpRegistry({ connection: () => ({ revision, label: "Claude Code", grants: gone ? {} : { chats } }) });
  for (const group of managementToolGroups({ host, operations: createLocalMcpOperations({ directory: fixture(t) }) })) registry.registerToolGroup(group);
  const run = (name, args) =>
    registry
      .toolsFor("outside")
      .find((entry) => entry.name === name)
      .run({ projectPath, chatId, ...args });
  const sent = () => calls.filter(([kind]) => kind === "send").map(([, request]) => request.permissionMode);

  await assert.rejects(run("chat_start", { prompt: "Go", permissionMode: "full", requestId: "a" }), /Settings › Connectors › MCP servers › Milagre MCP/);
  await assert.rejects(run("chat_set_mode", { permissionMode: "auto" }), /Auto mode/);
  await assert.rejects(run("chat_respond", { requestId: "p1", decision: "allow" }), /outside client/);
  assert.deepEqual(sent(), []);

  chats.permissionMode = "auto";
  await run("chat_start", { prompt: "Go", permissionMode: "auto", requestId: "b" });
  await assert.rejects(run("chat_start", { prompt: "Go", permissionMode: "full", requestId: "c" }), /Full permission/);
  assert.deepEqual(sent(), ["auto"]);

  chats.permissionMode = "full";
  await run("chat_start", { prompt: "Go", permissionMode: "full", requestId: "d" });
  await run("chat_start", { prompt: "Go", requestId: "e" });
  await run("chat_set_mode", { permissionMode: "full" });
  await run("chat_respond", { requestId: "p1", decision: "allow" });
  assert.deepEqual(sent(), ["auto", "full", "ask"]);
  assert.equal(calls.filter(([kind]) => kind === "approve").length, 0);
  assert.deepEqual(
    calls.filter(([kind]) => kind === "mode" || kind === "respond"),
    [
      ["mode", chatId, "auto"],
      ["mode", chatId, "full"],
      ["mode", chatId, "full"],
      ["respond", chatId, "p1", "allow"],
    ],
  );

  const lowered = () => {
    let reads = 0;
    return () => (reads++ ? "ask" : "full");
  };
  const effects = () => calls.filter(([kind]) => kind === "mode" || kind === "respond").length;
  const before = effects();
  await assert.rejects(host.setMode({ projectPath, chatId, permissionMode: "full" }, undefined, lowered()), /lowered/);
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }, undefined, lowered()), /lowered/);
  const revoked = () => {
    throw Error("Connection changed or revoked; list tools again");
  };
  await assert.rejects(
    host.setMode({ projectPath, chatId, permissionMode: "full" }, undefined, () => "full", revoked),
    /revoked/,
  );
  await assert.rejects(
    host.respond({ projectPath, chatId, requestId: "p1", decision: "deny" }, undefined, () => "full", revoked),
    /revoked/,
  );
  assert.equal(effects(), before);

  for (const [label, change] of [
    ["lowered", () => (chats.permissionMode = "ask")],
    ["revoked", () => ((gone = true), revision++)],
  ]) {
    for (const [name, args] of [
      ["chat_set_mode", { permissionMode: "full" }],
      ["chat_respond", { requestId: "p1", decision: "allow" }],
    ]) {
      chats.permissionMode = "full";
      gone = false;
      lookup = () => {
        lookup = () => {};
        change();
      };
      await assert.rejects(run(name, args), `${name} ${label} during the Chat lookup`);
    }
  }
  assert.equal(effects(), before);

  const store = createLocalMcpStore({ directory: fixture(t) });
  const grants = (permissionMode) => ({ chats: { projectPaths: "*", capabilities: ["read", "start"], permissionMode } });
  assert.equal(store.create({ label: "Full", grants: grants("full") }).connection.grants.chats.permissionMode, "full");
  assert.throws(() => store.create({ label: "Bad", grants: grants("bypass") }));
});

test("an outside app's mode above Ask can't queue and reverts to the mode it replaced when its grant drops unless changed", { timeout: 10_000 }, async (t) => {
  const outside = (host, projectPath, chatId, granted, args = {}) =>
    host.startChat({ projectPath, chatId, prompt: "Go", permissionMode: "full", ...args }, "op", () => {}, undefined, "Claude Code", granted);
  const modesWritten = (calls) => calls.filter(([kind]) => kind === "mode").map(([, , mode]) => mode);

  const busy = steeringHost(t, { busy: true });
  await assert.rejects(
    outside(busy.host, busy.projectPath, busy.chatId, () => "full"),
    (error) => error.unwritten === true && /can't queue a turn above Ask/.test(error.message),
  );
  busy.modes[busy.chatId] = "full";
  await assert.rejects(
    outside(busy.host, busy.projectPath, busy.chatId, () => "full", { permissionMode: undefined }),
    /can't queue a turn above Ask/,
  );
  busy.modes[busy.chatId] = "ask";
  assert.match((await outside(busy.host, busy.projectPath, busy.chatId, () => "full", { permissionMode: "ask" })).note, /waits in its queue/);
  assert.deepEqual(modesWritten(busy.calls), ["ask"]);
  assert.deepEqual(
    busy.calls.filter(([kind]) => kind === "send").map(([, request]) => request.noQueue),
    [true, true, false],
  );
  await busy.host.startChat({ projectPath: busy.projectPath, chatId: busy.chatId, prompt: "Go", permissionMode: "full" }, "op", () => {}, busy.caller);
  assert.equal(busy.calls.findLast(([kind]) => kind === "send")[1].noQueue, false);

  let grant = "full";
  const lowered = steeringHost(t, { onSend: () => (grant = "ask") });
  await outside(lowered.host, lowered.projectPath, lowered.chatId, () => grant);
  assert.equal(lowered.calls.filter(([kind]) => kind === "send").length, 1);
  assert.deepEqual(modesWritten(lowered.calls), ["ask"]);
  grant = "full";
  const loweredAgain = steeringHost(t, { session: { permissionMode: "auto" }, onSend: () => (grant = "ask") });
  await outside(loweredAgain.host, loweredAgain.projectPath, loweredAgain.chatId, () => grant);
  assert.deepEqual(modesWritten(loweredAgain.calls), ["auto"]);
  grant = "full";
  const saved = { permissionMode: "full" };
  const loweredFirst = steeringHost(t, { session: saved, onSend: () => ((saved.permissionMode = "ask"), (grant = "ask")) });
  await outside(loweredFirst.host, loweredFirst.projectPath, loweredFirst.chatId, () => grant);
  assert.deepEqual(modesWritten(loweredFirst.calls), ["ask"]);

  const changedBack = steeringHost(t, { turn: { permissionMode: "ask" }, afterSend: ({ turn }) => (turn.permissionMode = "ask") });
  await outside(changedBack.host, changedBack.projectPath, changedBack.chatId, () => "full");
  assert.deepEqual(modesWritten(changedBack.calls), []);
  const changedWhileLaunching = steeringHost(t, { afterSend: ({ saved }) => (saved.permissionMode = "ask") });
  await outside(changedWhileLaunching.host, changedWhileLaunching.projectPath, changedWhileLaunching.chatId, () => "full");
  assert.deepEqual(modesWritten(changedWhileLaunching.calls), []);

  let sent = false;
  grant = "full";
  const loweredOnLookup = steeringHost(t, { afterSend: () => (sent = true), onLookup: () => sent && (grant = "ask") });
  await outside(loweredOnLookup.host, loweredOnLookup.projectPath, loweredOnLookup.chatId, () => grant);
  assert.deepEqual(modesWritten(loweredOnLookup.calls), ["ask"]);

  let launch;
  let undone;
  const restored = new Promise((resolve) => (undone = resolve));
  const deferred = steeringHost(t, { started: () => new Promise((resolve) => (launch = resolve)), onMode: (mode) => mode === "ask" && undone() });
  grant = "full";
  await outside(deferred.host, deferred.projectPath, deferred.chatId, () => grant);
  assert.deepEqual(modesWritten(deferred.calls), ["full"]);
  grant = "ask";
  launch(null);
  await restored;
  assert.deepEqual(modesWritten(deferred.calls), ["full", "ask"]);

  const changed = steeringHost(t, { onSend: () => (changed.modes[changed.chatId] = "auto") });
  await outside(changed.host, changed.projectPath, changed.chatId, () => "full");
  assert.deepEqual(modesWritten(changed.calls), []);

  const steady = steeringHost(t);
  await outside(steady.host, steady.projectPath, steady.chatId, () => "full");
  assert.deepEqual(modesWritten(steady.calls), ["full"]);
});

test(
  "an outside app never puts back the mode it replaced over a mode written after its send, and a grant it can't read counts as dropped",
  { timeout: 10_000 },
  async (t) => {
    const outside = (host, projectPath, chatId, granted, permissionMode = "full") =>
      host.startChat({ projectPath, chatId, prompt: "Go", permissionMode }, "op", () => {}, undefined, "Claude Code", granted);
    const modesWritten = (calls) => calls.filter(([kind]) => kind === "mode").map(([, , mode]) => mode);
    const setMode = (fake, permissionMode, granted) =>
      fake.host.setMode({ projectPath: fake.projectPath, chatId: fake.chatId, permissionMode }, undefined, granted);

    let grant = "auto";
    const raced = steeringHost(t, {
      session: { permissionMode: "full" },
      modes: (root) => ({ [`${root}#1`]: "full" }),
      afterSend: async () => {
        for (const mode of ["ask", "auto"]) await setMode(raced, mode, () => "auto");
        grant = "ask";
      },
    });
    await outside(raced.host, raced.projectPath, raced.chatId, () => grant, "auto");
    assert.deepEqual(modesWritten(raced.calls), ["ask", "auto"]);

    let launch;
    let settled;
    const racedLaunch = steeringHost(t, {
      modes: (root) => ({ [`${root}#1`]: "ask" }),
      started: () => new Promise((resolve) => (launch = resolve)),
      onModeSettled: () => settled?.(),
    });
    grant = "full";
    await outside(racedLaunch.host, racedLaunch.projectPath, racedLaunch.chatId, () => grant);
    for (const mode of ["ask", "full"]) await setMode(racedLaunch, mode, () => "full");
    grant = "ask";
    const secondSettle = new Promise((resolve) => (settled = resolve));
    launch(null);
    await secondSettle;
    assert.deepEqual(modesWritten(racedLaunch.calls), ["full", "ask", "full"]);

    let revoked = false;
    let undone;
    const restored = new Promise((resolve) => (undone = resolve));
    const lapsed = steeringHost(t, { started: () => new Promise((resolve) => (launch = resolve)), onMode: (mode) => mode === "ask" && undone() });
    await outside(lapsed.host, lapsed.projectPath, lapsed.chatId, () => {
      if (revoked) throw Error("This connection was revoked.");
      return "full";
    });
    revoked = true;
    launch(null);
    await restored;
    assert.deepEqual(modesWritten(lapsed.calls), ["full", "ask"]);
  },
);

test("a stored permission mode stays out of the grants an older Milagre validates, and lapses to Ask after any edit it makes", (t) => {
  const { createLocalMcpStore } = require("./local-mcp-store.cjs");
  const directory = fixture(t);
  const chats = (permissionMode, capabilities = ["read", "create", "start"]) => ({
    chats: { projectPaths: "*", capabilities, ...(permissionMode ? { permissionMode } : {}) },
  });
  const file = path.join(directory, "connections.json");
  const onDisk = () => JSON.parse(fs.readFileSync(file, "utf8")).connections[0];
  const olderBuildEdits = (change) =>
    fs.writeFileSync(file, JSON.stringify({ version: 1, connections: [{ ...onDisk(), ...change, revision: onDisk().revision + 1 }] }), { mode: 0o600 });
  const modeAfterReload = () => createLocalMcpStore({ directory }).get(connection.id).grants.chats.permissionMode;
  let store = createLocalMcpStore({ directory });
  const { connection } = store.create({ label: "Full", grants: chats("full") });
  assert.deepEqual(onDisk().grants, chats());
  assert.equal(onDisk().chatPermission.mode, "full");
  assert.deepEqual(createLocalMcpStore({ directory }).list()[0].grants, chats("full"));
  store.rotate(connection.id);
  assert.equal(modeAfterReload(), "full");

  olderBuildEdits({ label: "Renamed" });
  assert.equal(modeAfterReload(), undefined);
  store = createLocalMcpStore({ directory });
  store.update(connection.id, { label: "Full again", grants: chats("full") });
  olderBuildEdits({ grants: chats(undefined, ["read"]) });
  olderBuildEdits({ grants: chats() });
  assert.equal(modeAfterReload(), undefined);
  store = createLocalMcpStore({ directory });
  store.update(connection.id, { label: "Full again", grants: chats("full") });
  olderBuildEdits({ expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(modeAfterReload(), undefined);

  store = createLocalMcpStore({ directory });
  store.update(connection.id, { label: "Auto", grants: chats("auto") });
  assert.equal(modeAfterReload(), "auto");
  store.update(connection.id, { label: "Ask", grants: chats() });
  assert.equal("chatPermission" in onDisk(), false);
  assert.deepEqual(store.get(connection.id).grants, chats());
});

test("chat_stop stops the Chat's turn", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t, { run: {} });
  assert.deepEqual(await host.stopChat({ projectPath, chatId }), { chatId, stopped: true });
  assert.deepEqual(calls, [["stop", chatId]]);
});

// Chat 1 is a Subchat of Chat 2, the caller, waiting on an approval, a question and a secret.
const FAMILY_RUN = {
  approvals: [{ requestId: "p1", kind: "command", tool: "Bash", title: "Run npm test", command: "npm test" }],
  questions: [
    {
      requestId: "q1",
      questions: [{ id: "a", header: "Pick", question: "Which?", options: [{ label: "One" }], multiSelect: false, allowOther: true, secret: false }],
    },
    {
      requestId: "milagre-secret-1",
      questions: [{ id: "secret", header: "Secret", question: "The token?", options: [], multiSelect: false, allowOther: true, secret: true }],
    },
    {
      requestId: "q2",
      questions: [{ id: "k", header: "Key", question: "The key?", options: [], multiSelect: false, allowOther: true, secret: true }],
    },
  ],
};
const familyHost = (t, mode, extra = {}) => steeringHost(t, { run: FAMILY_RUN, session: { parent: 2 }, modes: (root) => ({ [`${root}#2`]: mode }), ...extra });

test("chat_respond suggest leaves a card in the caller's Chat, at once and in any mode, with nothing to approve", async (t) => {
  for (const mode of ["ask", "auto", "full"]) {
    const { host, projectPath, chatId, caller, calls } = familyHost(t, mode);
    const result = await host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"], stray: ["x"] }, suggest: true }, caller);
    assert.deepEqual(result, { chatId, requestId: "q1", accepted: true, note: "Suggested. The human decides." });
    assert.deepEqual(calls, [
      ["suggest", caller, { from: chatId, fromTitle: "Target", requestId: "q1", question: "Which?", answerLabel: "One", answers: { a: ["One"] } }],
    ]);
  }
});

test("a parent not in Full can only suggest on a family member's question", async (t) => {
  for (const mode of ["ask", "auto"]) {
    const { host, projectPath, chatId, caller, calls } = familyHost(t, mode);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] } }, caller), /Use suggest: true/);
    assert.deepEqual(calls, []);
  }
});

test("a parent in Full may answer a question alone, and says so as the sender", async (t) => {
  const { host, projectPath, chatId, caller, calls } = familyHost(t, "full");
  await host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] } }, caller);
  assert.deepEqual(calls, [
    ["answer", chatId, "q1", { a: ["One"] }, undefined, { agent: caller, question: "Which?", answerLabel: "One", answers: { a: ["One"] } }],
  ]);
});

test("no agent in the family answers an approval or a secret, or dismisses a question, in any mode", async (t) => {
  for (const mode of ["ask", "auto", "full"]) {
    const { host, projectPath, chatId, caller, calls } = familyHost(t, mode);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }, caller), /only they can answer this approval/);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "deny" }, caller), /only they can answer this approval/);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "milagre-secret-1", answers: { secret: ["x"] } }, caller), /give this secret/);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q2", answers: { k: ["x"] } }, caller), /give this secret/);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q2", answers: { k: ["x"] }, suggest: true }, caller), /give this secret/);
    await assert.rejects(
      host.respond({ projectPath, chatId, requestId: "p1", decision: "allow", suggest: true }, caller),
      /only they can answer this approval/,
    );
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: null }, caller), /dismiss this question/);
    // Answers with nothing in them would read as a dismissal.
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["  "] } }, caller), /Give answers/);
    await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: { other: ["x"] } }, caller), /Give answers/);
    assert.deepEqual(calls, [], mode);
  }
});

test("no other Chat's agent approves or cancels a Milagre bug report, in any mode or family", async (t) => {
  const report = {
    requestId: "milagre-bug-report-1",
    bugReport: { repo: "the-ptf/milagre-ade", title: "T", body: "B" },
    questions: [{ id: "report", header: "Bug report", question: "Report a Milagre bug", options: [], multiSelect: false, allowOther: true }],
  };
  for (const mode of ["ask", "auto", "full"])
    for (const session of [{ parent: 2 }, {}]) {
      const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
        run: { approvals: [], questions: [report] },
        session,
        modes: (root) => ({ [`${root}#2`]: mode }),
      });
      for (const answers of [{ title: ["T"], body: ["B"] }, null])
        await assert.rejects(
          host.respond({ projectPath, chatId, requestId: report.requestId, answers }, caller),
          /Only the user can approve or cancel a Milagre bug report/,
        );
      await assert.rejects(
        host.respond({ projectPath, chatId, requestId: report.requestId, answers: { title: ["T"], body: ["B"] }, suggest: true }, caller),
        /Only the user/,
      );
      assert.deepEqual(calls, [], `${mode} ${JSON.stringify(session)}`);
    }
});

test("no other Chat's agent allows a secret's use or answers a secret request, in any mode or family", async (t) => {
  const use = {
    requestId: "milagre-secret-1",
    questions: [
      {
        id: "use",
        header: "Secret",
        question: "Let the agent use DEPLOY_TOKEN?",
        options: [{ label: "Allow" }, { label: "Deny" }],
        multiSelect: false,
        allowOther: false,
        secret: false,
      },
    ],
  };
  const provider = {
    requestId: "q-secret",
    questions: [{ id: "pw", header: "Password", question: "Database password", options: [], multiSelect: false, allowOther: true, secret: true }],
  };
  for (const mode of ["ask", "auto", "full"])
    for (const session of [{ parent: 2 }, {}])
      for (const request of [use, provider]) {
        const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
          run: { approvals: [], questions: [request] },
          session,
          modes: (root) => ({ [`${root}#2`]: mode }),
        });
        await assert.rejects(
          host.respond({ projectPath, chatId, requestId: request.requestId, answers: { use: ["Allow"], pw: ["x"] } }, caller),
          /only (the user|they) can/i,
        );
        assert.deepEqual(calls, [], `${mode} ${JSON.stringify(session)} ${request.requestId}`);
      }
});

test("a sibling in the family goes by the same rules as a parent", async (t) => {
  const { host, projectPath, chatId, caller } = steeringHost(t, {
    run: FAMILY_RUN,
    session: { parent: 3 },
    sessions: { 2: { id: 2, worktree_id: 1, parent: 3 }, 3: { id: 3, worktree_id: 1 } },
    modes: (root) => ({ [`${root}#2`]: "full" }),
  });
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }, caller), /only they can answer this approval/);
});

test("while a Subchat waits, the agents above it can't stop, steer or switch it; once it doesn't they can", async (t) => {
  const { host, projectPath, chatId, caller, calls } = familyHost(t, "full");
  const refused = /waiting on the user/;
  await assert.rejects(host.stopChat({ projectPath, chatId }, caller), refused);
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Go on" }, "operation", () => {}, caller),
    refused,
  );
  await assert.rejects(host.setMode({ projectPath, chatId, permissionMode: "ask" }, caller), refused);
  assert.deepEqual(calls, []);
  // A Chat outside the family is as it was, and so is an outside client.
  await host.stopChat({ projectPath, chatId });
  assert.deepEqual(calls, [["stop", chatId]]);

  const idle = steeringHost(t, { session: { parent: 2 }, modes: (root) => ({ [`${root}#2`]: "full" }) });
  await idle.host.stopChat({ projectPath: idle.projectPath, chatId: idle.chatId }, idle.caller);
  assert.deepEqual(idle.calls, [["stop", idle.chatId]]);
});

test("a question that opens while chat_start gets ready stops it at delivery, before any steer", async (t) => {
  const run = { approvals: [], questions: [] };
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, {
    session: { parent: 2 },
    modes: (root) => ({ [`${root}#2`]: "full" }),
    runs: (root) => ({ [`${root}#1`]: run }),
  });
  await host.startChat({ projectPath, chatId, prompt: "Go on" }, "operation", () => {}, caller);
  const { canStart } = calls.findLast(([kind]) => kind === "send")[1];
  assert.equal(canStart(), true);
  run.questions.push({ requestId: "q1", questions: [] });
  assert.throws(canStart, /waiting on the user/);
});

test("a Subchat can still act on the Chat above it, and suggest belongs to a family", async (t) => {
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, { run: FAMILY_RUN });
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] }, suggest: true }, caller), /own family of Subchats/);
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] }, suggest: true }), /own family of Subchats/);
  // Outside the family the older rules hold: the user approves on a card, then the answer goes in.
  await host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] } }, caller);
  assert.deepEqual(
    calls.map(([kind]) => kind),
    ["approve", "answer"],
  );
});

test("chat_respond answers another Chat's approval or question, with the user's approval below Full permission", async (t) => {
  const run = {
    approvals: [{ requestId: "p1", kind: "command", tool: "Bash", title: "Run npm test", command: "npm test" }],
    questions: [
      {
        requestId: "q1",
        questions: [{ id: "a", header: "Pick", question: "Which?", options: [{ label: "One" }], multiSelect: false, allowOther: false, secret: false }],
      },
    ],
  };
  const { host, projectPath, chatId, caller, calls } = steeringHost(t, { run });
  const read = await host.readChat({ projectPath, chatId, limit: 5 });
  assert.equal(read.approvals[0].command, "npm test");
  assert.equal(read.questions[0].requestId, "q1");
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }, chatId), /its own/);
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "nope", decision: "allow" }, caller), /Nothing with that requestId/);
  await host.respond({ projectPath, chatId, requestId: "p1", decision: "deny" }, caller);
  assert.equal(calls.filter(([kind]) => kind === "approve").length, 0, "denying takes nothing from the user");
  await host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }, caller);
  await host.respond({ projectPath, chatId, requestId: "q1", answers: { a: ["One"] } }, caller);
  assert.deepEqual(
    calls.map(([kind]) => kind),
    ["respond", "approve", "respond", "approve", "answer"],
  );
  assert.deepEqual(calls.at(-1), ["answer", chatId, "q1", { a: ["One"] }, "One"]);
  await assert.rejects(host.respond({ projectPath, chatId, requestId: "p1", decision: "allow" }), /outside client/);

  const full = steeringHost(t, { run, modes: (root) => ({ [`${root}#2`]: "full" }) });
  run.approvals.push({ requestId: "m1", kind: "merge", tool: "Merge approval", title: "Merge PR #1?" });
  for (const caller of [undefined, full.caller])
    await assert.rejects(
      full.host.respond({ projectPath: full.projectPath, chatId: full.chatId, requestId: "m1", decision: "allow" }, caller),
      /Only the owner/,
    );
  await full.host.respond({ projectPath: full.projectPath, chatId: full.chatId, requestId: "p1", decision: "allow" }, full.caller);
  assert.deepEqual(
    full.calls.map(([kind]) => kind),
    ["respond"],
  );
});

test("chat_update renames and archives, and won't archive a running Chat", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t);
  await host.updateChat({ projectPath, chatId, title: "  Renamed ", archived: true });
  assert.deepEqual(calls, [["patch", projectPath, 1, { title: "Renamed", archived: true }]]);
  const running = steeringHost(t, { run: {} });
  await assert.rejects(running.host.updateChat({ projectPath: running.projectPath, chatId: running.chatId, archived: true }), /Stop the Chat/);
});

test("chat_search returns Chat refs and snippets", async (t) => {
  const { host, projectPath, chatId } = steeringHost(t);
  assert.deepEqual(await host.searchChats({ projectPath, query: "found", limit: 5 }), [{ chatId, title: "Target", messageId: 7, snippet: "found it" }]);
});

test("chat_search covers archived Chats when asked and marks them", async (t) => {
  const { host, projectPath } = steeringHost(t, { sessions: { 3: { id: 3, worktree_id: 1, title: "Old", archived: true } } });
  const found = await host.searchChats({ projectPath, query: "kept", limit: 5, archived: true });
  assert.deepEqual(found.at(-1), { chatId: `${projectPath}#3`, title: "Old", messageId: 9, snippet: "kept it", archived: true });
});

test("chat_start tells the receiving agent who sent it, and the Chat shows it as a line from that sender", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t);
  await host.startChat({ projectPath, chatId, prompt: "Please rebase" }, "a", () => {}, `${projectPath}#2`);
  const fromChat = calls.at(-1)[1];
  assert.equal(fromChat.body, "Please rebase", "the Chat shows the message as sent");
  assert.ok(
    fromChat.prompt.startsWith(
      `Message from the agent of Chat ${path.basename(projectPath)} / main / Chat (${projectPath}#2), sent with Milagre's chat_start (not the user):\n\nPlease rebase`,
    ),
    fromChat.prompt,
  );
  assert.deepEqual(fromChat.context, { kind: "chat-message", from: `${projectPath}#2`, fromLabel: `${path.basename(projectPath)} / main / Chat` });
  await host.startChat({ projectPath, chatId, prompt: "Please rebase" }, "b", () => {}, undefined, "Local editor");
  const fromClient = calls.at(-1)[1];
  assert.equal(fromClient.body, "Please rebase");
  assert.deepEqual(fromClient.context, { kind: "chat-message", from: null, fromLabel: "Local editor" });
  assert.equal(fromClient.prompt, "Message sent by Local editor through Milagre's MCP (not the user):\n\nPlease rebase");
  await host.startChat({ projectPath, chatId, prompt: "Hi" }, "c", () => {});
  assert.match(calls.at(-1)[1].prompt, /^Message sent by an outside client through Milagre's MCP \(not the user\):/);
});

test("chat_start attaches files and images only from inside the Chat's Worktree", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t);
  fs.writeFileSync(path.join(projectPath, "notes.md"), "hi");
  fs.writeFileSync(path.join(projectPath, "shot.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]));
  await host.startChat(
    { projectPath, chatId, prompt: "Look", files: [path.join(projectPath, "notes.md")], images: [path.join(projectPath, "shot.png")] },
    "a",
    () => {},
  );
  const sent = calls.at(-1)[1];
  assert.deepEqual(sent.files, [path.join(projectPath, "notes.md")]);
  assert.match(sent.prompt, /Attached files:\n.*notes\.md$/);
  assert.match(sent.images[0].dataUrl, /^data:image\/png;base64,/);
  const outside = path.join(fs.realpathSync(fixture(t)), "secret.txt");
  fs.writeFileSync(outside, "no");
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Look", files: [outside] }, "b", () => {}),
    /outside the Chat's Worktree/,
  );
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Look", files: ["relative.md"] }, "c", () => {}),
    /absolute path/,
  );
});

test("worktree_link links two Worktrees, asking the user first from an agent in Ask mode", async (t) => {
  const { host, projectPath, otherPath, caller, calls, links } = steeringHost(t);
  const args = { projectPath, worktreeId: 1, targetProjectPath: otherPath, targetWorktreeId: 1 };
  await assert.rejects(
    host.linkWorktrees(args, undefined, () => false),
    /outside this connection's scope/,
  );
  const made = await host.linkWorktrees(args, caller, () => false);
  assert.equal(made.created, true);
  assert.deepEqual(
    calls.map(([kind]) => kind),
    ["approve"],
  );
  assert.deepEqual(links()[0].b, { project_id: otherPath, worktree_path: otherPath });
  assert.deepEqual(await host.linkWorktrees(args, caller, () => false), { linkId: made.linkId, created: false });
  // An outside client with both Projects in its scope links without a card.
  const outside = steeringHost(t);
  await outside.host.linkWorktrees({ ...args, projectPath: outside.projectPath, targetProjectPath: outside.otherPath }, undefined, () => true);
  assert.equal(outside.calls.length, 0);
  assert.equal(outside.links().length, 1);
});

test("worktree_unlink removes only Worktree-to-Worktree Links that reach this Worktree", async (t) => {
  const { host, projectPath, otherPath, links } = steeringHost(t, {
    links: (root, other) => [
      { id: "w", a: { project_id: root, worktree_path: root }, b: { project_id: other, worktree_path: other } },
      { id: "p", a: { project_id: root, worktree_path: root }, b: { project_id: other } },
    ],
  });
  assert.deepEqual(await host.unlinkWorktrees({ projectPath, worktreeId: 1, targetWorktreePath: otherPath }), { removed: ["w"] });
  assert.deepEqual(
    links().map((link) => link.id),
    ["p"],
  );
  await assert.rejects(host.unlinkWorktrees({ projectPath, worktreeId: 1, targetWorktreePath: otherPath }), /Project Links are removed on the canvas/);
});

test("chat_start refuses an effort the model doesn't take, and drops a carried one for the model's default", async (t) => {
  const { host, projectPath, chatId, calls } = steeringHost(t);
  await assert.rejects(
    host.startChat({ projectPath, chatId, prompt: "Go", effort: "minimal" }, "a", () => {}),
    /old takes effort low, high, not minimal/,
  );
  await host.startChat({ projectPath, chatId, prompt: "Go", provider: "codex", model: "new" }, "b", () => {});
  assert.equal(calls.at(-1)[1].effort, "medium");
});

test("worktree_remove removes a clean Worktree Milagre made, archiving its empty Chats, after the card in Ask mode", async (t) => {
  const sessions = { 5: { id: 5, worktree_id: 2, title: "Worker", archived: true, summary: { count: 4 } }, 6: { id: 6, worktree_id: 2 } };
  const { host, projectPath, caller, calls } = steeringHost(t, { sessions });
  assert.deepEqual(await host.removeWorktree({ projectPath, worktreeId: 2 }, caller), { removed: true, branch: "milagre/wt", branchDeleted: true });
  assert.deepEqual(
    calls.map(([kind]) => kind),
    ["approve", "patch", "remove"],
  );
  assert.deepEqual(calls[1], ["patch", projectPath, 6, { archived: true }], "the empty Chat is archived; the archived one is left alone");
  assert.deepEqual(calls[2], ["remove", projectPath, path.join(projectPath, "wt")]);
  // An outside client with the Project in scope, and an agent in Full permission, get no card.
  const outside = steeringHost(t, { sessions });
  await outside.host.removeWorktree({ projectPath: outside.projectPath, worktreeId: 2 });
  assert.equal(outside.calls.filter(([kind]) => kind === "approve").length, 0);
  const trusted = steeringHost(t, { sessions, modes: (root) => ({ [`${root}#2`]: "full" }) });
  await trusted.host.removeWorktree({ projectPath: trusted.projectPath, worktreeId: 2 }, trusted.caller);
  assert.equal(trusted.calls.filter(([kind]) => kind === "approve").length, 0);
});

test("worktree_remove keeps a Worktree that isn't safe to remove, and says why", async (t) => {
  const refused = async (overrides, worktreeId = 2, asCaller = false) => {
    const fixture = steeringHost(t, overrides);
    const error = await fixture.host
      .removeWorktree({ projectPath: fixture.projectPath, worktreeId }, asCaller ? fixture.caller : undefined)
      .catch((caught) => caught);
    assert.ok(error instanceof Error, "refused");
    assert.equal(fixture.calls.filter(([kind]) => kind === "remove" || kind === "patch").length, 0, "nothing removed or archived");
    return error.message;
  };
  assert.match(await refused({}, 1), /Milagre didn't create this Worktree/);
  assert.match(await refused({ sharedWorktree: true }), /belongs to a shared Link Chat/);
  assert.match(await refused({ sessions: { 2: { id: 2, worktree_id: 2 } } }, 2, true), /can't remove the Worktree it runs in/);
  const worker = { 5: { id: 5, worktree_id: 2, title: "Worker", summary: { count: 2 } } };
  assert.match(await refused({ sessions: worker, runs: (root) => ({ [`${root}#5`]: {} }) }), /Stop "Worker" .*#5\) first/);
  assert.match(await refused({ sessions: worker }), /Archive "Worker" .*#5\) first/);
  assert.match(await refused({ status: { uncommitted: 3, removable: false } }), /3 uncommitted files/);
  assert.match(await refused({ status: { unpushed: 1, removable: false } }), /1 commit on neither main nor its upstream/);
  assert.match(await refused({ status: { branch: null, removable: false } }), /detached HEAD/);
});

test("chat_read and chat_list show the messages queued behind a running turn, with the line the Chat shows", async (t) => {
  const queued = [{ id: "q1", body: "Then run the tests", provider: "antigravity", model: "gemini", queuedAt: 5, turn: { permissionMode: "ask" } }];
  const { host, projectPath, chatId } = steeringHost(t, { run: {}, session: { queued } });
  const read = await host.readChat({ projectPath, chatId, limit: 5 });
  assert.deepEqual(read.queue, {
    status: "sends when this turn ends",
    messages: [{ id: "q1", body: "Then run the tests", provider: "antigravity", model: "gemini", queuedAt: 5 }],
  });
  assert.equal((await host.chats({ projectPath })).find((item) => item.chatId === chatId).queued, 1);
  const held = steeringHost(t, { session: { queued, queueHeld: true } });
  assert.equal(
    (await held.host.readChat({ projectPath: held.projectPath, chatId: held.chatId, limit: 5 })).queue.status,
    "on hold since the last turn stopped",
  );
  const empty = steeringHost(t);
  assert.equal("queue" in (await empty.host.readChat({ projectPath: empty.projectPath, chatId: empty.chatId, limit: 5 })), false);
});

test("chat_start into a busy Chat that queues the message says it waits for the running turn", async (t) => {
  const busy = steeringHost(t, { busy: true });
  const waiting = await busy.host.startChat({ projectPath: busy.projectPath, chatId: busy.chatId, prompt: "Go" }, "a", () => {});
  assert.match(waiting.note, /starts after its running turn ends/);
  const steering = steeringHost(t, { run: {} });
  assert.equal("note" in (await steering.host.startChat({ projectPath: steering.projectPath, chatId: steering.chatId, prompt: "Go" }, "a", () => {})), false);
});

test("worktree_link defaults targetWorktreeId to the target Project's main checkout Worktree when omitted", async (t) => {
  const { host, projectPath, otherPath, caller, links } = steeringHost(t);
  const made = await host.linkWorktrees({ projectPath, worktreeId: 1, targetProjectPath: otherPath }, caller, () => false);
  assert.equal(made.created, true);
  assert.deepEqual(links()[0].b, { project_id: otherPath, worktree_path: otherPath });
});

test("project_list marks inScope for agent callers, filters outside callers, and supports wildcard Project grants", async (t) => {
  const { createLocalMcp } = require("./local-mcp.cjs");
  const dataDir = fixture(t);
  const { host, projectPath, otherPath, caller } = steeringHost(t);
  const mcp = createLocalMcp({
    dataDir,
    host,
    agentScope: () => ({
      projects: { projectPaths: [projectPath], capabilities: ["read", "create"] },
      worktrees: { projectPaths: [projectPath], capabilities: ["read", "create"] },
    }),
  });
  t.after(() => mcp.close());
  const httpCall = async (cred, name, args = {}) => {
    const res = await fetch(cred.url, {
      method: "POST",
      headers: { authorization: `Bearer ${cred.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const body = await res.json();
    if (body.result.isError) throw Error(body.result.content[0].text);
    return JSON.parse(body.result.content[0].text);
  };

  const agentList = mcp.agentTools(caller).find((tool) => tool.name === "project_list");
  assert.deepEqual(JSON.parse(await agentList.run({})), [
    { id: projectPath, path: projectPath, inScope: true },
    { id: otherPath, path: otherPath, inScope: false },
  ]);

  const narrow = await mcp.create({
    label: "Narrow",
    grants: { projects: { projectPaths: [projectPath], capabilities: ["read"] } },
  });
  assert.deepEqual(await httpCall(narrow, "project_list"), [{ id: projectPath, path: projectPath }]);

  const wildcard = await mcp.create({
    label: "All",
    grants: { projects: { projectPaths: "*", capabilities: ["read"] } },
  });
  assert.deepEqual(await httpCall(wildcard, "project_list"), [
    { id: projectPath, path: projectPath },
    { id: otherPath, path: otherPath },
  ]);
});

test("out-of-scope Project calls prompt in the caller's Chat, deduplicate concurrent cards, and persist Always allow in this chat", async (t) => {
  const { createLocalMcp } = require("./local-mcp.cjs");
  const dataDir = fixture(t);
  let nextDecision = "allow";
  let gate = null;
  const approvals = [];
  const { host, projectPath, otherPath, caller } = steeringHost(t, {
    approve: async (request) => {
      approvals.push(request);
      if (gate) await gate;
      return nextDecision;
    },
  });
  const makeMcp = () =>
    createLocalMcp({
      dataDir,
      host,
      agentScope: () => ({
        projects: { projectPaths: [projectPath], capabilities: ["read", "create"] },
        worktrees: { projectPaths: [projectPath], capabilities: ["read", "create"] },
      }),
    });
  let mcp = makeMcp();
  t.after(() => mcp.close());

  // Cache tool definitions once up front (like Claude's in-process SDK MCP server) to prove currentScope() updates live.
  const cachedTools = mcp.agentTools(caller);
  const worktreeList = cachedTools.find((tool) => tool.name === "worktree_list");
  const projectList = cachedTools.find((tool) => tool.name === "project_list");

  // Two concurrent Allow-once calls share one card and do not persist the grant.
  let release;
  gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = worktreeList.run({ projectPath: otherPath });
  const second = worktreeList.run({ projectPath: otherPath });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].allowForChat, true);
  release();
  gate = null;
  await Promise.all([first, second]);
  assert.deepEqual(mcp.grantedProjects(caller), []);

  // Deny rejects without running.
  nextDecision = "deny";
  await assert.rejects(worktreeList.run({ projectPath: otherPath }), /declined access/);
  assert.equal(approvals.length, 2);

  // Always allow in this chat persists across calls (even on cached tool definitions) and across restarts.
  nextDecision = "allow-for-chat";
  await worktreeList.run({ projectPath: otherPath });
  assert.equal(approvals.length, 3);
  assert.deepEqual(mcp.grantedProjects(caller), [otherPath]);
  await worktreeList.run({ projectPath: otherPath });
  assert.equal(approvals.length, 3, "cached tool definition sees the live Chat grant without prompting again");
  assert.equal(JSON.parse(await projectList.run({})).find((item) => item.path === otherPath).inScope, true);

  await mcp.close();
  mcp = makeMcp();
  assert.deepEqual(mcp.grantedProjects(caller), [otherPath]);
  await mcp
    .agentTools(caller)
    .find((tool) => tool.name === "worktree_list")
    .run({ projectPath: otherPath });
  assert.equal(approvals.length, 3, "persisted Chat grant survives restart");
});

test("a Routine card asks in every mode: routine tools' confirm reaches the approval with everyMode", async (t) => {
  const { createLocalMcp } = require("./local-mcp.cjs");
  const seen = [];
  const { host, projectPath, caller } = steeringHost(t, { approve: async (request, options) => (seen.push([request.title, options]), "allow") });
  const mcp = createLocalMcp({ dataDir: fixture(t), host, agentScope: () => ({ chats: { projectPaths: [projectPath], capabilities: ["read"] } }) });
  t.after(() => mcp.close());
  await mcp.routineReach(caller).confirm({ title: 'Run the Routine "nightly"?' }, { everyMode: true });
  assert.deepEqual(seen, [['Run the Routine "nightly"?', { everyMode: true }]]);
});

test("reachProject, which routine tools use for another Project, is the chat tools' gate: in scope, a card, or Full mode", async (t) => {
  const { createLocalMcp } = require("./local-mcp.cjs");
  let decision = "deny";
  const { host, projectPath, otherPath, caller, calls, modes } = steeringHost(t, { approve: async () => decision });
  const mcp = createLocalMcp({
    dataDir: fixture(t),
    host,
    agentScope: () => ({
      projects: { projectPaths: [projectPath], capabilities: ["read", "create"] },
      chats: { projectPaths: [projectPath], capabilities: ["read", "create", "start"] },
    }),
  });
  t.after(() => mcp.close());
  const cards = () => calls.filter(([kind]) => kind === "approve").length;

  await mcp.reachProject(caller, projectPath);
  assert.equal(cards(), 0);
  await assert.rejects(mcp.reachProject(caller, otherPath), /declined access/);
  assert.equal(cards(), 1);
  await assert.rejects(mcp.reachProject(caller, path.join(otherPath, "missing")), /outside scope until opened in Milagre/);

  decision = "allow-for-chat";
  await mcp.reachProject(caller, otherPath);
  assert.deepEqual(mcp.grantedProjects(caller), [otherPath]);
  await mcp.reachProject(caller, otherPath);
  assert.equal(cards(), 2, "a Chat grant from chat_list or worktree_list counts here too");

  const fullCaller = `${projectPath}#1`;
  modes[fullCaller] = "full";
  await mcp.reachProject(fullCaller, otherPath);
  assert.equal(cards(), 2);
  assert.deepEqual(mcp.grantedProjects(fullCaller), []);
});

test("project_add validates a Git repo, asks on a card below Full mode, registers the Project, and grants the calling Chat access", async (t) => {
  const { execFileSync } = require("node:child_process");
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const { createLocalMcp } = require("./local-mcp.cjs");
  const dataDir = fixture(t);
  const projectPath = fs.realpathSync(fixture(t));
  const plainDir = fs.realpathSync(fixture(t));
  const gitRepo = fs.realpathSync(fixture(t));
  execFileSync("git", ["init", "-qb", "main", gitRepo]);

  const registered = [{ id: projectPath, path: projectPath, name: "Main" }];
  const approvals = [];
  let mode = "ask";
  const caller = `${projectPath}#2`;
  const host = createLocalMcpHost({
    projects: async () => registered,
    registerProject: async (targetPath) => {
      if (!registered.some((item) => item.path === targetPath))
        registered.push({ id: path.join(targetPath, ".git"), path: targetPath, name: path.basename(targetPath) });
    },
    readProject: async (root) => ({
      state: { worktrees: { 1: { id: 1, path: root, name: "main" } }, sessions: { 2: { id: 2, worktree_id: 1 } } },
    }),
    scopeStates: { chatMessages: async () => [] },
    permissionMode: () => mode,
    chats: { runs: {}, turnSettings: () => ({}), send: async () => ({ sessionId: 2 }) },
    links: { list: async () => [], add: async () => {}, remove: async () => {} },
    activeWorktrees: async (root) => [root],
    approve: async (_chatId, request) => (approvals.push(request.title), "allow"),
  });
  const mcp = createLocalMcp({
    dataDir,
    host,
    agentScope: () => ({
      projects: { projectPaths: [projectPath], capabilities: ["read", "create"] },
      worktrees: { projectPaths: [projectPath], capabilities: ["read", "create"] },
    }),
  });
  t.after(() => mcp.close());

  const tools = mcp.agentTools(caller);
  const projectAdd = tools.find((tool) => tool.name === "project_add");
  const worktreeList = tools.find((tool) => tool.name === "worktree_list");

  await assert.rejects(projectAdd.run({ projectPath: plainDir }), /isn't a Git repository/);
  await assert.rejects(host.addProject({ projectPath: gitRepo }, undefined), /outside client/);

  const added = JSON.parse(await projectAdd.run({ projectPath: gitRepo }));
  assert.deepEqual(added, { id: path.join(gitRepo, ".git"), path: gitRepo, name: path.basename(gitRepo), created: true, inScope: true });
  assert.equal(approvals.length, 1);
  assert.deepEqual(mcp.grantedProjects(caller), [gitRepo]);
  assert.equal(JSON.parse(await worktreeList.run({ projectPath: gitRepo })).worktrees.length, 1);
  assert.equal(approvals.length, 1, "project_add already granted the calling Chat access");

  mode = "full";
  const again = JSON.parse(await projectAdd.run({ projectPath: gitRepo }));
  assert.equal(again.created, false);
  assert.equal(approvals.length, 1, "Full mode needs no card");
});

test("Full mode does not persist grants across a return to Ask, forgetProjectGrants prunes grants, and worktree_link requires a main Worktree when targetWorktreeId is omitted", async (t) => {
  const { execFileSync } = require("node:child_process");
  const { createLocalMcpHost } = require("./local-mcp-host.cjs");
  const { createLocalMcp } = require("./local-mcp.cjs");
  const dataDir = fixture(t);
  const projectPath = fs.realpathSync(fixture(t));
  const otherPath = fs.realpathSync(fixture(t));
  const internalRepo = fs.realpathSync(fixture(t));
  execFileSync("git", ["init", "-qb", "main", internalRepo]);

  let mode = "full";
  const approvals = [];
  const caller = `${projectPath}#7`;
  const host = createLocalMcpHost({
    projects: async () => [
      { id: "p-main", path: projectPath, name: "Main" },
      { id: "p-other", path: otherPath, name: "Other" },
    ],
    assertRegistrableProject: async (folder) => {
      if (folder === internalRepo) throw Error("That folder belongs to Milagre's internal state and cannot be registered as a Project.");
    },
    readProject: async (root) => ({
      state: {
        // Other has only a feature Worktree (no path === otherPath) to test default targetWorktreeId safety.
        worktrees: { 1: { id: 1, path: root === otherPath ? path.join(otherPath, "feature") : root, name: "main" } },
        sessions: { 7: { id: 7, worktree_id: 1 } },
      },
    }),
    scopeStates: { chatMessages: async () => [] },
    permissionMode: () => mode,
    chats: { runs: {}, turnSettings: () => ({}), send: async () => ({ sessionId: 7 }) },
    links: { list: async () => [], add: async () => {}, remove: async () => {} },
    activeWorktrees: async (root) => [root === otherPath ? path.join(otherPath, "feature") : root],
    approve: async (_chatId, request) => (approvals.push(request), "allow-for-chat"),
  });
  const mcp = createLocalMcp({
    dataDir,
    host,
    agentScope: () => ({
      projects: { projectPaths: [projectPath], capabilities: ["read", "create"] },
      worktrees: { projectPaths: [projectPath], capabilities: ["read", "create"] },
    }),
  });
  t.after(() => mcp.close());

  const cachedTools = mcp.agentTools(caller);
  const worktreeList = cachedTools.find((tool) => tool.name === "worktree_list");
  const worktreeLink = cachedTools.find((tool) => tool.name === "worktree_link");
  const projectAdd = cachedTools.find((tool) => tool.name === "project_add");

  // Full mode approves out-of-scope calls without persisting a permanent Chat grant.
  await worktreeList.run({ projectPath: otherPath });
  assert.deepEqual(mcp.grantedProjects(caller), []);
  assert.equal(approvals.length, 0);

  // Returning to Ask mode prompts again because Full mode did not persist the grant.
  mode = "ask";
  await assert.rejects(projectAdd.run({ projectPath: internalRepo }), /internal state/);
  assert.equal(approvals.length, 0, "disallowed internal paths fail before showing an approval card");

  // Omitting targetWorktreeId refuses to guess a feature Worktree when no main Worktree matches projectPath.
  await assert.rejects(worktreeLink.run({ projectPath, worktreeId: 1, targetProjectPath: otherPath }), /No main Worktree in .* pass targetWorktreeId/);

  // Always allow in Ask mode persists the grant; forgetting either Project prunes chat-grants.json.
  await worktreeList.run({ projectPath: otherPath });
  assert.deepEqual(mcp.grantedProjects(caller), [otherPath]);

  mcp.forgetProjectGrants(otherPath);
  assert.deepEqual(mcp.grantedProjects(caller), []);
});

test("outside clients get Connectors' tools only through a connectors grant, whatever Available to says", async (t) => {
  const { createLocalMcp } = require("./local-mcp.cjs");
  const { createConnectorsWiring } = require("./runtime/connectors-wiring.cjs");
  const { startFakeMcp } = require("./connectors/test-helpers.cjs");
  const dataDir = fixture(t);
  const docs = await startFakeMcp({ requireAuth: false });
  const wiki = await startFakeMcp({ requireAuth: false });
  t.after(() => Promise.all([docs.close(), wiki.close()]));
  const wired = createConnectorsWiring({
    options: { connectors: { port: 0, moveEverywhere: false } },
    dataDir,
    emit() {},
    version: "0",
    commands: { handle() {} },
    mcpStore: { read: () => ({ everywhere: [] }) },
    mcp: {},
    linear: { enabled: () => true, status: () => ({ connected: true, workspaces: [] }) },
    linearTools: {},
  });
  t.after(() => wired.dispose());
  await wired.connectors.add({ name: "Docs", url: docs.url });
  await wired.connectors.add({ name: "Wiki", url: wiki.url });
  wired.connectors.setAccess("docs", "codex", "a", false);
  const mcp = createLocalMcp({
    dataDir,
    host: { projects: async () => [] },
    connectorGroup: wired.toolGroup,
    clientOptions: { home: dataDir, env: {}, platform: "darwin" },
  });
  t.after(() => mcp.close());
  const rpc = async (credential, method, params = {}) => {
    const response = await fetch(credential.url, {
      method: "POST",
      headers: { authorization: `Bearer ${credential.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return response.ok ? (await response.json()).result : { status: response.status };
  };
  const names = async (credential) => (await rpc(credential, "tools/list")).tools.map((tool) => tool.name).sort();
  const connectorTools = (list) => list.filter((name) => name.includes("__") || name.startsWith("linear_"));
  const projects = { projects: { projectPaths: "*", capabilities: ["read"] } };

  const none = await mcp.create({ label: "No connectors", grants: projects });
  assert.deepEqual(connectorTools(await names(none)), []);

  const one = await mcp.create({ label: "Docs", grants: { connectors: { ids: ["docs"], capabilities: ["use"] } } });
  assert.deepEqual(await names(one), ["docs__echo", "docs__post"]);
  const called = await rpc(one, "tools/call", { name: "docs__echo", arguments: { text: "hi" } });
  assert.notEqual(called.isError, true);
  assert.equal(called.content[0].text, "echo: hi");
  assert.deepEqual(docs.state.toolCalls.at(-1).arguments, { text: "hi" });
  assert.equal(wiki.state.toolCalls.length, 0);

  const all = await mcp.create({ label: "All", grants: { connectors: { ids: "*", capabilities: ["use"] } } });
  const everything = await names(all);
  for (const name of ["docs__echo", "wiki__echo", "wiki__post", "linear_issue"]) assert.ok(everything.includes(name), name);
  assert.equal((await mcp.status()).groups.find((group) => group.id === "connectors").enabled, true);

  await mcp.update(one.connection.id, { label: "Docs", grants: projects });
  assert.deepEqual(connectorTools(await names(one)), []);
  const refused = await rpc(one, "tools/call", { name: "docs__echo", arguments: { text: "again" } });
  assert.equal(refused.isError, true);
  assert.equal(docs.state.toolCalls.length, 1);

  await mcp.revoke(all.connection.id);
  assert.equal((await rpc(all, "tools/list")).status, 401);
  assert.throws(() =>
    require("./local-mcp-store.cjs").configurationSchema.parse({ label: "Empty", grants: { connectors: { ids: [], capabilities: ["use"] } } }),
  );
});

test("list tools return the newest items with a count of the rest, and Angelo's prompts cut short", async (t) => {
  const { createLocalMcpRegistry } = require("./local-mcp-registry.cjs");
  const { managementToolGroups } = require("./local-mcp-tools.cjs");
  const { host, projectPath, caller } = steeringHost(t);
  const chats = Array.from({ length: 60 }, (_, index) => ({ chatId: `${projectPath}#${index + 1}`, id: index + 1, archived: index % 10 === 0 }));
  const tasks = Array.from({ length: 35 }, (_, index) => ({ id: `task-${index}`, prompt: "p".repeat(3000), request: "short" }));
  Object.assign(host, {
    chats: async () => chats,
    pullRequests: async () => ({
      pages: 42,
      hasMore: true,
      repos: ["private/repo"],
      items: Array.from({ length: 70 }, (_, number) => ({
        number,
        updatedAt: new Date(Date.UTC(2026, 0, 1 + ((number * 37) % 70))).toISOString(),
        projects: [{ path: projectPath }, { path: "/private" }],
        chats: [
          { projectPath, chatId: 1, title: "Shared" },
          { projectPath: "/private", chatId: 2, title: "Private" },
        ],
      })),
    }),
    orchestratorTasks: async () => tasks,
    worktrees: async () => Array.from({ length: 60 }, (_, index) => ({ id: index + 1, name: `w${index + 1}`, path: `/w/${index + 1}`, base: "main" })),
  });
  const registry = createLocalMcpRegistry({
    connection: () => ({
      revision: 1,
      grants: Object.fromEntries(["projects", "worktrees", "chats"].map((id) => [id, { projectPaths: [projectPath], capabilities: ["read"] }])),
    }),
  });
  for (const group of managementToolGroups({ host })) registry.registerToolGroup(group);
  const run = async (name, args = {}) =>
    JSON.parse(
      await registry
        .toolsFor(`agent:${caller}`)
        .find((tool) => tool.name === name)
        .run(args),
    );

  const listed = await run("chat_list", { projectPath });
  assert.equal(listed.chats.length, 50);
  assert.equal(listed.chats[0].id, 60, "newest first");
  assert.ok(listed.chats.every((chat) => !chat.archived));
  assert.equal(listed.more, 4, "54 unarchived Chats, 50 shown");
  assert.equal((await run("chat_list", { projectPath, archived: true, limit: 500 })).chats.length, 60);

  const prs = await run("pull_requests_list", { state: "all", limit: 20 });
  assert.deepEqual([prs.items.length, prs.more], [20, 50]);
  assert.deepEqual(Object.keys(prs).sort(), ["items", "more"]);
  assert.deepEqual(prs.items[0].projects, [{ path: projectPath }]);
  assert.deepEqual(prs.items[0].chats, [{ projectPath, chatId: 1, title: "Shared" }]);
  assert.equal(prs.items[0].updatedAt, "2026-03-11T00:00:00.000Z", "newest first, whatever order the queries finished in");

  const worktrees = await run("worktree_list", { projectPath });
  assert.deepEqual([worktrees.worktrees.length, worktrees.worktrees[0].id, worktrees.more], [50, 60, 10]);
  const rest = await run("worktree_list", { projectPath, offset: 50 });
  assert.deepEqual([rest.worktrees.length, rest.worktrees[0].id, rest.more], [10, 10, undefined], "offset reaches past the first page");

  const shown = await run("orchestrator_tasks");
  assert.deepEqual([shown.tasks.length, shown.tasks[0].id, shown.more], [30, "task-5", 5]);
  assert.equal(shown.tasks[0].prompt.length, 1001);
  assert.equal((await run("orchestrator_tasks", { taskId: "task-1" })).prompt.length, 3000, "one task comes in full");
});
