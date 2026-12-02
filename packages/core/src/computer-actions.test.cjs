const assert = require("node:assert/strict");
const test = require("node:test");
const { createComputerActions } = require("./computer-actions.cjs");

const item = (id, kind, over = {}) => ({
  id,
  kind,
  chatId: "c",
  title: id,
  pid: 10,
  pids: [10, 11],
  bytes: 100,
  stoppable: true,
  running: false,
  idle: true,
  ...over,
});

function setup({ items, ignoreTerm = new Set(), busy = new Set() }) {
  let clock = 0;
  const dead = new Set();
  const calls = [];
  const kill = (pid, signal) => {
    if (signal === 0) {
      if (dead.has(pid)) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      return;
    }
    calls.push([pid, signal]);
    if (signal === "SIGKILL" || ((signal === "SIGTERM" || signal === "SIGHUP") && !ignoreTerm.has(pid))) dead.add(pid);
  };
  const closed = [];
  const events = [];
  const actions = createComputerActions({
    items: async () => items,
    isBusy: (chatId) => busy.has(chatId),
    closeAgent: async (chatId) => closed.push(chatId),
    kill,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    progress: (event) => events.push(event),
  });
  return { actions, calls, closed, events };
}

test("free stops idle items cheapest first, asks with SIGTERM and closes agents through their session", async () => {
  const { actions, calls, closed } = setup({ items: [item("agent:c", "agent", { bytes: 500 }), item("browser:c:20", "browser", { pids: [20], pid: 20 })] });
  const result = await actions.free();
  assert.deepEqual(
    result.results.map((r) => [r.id, r.state]),
    [
      ["browser:c:20", "ok"],
      ["agent:c", "ok"],
    ],
  );
  assert.deepEqual(calls, [[20, "SIGTERM"]]);
  assert.deepEqual(closed, ["c"]);
  assert.equal(result.freed, 600);
});

test("a process that ignores SIGTERM is killed after 5 seconds and reported as forced", async () => {
  const { actions, calls, events } = setup({ items: [item("server:c:10", "server", { pids: [10], pid: 10 })], ignoreTerm: new Set([10]) });
  const [forced] = (await actions.free()).results;
  assert.equal(forced.state, "forced");
  assert.deepEqual(calls, [
    [10, "SIGTERM"],
    [10, "SIGKILL"],
  ]);
  assert.deepEqual(
    events.map((e) => e.state),
    ["quitting", "forcing", "forced"],
  );
});

test("the agent of a Chat with a turn running is never stopped; its Terminal can be, when asked for by id", async () => {
  const { actions, calls, closed } = setup({
    items: [item("agent:c", "agent", { running: true }), item("terminal:d:30", "terminal", { chatId: "d", pids: [30], pid: 30, running: true })],
    busy: new Set(["d"]),
  });
  const { results } = await actions.free({ ids: ["agent:c", "terminal:d:30"] });
  assert.deepEqual(
    results.map((r) => r.state),
    ["busy", "ok"],
  );
  assert.deepEqual(calls, [[30, "SIGHUP"]]);
  assert.deepEqual(closed, []);
});

test("Milagre itself and ids that match no item are left alone", async () => {
  const { actions, calls } = setup({ items: [item("app", "app", { stoppable: false, chatId: null })] });
  assert.equal((await actions.free({ ids: ["app", "agent:ghost"] })).results[0].state, "refused");
  assert.deepEqual(calls, []);
});

