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
