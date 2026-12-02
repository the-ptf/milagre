const assert = require("node:assert/strict");
const test = require("node:test");
const { collectConsumers, idleItems, parseRows } = require("./computer-consumers.cjs");

const MIN = 60_000;
const PS = [
  "    1     0     1 100.0 Ss /sbin/launchd",
  "  100     1   100 0.5 S /Applications/Milagre.app/Contents/MacOS/Milagre",
  "  102   100   100 1.0 S node daemon serve",
  "  103   102   103 20.0 S /bin/claude",
  "  104   103   104 5.0 S node vite",
  "  105   104   104 2.0 S esbuild",
  "  110   102   110 3.0 S /Applications/Chrome.app/Chrome --remote-debugging-port=0",
  "  111   110   110 1.0 S Chrome Helper",
  "  120   102   120 0.1 Ss -zsh",
  "  121   120   121 40.0 T sleep 1000",
  "  130   102   130 9.0 S /bin/claude",
].map((line, index) => (index === 0 ? line : line.replace(/^(\s*\d+\s+\d+\s+\d+\s+)/, `$1${1000 + index} `)));

const rows = parseRows(PS.join("\n"));
const base = {
  rows,
  roots: new Map([
    ["a", { pid: 103 }],
    ["b", { pid: 130 }],
  ]),
  ports: { a: [{ port: 5181, pid: 104, command: "node" }] },
  browsers: [{ chatId: "a", pid: 110 }],
  shells: new Map([["a", [120]]]),
  selfRoots: [100],
  now: 100 * MIN,
  since: 0,
};
const byId = (items) => Object.fromEntries(items.map((item) => [item.id, item]));

test("each process belongs to one owner: server, browser and Terminal are split off the agent", () => {
  const items = byId(collectConsumers(base));
  assert.deepEqual(items["server:a:104"].pids.sort(), [104, 105]);
  assert.equal(items["server:a:104"].port, 5181);
  assert.deepEqual(items["browser:a:110"].pids.sort(), [110, 111]);
  assert.deepEqual(items["terminal:a:120"].pids.sort(), [120, 121]);
  assert.deepEqual(items["agent:a"].pids, [103]);
  assert.deepEqual(items.app.pids.sort(), [100, 102]);
  assert.equal(items["terminal:a:120"].paused, false, "the shell runs; only its child is stopped");
  assert.equal(items["agent:a"].bytes, rows.find((r) => r.pid === 103).rss);
});

test("a Chat with a turn running, in view, or recently active is never idle; Milagre itself never is", () => {
  const items = (extra) => byId(collectConsumers({ ...base, ...extra }));
  assert.equal(items({}).app.idle, false);
  assert.equal(items({})["agent:a"].idle, true, "quiet for 100 minutes since the host started");
  assert.equal(items({ busy: new Set(["a"]) })["agent:a"].running, true);
  assert.equal(items({ busy: new Set(["a"]) })["browser:a:110"].idle, false);
  assert.equal(items({ focused: new Set(["a"]) })["agent:a"].idle, false);
  assert.equal(items({ activeAt: new Map([["a", 90 * MIN]]) })["agent:a"].idle, false, "10 minutes of quiet is under 30");
  assert.equal(items({ activeAt: new Map([["a", 90 * MIN]]), idleMs: 5 * MIN })["agent:a"].idle, true);
});

test("a Chat unseen since the host started counts from the start, so a restart doesn't make everything idle", () => {
  const items = byId(collectConsumers({ ...base, since: 99 * MIN }));
  assert.equal(items["agent:a"].idle, false);
});

test("idle items come cheapest first: browsers, servers, Terminals, agents", () => {
  assert.deepEqual(
    idleItems(collectConsumers(base)).map((item) => item.kind),
    ["browser", "server", "terminal", "agent", "agent"],
  );
});

test("a server whose process group is the agent's own is not taken with the group", () => {
  const same = parseRows(
    ["  100 1 100 1 0.0 S milagre", "  103 100 103 1 0.0 S claude", "  104 103 103 1 0.0 S vite", "  105 103 103 1 0.0 S helper"].join("\n"),
  );
  const items = byId(
    collectConsumers({
      ...base,
      rows: same,
      roots: new Map([["a", { pid: 103 }]]),
      ports: { a: [{ port: 1, pid: 104, command: "vite" }] },
      browsers: [],
      shells: new Map(),
    }),
  );
  assert.deepEqual(items["server:a:104"].pids, [104]);
  assert.deepEqual(items["agent:a"].pids.sort(), [103, 105]);
});

test("a server is restartable only when its command line has no quotes or shell characters", () => {
  const server = (args) =>
    collectConsumers({
      rows: parseRows(["  100 1 100 1 0.0 S milagre", "  103 100 103 1 0.0 S claude", `  104 103 104 1 0.0 S ${args}`].join("\n")),
      roots: new Map([["a", { pid: 103 }]]),
      ports: { a: [{ port: 1, pid: 104, command: "node" }] },
      now: 0,
    }).find((item) => item.kind === "server");
  assert.equal(server("node /work/web/server.js --port 3000").restartable, true);
  assert.equal(server(`node -e require('http').createServer()`).restartable, false);
  assert.equal(server("node server.js; rm -rf ~").restartable, false);
});

test("a process several Chats share, like one OpenCode server, belongs to none of them", () => {
  const items = byId(
    collectConsumers({
      ...base,
      roots: new Map([
        ["a", { pid: 103 }],
        ["b", { pid: 103 }],
      ]),
      ports: { a: [{ port: 5181, pid: 104, command: "node" }], b: [{ port: 5181, pid: 104, command: "node" }] },
    }),
  );
  assert.equal(items["server:a:104"], undefined);
  assert.equal(items["server:b:104"], undefined);
  assert.equal(items["agent:a"], undefined);
  assert.ok(items.app.pids.includes(103) && items.app.pids.includes(104), "the shared server stays with Milagre, which is never stopped");
});
