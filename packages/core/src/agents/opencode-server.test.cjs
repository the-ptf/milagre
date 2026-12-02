const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { OpenCodeError, OpenCodeServer, leaseOpenCodeServer } = require("./opencode-server.cjs");
const { waitUntil } = require("./test-helpers.cjs");

const FAKE = path.join(__dirname, "fixtures", "fake-opencode-server.cjs");
const spawnFake = (_file, args, options) => spawn(process.execPath, [FAKE, ...args], options);

function start(t, env = {}) {
  const server = new OpenCodeServer({ command: "opencode", env: { ...process.env, OPENCODE_SERVER_PASSWORD: "legacy", ...env }, spawnImpl: spawnFake });
  t.after(() => server.stop());
  return server;
}

test("the server starts on its printed URL, signs every call with its own password and reads OpenCode's errors", async (t) => {
  const server = start(t);
  await server.start();
  assert.equal(server.version, "2.4.3");
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const info = await server.request("GET", "/api/info");
  assert.equal(info.env, "milagre", "the server knows Milagre is its client");
  await assert.rejects(server.request("GET", "/api/missing"), (error) => error instanceof OpenCodeError && error.status === 404 && error.tag === "NotFound");
});

test("events reach listeners, and a dropped stream reconnects and says so", async (t) => {
  const server = start(t);
  await server.start();
  const events = [];
  let reconnected = 0;
  server.on("event", (event) => events.push(event));
  server.on("reconnected", () => (reconnected += 1));
  await server.request("POST", "/api/emit", { body: { type: "session.text.delta", data: { sessionID: "ses_1", delta: "hi" } } });
  await waitUntil(() => events.length === 1);
  assert.deepEqual(events[0], { type: "session.text.delta", data: { sessionID: "ses_1", delta: "hi" } });
  await server.request("GET", "/api/drop");
  await waitUntil(() => reconnected === 1);
});

test("stopping the server ends the process, and later calls fail with its exit", async (t) => {
  const server = start(t);
  await server.start();
  const exited = new Promise((resolve) => server.once("exit", resolve));
  await server.stop();
  await exited;
  assert.equal(server.pid, null);
  await assert.rejects(server.request("GET", "/api/info"), (error) => error.exited === true);
});

class FakeServer extends EventEmitter {
  constructor() {
    super();
    this.exited = false;
    this.stopped = 0;
  }
  async start() {}
  async stop() {
    this.stopped += 1;
  }
}

test("leases share one server per profile and stop it once nobody has used it for the idle time", async () => {
  const created = [];
  const create = () => {
    const server = new FakeServer();
    created.push(server);
    return server;
  };
  const env = { HOME: "/tmp/opencode-lease-a" };
  const first = await leaseOpenCodeServer({ command: "opencode", env, create, idleMs: 20 });
  const second = await leaseOpenCodeServer({ command: "opencode", env, create, idleMs: 20 });
  const other = await leaseOpenCodeServer({ command: "opencode", env: { HOME: "/tmp/opencode-lease-b" }, create, idleMs: 20 });
  assert.equal(first.server, second.server);
  assert.notEqual(first.server, other.server);
  first.release();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(first.server.stopped, 0, "a server still leased keeps running");
  second.release();
  other.release();
  await waitUntil(() => first.server.stopped === 1 && other.server.stopped === 1);
  const again = await leaseOpenCodeServer({ command: "opencode", env, create, idleMs: 20 });
  assert.notEqual(again.server, first.server, "the next lease starts a new server");
  again.release();
  assert.equal(created.length, 3);
});
