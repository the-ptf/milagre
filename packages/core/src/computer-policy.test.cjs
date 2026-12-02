const assert = require("node:assert/strict");
const test = require("node:test");
const { createComputerPolicy } = require("./computer-policy.cjs");
const { createComputerPriority } = require("./computer-priority.cjs");

function setup(over = {}) {
  let clock = 0;
  let used = 50;
  const calls = [];
  const settings = { autoClean: true, cleanup: 90, ...over };
  const policy = createComputerPolicy({
    settings: () => settings,
    percent: async () => used,
    free: async () => (calls.push(clock), { freed: 1 }),
    now: () => clock,
  });
  return { policy, calls, settings, at: (ms) => (clock = ms), use: (value) => (used = value) };
}

test("clean up waits 30 s past the threshold, then asks again every 30 s while memory stays there", async () => {
  const { policy, calls, at, use } = setup();
  use(91);
  await policy.tick();
  at(29_999);
  await policy.tick();
  assert.deepEqual(calls, []);
  at(30_000);
  assert.deepEqual(await policy.tick(), { freed: 1 });
  at(45_000);
  await policy.tick();
  at(60_000);
  await policy.tick();
  assert.deepEqual(calls, [30_000, 60_000]);
});

test("dropping under the threshold resets the wait, so a spike never cleans", async () => {
  const { policy, calls, at, use } = setup();
  use(95);
  await policy.tick();
  at(20_000);
  use(70);
  await policy.tick();
  at(40_000);
  use(95);
  await policy.tick();
  at(60_000);
  await policy.tick();
  assert.deepEqual(calls, [], "20 s past the threshold again, not 30");
  at(70_000);
  await policy.tick();
  assert.deepEqual(calls, [70_000]);
});

test("with automatic clean up off, nothing is stopped however high memory goes", async () => {
  const { policy, calls, at, use } = setup({ autoClean: false });
  use(99);
  await policy.tick();
  at(120_000);
  await policy.tick();
  assert.deepEqual(calls, []);
});

test("background priority lowers agents of Chats out of view, restores them when seen or turned off, and is macOS only", async () => {
  const calls = [];
  let on = true;
  let inView = [];
  const items = async () => [
    { kind: "agent", chatId: "a", pids: [1, 2] },
    { kind: "agent", chatId: "b", pids: [3] },
    { kind: "server", chatId: "a", pids: [9] },
  ];
  const exec = async (_file, args) => calls.push(args.join(" "));
  const priority = createComputerPriority({ items, enabled: () => on, focused: () => inView, exec, platform: "darwin" });
  await priority.apply();
  assert.deepEqual(calls.splice(0), ["-b -p 1", "-b -p 2", "-b -p 3"]);
  await priority.apply();
  assert.deepEqual(calls.splice(0), [], "once is enough");
  inView = ["a"];
  await priority.apply();
  assert.deepEqual(calls.splice(0), ["-B -p 1", "-B -p 2"]);
  on = false;
  await priority.apply();
  assert.deepEqual(calls.splice(0), ["-B -p 3"]);
  const linux = createComputerPriority({ items, enabled: () => true, exec, platform: "linux" });
  await linux.apply();
  assert.deepEqual([calls.length, linux.supported], [0, false]);
});