test("pause stops a Terminal or server's processes without freeing memory, resume continues them, an agent can't be paused", async () => {
  const { actions, calls } = setup({ items: [item("terminal:c:10", "terminal"), item("agent:c", "agent")] });
  await actions.pause({ id: "terminal:c:10", paused: true });
  await actions.pause({ id: "terminal:c:10", paused: false });
  assert.deepEqual(calls, [
    [10, "SIGSTOP"],
    [11, "SIGSTOP"],
    [10, "SIGCONT"],
    [11, "SIGCONT"],
  ]);
  await assert.rejects(actions.pause({ id: "agent:c", paused: true }), /can't be paused/);
});

test("a stopped dev server can be started again from its id only, in its Chat's Terminal with the folder it ran in", async () => {
  let clock = 0;
  const started = [];
  const alive = new Set([10]);
  const actions = createComputerActions({
    items: async () => [
      {
        id: "server:c:10",
        kind: "server",
        chatId: "c",
        title: ":5173",
        pid: 10,
        pids: [10],
        bytes: 5,
        stoppable: true,
        running: false,
        idle: true,
        command: "node vite",
        restartable: true,
      },
    ],
    closeAgent: async () => {},
    kill: (pid, signal) => {
      if (signal === 0 && !alive.has(pid)) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      if (signal === "SIGTERM") alive.delete(pid);
    },
    now: () => clock,
    sleep: async (ms) => (clock += ms),
    cwdOf: async () => "/work/web",
    startServer: async (server) => started.push(server),
  });
  const { results } = await actions.free({ ids: ["server:c:10"] });
  assert.equal(results[0].restartable, true);
  await assert.rejects(actions.restart({ id: "server:other" }), /wasn't stopped from here/);
  await actions.restart({ id: "server:c:10" });
  assert.deepEqual(started, [{ chatId: "c", command: "node vite", cwd: "/work/web" }]);
  await assert.rejects(actions.restart({ id: "server:c:10" }), /wasn't stopped from here/, "once");
});

test("a Terminal is asked to close with SIGHUP, which an interactive shell obeys, and a server whose command a shell would misread is not offered a restart", async () => {
  const { actions, calls } = setup({ items: [item("terminal:c:10", "terminal", { pids: [10], pid: 10 })] });
  await actions.free({ ids: ["terminal:c:10"] });
  assert.deepEqual(calls, [[10, "SIGHUP"]]);
  let clock = 0;
  const alive = new Set([10]);
  const risky = createComputerActions({
    items: async () => [
      {
        id: "server:c:10",
        kind: "server",
        chatId: "c",
        title: ":1",
        pid: 10,
        pids: [10],
        bytes: 1,
        stoppable: true,
        command: 'node "a b.js" --t "x; rm -rf ~"',
        restartable: false,
      },
    ],
    closeAgent: async () => {},
    kill: (pid, signal) => {
      if (signal === 0 && !alive.has(pid)) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      if (signal === "SIGTERM") alive.delete(pid);
    },
    now: () => clock,
    sleep: async (ms) => (clock += ms),
  });
  assert.equal((await risky.free({ ids: ["server:c:10"] })).results[0].restartable, undefined);
});

test("an automatic stop checks the item again right before it signals, so a Chat opened meanwhile keeps its Terminal", async () => {
  let inView = false;
  const calls = [];
  const actions = createComputerActions({
    items: async () => [item("terminal:c:1", "terminal")],
    closeAgent: async () => {},
    kill: (pid, signal) => calls.push([pid, signal]),
    memoryPercent: async () => {
      inView = true;
      return 80;
    },
  });
  const result = await actions.free({ ids: ["terminal:c:1"], eligible: () => !inView });
  assert.deepEqual(
    result.results.map((r) => [r.id, r.state]),
    [["terminal:c:1", "skipped"]],
  );
  assert.deepEqual(calls, []);
  assert.equal(result.freed, 0);
});

test("a bulk idle stop leaves alone what is no longer idle when it runs", async () => {
  const { actions, calls } = setup({ items: [item("terminal:c:1", "terminal", { idle: false }), item("browser:c:20", "browser", { pids: [20], pid: 20 })] });
  const result = await actions.free({ ids: ["terminal:c:1", "browser:c:20"], idleOnly: true });
  assert.deepEqual(
    result.results.map((r) => [r.id, r.state]),
    [
      ["terminal:c:1", "skipped"],
      ["browser:c:20", "ok"],
    ],
  );
  assert.deepEqual(calls, [[20, "SIGTERM"]]);
});
