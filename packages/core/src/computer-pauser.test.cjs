const assert = require("node:assert/strict");
const test = require("node:test");
const { createComputerPauser } = require("./computer-pauser.cjs");

const item = (over) => ({ id: "terminal:a", kind: "terminal", chatId: "p#1", cpu: 70, pids: [10], paused: false, running: false, ...over });

function setup({ remember, ...over } = {}) {
  let clock = 0;
  let load = 50;
  let list = [item({}), item({ id: "server:3000", kind: "server", cpu: 90, chatId: "p#2" })];
  let view = [];
  const calls = [];
  const stops = [];
  let stopState = "ok";
  const settings = { autoPause: true, pauseCpu: 85, ...over };
  const pauser = createComputerPauser({
    settings: () => settings,
    cpu: async () => load,
    items: async () => list,
    pause: async (request) => (
      calls.push(request),
      (list = list.map((entry) => (entry.id === request.id ? { ...entry, paused: request.paused } : entry))),
      request
    ),
    stop: async (request) => (stops.push(request), { results: request.ids.map((id) => ({ id, state: stopState })) }),
    focused: () => view,
    remember,
    now: () => clock,
  });
  const run = async (from, to, value, step = 5000) => {
    load = value;
    const out = [];
    for (clock = from; clock <= to; clock += step) out.push(await pauser.tick());
    clock -= step;
    return out.filter(Boolean);
  };
  return {
    pauser,
    calls,
    stops,
    failStops: () => (stopState = "failed"),
    settings,
    run,
    setList: (next) => (list = next),
    look: (chats) => (view = chats),
    at: (ms) => (clock = ms),
  };
}

test("the busiest process out of view is paused once the processor has averaged past the limit for 30 s", async () => {
  const { run, calls } = setup();
  await run(0, 20_000, 95);
  assert.deepEqual(calls, [], "not 30 s yet");
  await run(25_000, 35_000, 95);
  assert.deepEqual(calls, [{ id: "server:3000", paused: true }]);
});

test("a short spike never pauses anything", async () => {
  const { run, calls } = setup();
  await run(0, 25_000, 40);
  await run(30_000, 35_000, 100);
  await run(40_000, 65_000, 40);
  assert.deepEqual(calls, []);
});

test("one process is paused every 30 s while the processor stays high, and what is in view is skipped", async () => {
  const { run, calls, look } = setup();
  look(["p#2"]);
  await run(0, 70_000, 95);
  assert.deepEqual(calls, [{ id: "terminal:a", paused: true }], "the only one out of view, paused once");
});

test("a turn running, a process already paused and a quiet one are left alone", async () => {
  const { run, calls, setList } = setup();
  setList([item({ running: true }), item({ id: "b", paused: true }), item({ id: "c", cpu: 3 })]);
  await run(0, 40_000, 99);
  assert.deepEqual(calls, []);
});

test("what it paused resumes after 30 s well under the limit, and nothing else does", async () => {
  const { run, calls } = setup({ pauseCpu: 85 });
  await run(0, 25_000, 95);
  assert.deepEqual(calls, [{ id: "server:3000", paused: true }]);
  await run(30_000, 70_000, 80);
  assert.deepEqual(
    calls.filter((call) => call.paused === false),
    [],
    "between the limit and 10 under it, it stays paused",
  );
  const out = await run(75_000, 140_000, 50);
  assert.deepEqual(
    calls.filter((call) => call.paused === false),
    [{ id: "server:3000", paused: false }],
  );
  assert.deepEqual(
    out.find((entry) => entry.resumed),
    { resumed: ["server:3000"] },
  );
});

test("turning it off, or the Chat coming into view, resumes what it paused", async () => {
  const first = setup();
  await first.run(0, 35_000, 95);
  first.settings.autoPause = false;
  first.at(40_000);
  assert.deepEqual(await first.pauser.tick(), { resumed: ["server:3000"] });
  const second = setup();
  await second.run(0, 35_000, 95);
  second.look(["p#2"]);
  second.at(40_000);
  assert.deepEqual(await second.pauser.tick(), { resumed: ["server:3000"] });
  assert.deepEqual(second.calls.at(-1), { id: "server:3000", paused: false });
});

test("it remembers only what it paused, and what it hands back after a restart resumes when off; a hand pause is never handed back", async () => {
  const saved = [];
  const first = setup({ remember: (entries) => saved.push(entries) });
  await first.run(0, 35_000, 95);
  assert.deepEqual(saved.at(-1), [{ id: "server:3000", pids: [10] }]);
  const second = setup({ autoPause: false });
  second.setList([item({ id: "server:3000", kind: "server", chatId: "p#2", paused: true }), item({ id: "terminal:hand", paused: true })]);
  second.pauser.adopt(saved.at(-1));
  assert.deepEqual(await second.pauser.tick(), { resumed: ["server:3000"] });
  assert.deepEqual(second.calls, [{ id: "server:3000", paused: false }], "the Terminal paused by hand stays paused");
});

test("a process the person paused by hand is never resumed by it", async () => {
  const { run, calls, setList } = setup();
  setList([item({ paused: true })]);
  await run(0, 40_000, 40);
  await run(45_000, 120_000, 20);
  assert.deepEqual(calls, []);
});

test("with Stop chosen it closes the busiest one for good and never resumes anything", async () => {
  const { run, calls, stops, setList } = setup({ pauseAction: "stop" });
  const out = await run(0, 35_000, 95);
  assert.deepEqual(stops, [{ ids: ["server:3000"] }]);
  assert.deepEqual(calls, []);
  assert.deepEqual(
    out.find((entry) => entry.stopped),
    { stopped: ["server:3000"] },
  );
  setList([item({})]);
  await run(40_000, 200_000, 40);
  assert.deepEqual(calls, []);
});

test("a stop that fails reports nothing and is tried on the next pick", async () => {
  const { run, stops, failStops } = setup({ pauseAction: "stop" });
  failStops();
  const out = await run(0, 35_000, 95);
  assert.equal(stops.length, 1);
  assert.equal(out.filter((entry) => entry.stopped).length, 0);
});
