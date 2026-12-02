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

test("with disk automation on, caches are cleared 30 s after free space falls under the floor, then at most every 10 minutes", async () => {
  let clock = 0;
  let free = 40;
  const cleaned = [];
  const settings = { autoClean: false, cleanup: 90, diskAuto: true, diskFloor: 25 };
  const policy = createComputerPolicy({
    settings: () => settings,
    percent: async () => 10,
    free: async () => null,
    diskFreeGb: async () => free,
    cleanCaches: async () => cleaned.push(clock),
    now: () => clock,
  });
  await policy.tick();
  free = 20;
  await policy.tick();
  clock = 30_000;
  await policy.tick();
  clock = 60_000;
  await policy.tick();
  clock = 700_000;
  await policy.tick();
  assert.deepEqual(cleaned, [30_000, 700_000]);
  settings.diskAuto = false;
  clock = 2_000_000;
  await policy.tick();
  assert.equal(cleaned.length, 2, "off means off");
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
