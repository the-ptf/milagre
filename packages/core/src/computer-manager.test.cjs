const assert = require("node:assert/strict");
const test = require("node:test");
const { createComputerManager } = require("./computer-manager.cjs");

const APP = "/Applications/Milagre.app/Contents/MacOS/Milagre";
const PS = [
  `  100     1   100  2000  0.5 S ${APP}`,
  `  102   100   100  4000  1.0 S ${APP} daemon serve`,
  "  103   102   103  5000 12.0 S /Users/me/.local/bin/claude",
].join("\n");

test("the manager reads the process table once and reports each Chat's agent beside the resources", async () => {
  const manager = createComputerManager({
    resources: { read: async () => ({ memory: { total: 1, available: 1, milagre: 0 } }) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async (file) => (assert.equal(file, "ps"), PS),
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => 3_600_000,
    startedAt: 0,
  });
  const snapshot = await manager.read({ idleMinutes: 30 });
  const agent = snapshot.items.find((item) => item.id === "agent:p#1");
  assert.equal(agent.bytes, 5000 * 1024);
  assert.equal(agent.idle, true);
  assert.equal(snapshot.items.find((item) => item.kind === "app").stoppable, false);
  assert.equal((await manager.read({ focused: ["p#1"] })).items.find((item) => item.id === "agent:p#1").idle, false);
});

test("Windows has no process table to read, so no items", async () => {
  const manager = createComputerManager({ resources: { read: async () => ({}) }, platform: "win32" });
  assert.deepEqual((await manager.read()).items, []);
});

test("items carry their Chat's title and Project, and a Chat that is gone is marked orphan", async () => {
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () =>
      new Map([
        ["p#1", { pid: 103 }],
        ["p#2", { pid: 104 }],
      ]),
    exec: async () => `${PS}\n  104   102   104  100  0.0 S /Users/me/.local/bin/claude`,
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    describe: (chatId) => (chatId === "p#1" ? { chatTitle: "Rate limit", project: "api" } : null),
  });
  const items = (await manager.read()).items;
  assert.equal(items.find((item) => item.id === "agent:p#1").chatTitle, "Rate limit");
  assert.equal(items.find((item) => item.id === "agent:p#2").orphan, true);
});

test("other apps are listed by app name beside Milagre's items, and growth shows after 400 MB in 10 minutes", async () => {
  let clock = 0;
  let agent = 5000;
  const table = () =>
    [
      `  102     1   102  4000  1.0 S ${APP} daemon serve`,
      `  103   102   103  ${agent}  12.0 S /Users/me/.local/bin/claude`,
      "  300     1   300  900000 3.0 S /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "  301   300   300  300000 1.0 S /Applications/Google Chrome.app/Contents/Frameworks/Helper (Renderer)",
      "  400     1   400  2000 0.0 S /usr/sbin/cfprefsd",
    ].join("\n");
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async () => table(),
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => clock,
    describe: () => ({ chatTitle: "x", project: "p" }),
  });
  const first = await manager.read();
  assert.deepEqual(first.others[0], { name: "Google Chrome", bytes: (900000 + 300000) * 1024 });
  assert.equal(first.items.find((item) => item.id === "agent:p#1").grow, undefined);
  clock = 5 * 60_000;
  agent = 5000 + 500 * 1024;
  const later = await manager.read();
  assert.equal(later.items.find((item) => item.id === "agent:p#1").grow.bytes, 500 * 1024 * 1024);
  clock = 30 * 60_000;
  assert.equal((await manager.read()).items.find((item) => item.id === "agent:p#1").grow, undefined, "the old sample fell out of the window");
});

test("one client's idea of what is in view never replaces another's, and a Chat that leaves view starts its idle clock", async () => {
  let clock = 1_000_000;
  const activity = new Map();
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async () => PS,
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => clock,
    startedAt: 0,
    describe: () => ({ chatTitle: "x", project: "p" }),
    activity,
  });
  const idle = async (options) => (await manager.read({ idleMinutes: 30, ...options })).items.find((item) => item.id === "agent:p#1").idle;
  assert.equal(await idle({ focused: ["p#1"], client: "laptop" }), false);
  assert.equal(await idle({ focused: [], client: "desktop" }), false, "another client saying nothing doesn't unfocus it");
  assert.equal(await idle({ focused: [], client: "laptop" }), false, "it just left view: quiet counts from now");
  clock += 31 * 60_000;
  assert.equal(await idle({ focused: [], client: "laptop" }), true);
});

test("a view that expires without being replaced starts its Chats' idle clock at expiry", async () => {
  let clock = 1_000_000;
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async () => PS,
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => clock,
    startedAt: 0,
    describe: () => ({ chatTitle: "x", project: "p" }),
  });
  const idle = async () => (await manager.read({ idleMinutes: 30 })).items.find((item) => item.id === "agent:p#1").idle;
  await manager.read({ focused: ["p#1"], client: "phone" });
  clock += 40_000;
  assert.equal(await idle(), false, "the view expired, quiet counts from now");
  clock += 31 * 60_000;
  assert.equal(await idle(), true);
});

test("a client that only reports focus keeps its Chat in view without a scan, and clearing it starts the idle clock", async () => {
  let clock = 0;
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async () => PS,
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => clock,
    startedAt: 0,
    describe: () => ({ chatTitle: "x", project: "p" }),
  });
  const idle = async () => (await manager.read({ idleMinutes: 30 })).items.find((item) => item.id === "agent:p#1").idle;
  manager.focus("phone", ["p#1"]);
  assert.deepEqual(manager.focused(), ["p#1"]);
  clock += 29_000;
  manager.focus("phone", ["p#1"]);
  clock += 29_000;
  assert.deepEqual(manager.focused(), ["p#1"], "each beat renews the view");
  manager.focus("phone", []);
  assert.deepEqual(manager.focused(), []);
  clock += 31 * 60_000;
  assert.equal(await idle(), true);
});

test("the saved idle time applies when a caller doesn't name one, even when it passes the key as undefined", async () => {
  const manager = createComputerManager({
    resources: { read: async () => ({}) },
    roots: () => new Map([["p#1", { pid: 103 }]]),
    exec: async () => PS,
    platform: "darwin",
    self: { pid: 102, execPath: APP },
    now: () => 5 * 60_000,
    startedAt: 0,
    describe: () => ({ chatTitle: "x", project: "p" }),
    idleMinutes: () => 2,
  });
  const idle = async (options) => (await manager.items(options)).find((item) => item.id === "agent:p#1").idle;
  assert.equal(await idle({}), true, "5 minutes quiet, saved wait 2");
  assert.equal(await idle({ idleMinutes: undefined }), true);
  assert.equal(await idle({ idleMinutes: 10 }), false, "a caller's own wait wins");
});
