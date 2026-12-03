const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { OpenCodeError } = require("./opencode-server.cjs");
const { OpenCodeSession, formAnswer } = require("./opencode-session.cjs");
const { isTerminal } = require("./events.cjs");
const { waitUntil } = require("./test-helpers.cjs");

const CATALOG = [
  { providerID: "opencode-go", id: "glm-5.3-flash", name: "GLM 5.3 Flash", variants: [{ id: "low" }, { id: "high" }], limit: { context: 200_000 } },
  { providerID: "opencode", id: "big-pickle", name: "Big Pickle", variants: [], limit: { context: 200_000 } },
];

// OpenCode's server as the session sees it: answers by route, records each call, and sends events on request.
class FakeServer extends EventEmitter {
  constructor(routes = {}) {
    super();
    this.calls = [];
    this.pid = 4242;
    this.routes = {
      "POST /api/session": () => ({ data: { id: "ses_new" } }),
      ...routes,
    };
  }
  async request(method, route, { body, query } = {}) {
    this.calls.push({ method, route, body, query });
    const answer = this.routes[`${method} ${route}`];
    if (typeof answer === "function") return answer(body);
    return answer ?? null;
  }
  send(type, data) {
    this.emit("event", { type, data });
  }
  sent(method, route) {
    return this.calls.filter((call) => call.method === method && call.route === route);
  }
}

function openCode(t, { routes, ...options } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-opencode-cwd-"));
  const server = new FakeServer(routes);
  const events = [];
  let released = 0;
  const session = new OpenCodeSession({
    cwd,
    command: "/usr/local/bin/opencode",
    env: { PATH: "/usr/bin", MILAGRE_BROWSER_OWNER: "token" },
    emit: (event) => events.push(event),
    lease: async () => ({ server, release: () => (released += 1) }),
    readCatalog: async () => CATALOG,
    interruptGraceMs: 50,
    wakeWaitMs: 50,
    ...options,
  });
  t.after(async () => {
    await session.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  return { session, server, events, cwd, released: () => released };
}

const ended = (events) => events.some(isTerminal);
const reply = (events) =>
  events
    .filter((event) => event.type === "text-delta")
    .map((event) => event.text)
    .join("");

async function started(server, events) {
  await waitUntil(() => events.some((event) => event.type === "turn-started"));
  await waitUntil(() => server.sent("POST", "/api/session/ses_new/prompt").length > 0);
}

test("a turn opens a session that asks before every change, then maps text and ends on OpenCode's run end", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "hi", model: "opencode:opencode-go/glm-5.3-flash", effort: "low", permissionMode: "ask" });
  await started(server, events);
  const [created] = server.sent("POST", "/api/session");
  assert.deepEqual(created.body.model, { providerID: "opencode-go", id: "glm-5.3-flash", variant: "low" });
  assert.deepEqual(created.body.permissions[0], { action: "*", resource: "*", effect: "ask" }, "every tool asks unless a later rule allows it");
  assert.ok(created.body.permissions.some((rule) => rule.action === "read" && rule.effect === "allow"));
  assert.equal(events.find((event) => event.type === "session-started")?.nativeId, "ses_new");
  assert.equal(server.sent("PUT", "/api/experimental/session/ses_new/instructions/entries/milagre").length, 1);
  const [environment] = server.sent("PUT", "/api/session/ses_new/environment");
  assert.equal(environment.body.variables.MILAGRE_BROWSER_OWNER, "token", "the Chat's browser token reaches its own shells");
  assert.equal(server.sent("POST", "/api/session/ses_new/prompt")[0].body.text, "hi");

  server.send("session.execution.started", { sessionID: "ses_new" });
  server.send("session.text.delta", { sessionID: "ses_other", delta: "someone else's" });
  server.send("session.text.delta", { sessionID: "ses_new", delta: "Hello" });
  server.send("session.step.ended", { sessionID: "ses_new", tokens: { input: 900, output: 100, cache: { read: 0, write: 0 } }, cost: 0.01 });
  server.send("session.execution.succeeded", { sessionID: "ses_new" });
  await waitUntil(() => ended(events));
  assert.equal(reply(events), "Hello");
  assert.deepEqual(
    events.find((event) => event.type === "context-usage"),
    { type: "context-usage", used: 1000, size: 200_000, cost: 0.01 },
  );
  assert.equal(events.at(-1).type, "turn-completed");
});

test("a shell call waits for the user in ask mode; allow answers once, deny rejects with a message so the model carries on", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "run it", permissionMode: "ask" });
  await started(server, events);
  server.send("session.tool.called", { sessionID: "ses_new", id: "call_1", name: "shell", input: { command: "rm -rf build" } });
  server.send("permission.asked", { sessionID: "ses_new", id: "per_1", action: "shell", resources: ["rm -rf build"], source: { id: "call_1" } });
  await waitUntil(() => events.some((event) => event.type === "permission-request"));
  const request = events.find((event) => event.type === "permission-request");
  assert.equal(request.command, "rm -rf build");
  session.respondToPermission(request.requestId, "allow");
  await waitUntil(() => server.sent("POST", "/api/session/ses_new/permission/per_1/reply").length === 1);
  assert.deepEqual(
    server.sent("POST", "/api/session/ses_new/permission/per_1/reply")[0].body,
    { decision: "once" },
    "never `always`, which OpenCode saves for the whole Project",
  );

  server.send("permission.asked", { sessionID: "ses_new", id: "per_2", action: "shell", resources: ["git push"], source: {} });
  await waitUntil(() => events.filter((event) => event.type === "permission-request").length === 2);
  session.respondToPermission(events.filter((event) => event.type === "permission-request")[1].requestId, "deny");
  await waitUntil(() => server.sent("POST", "/api/session/ses_new/permission/per_2/reply").length === 1);
  const denied = server.sent("POST", "/api/session/ses_new/permission/per_2/reply")[0].body;
  assert.equal(denied.decision, "reject");
  assert.ok(denied.message, "a bare reject would end OpenCode's run");
});

test("full mode allows without asking, and a stopped turn rejects what OpenCode asks next", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "go", permissionMode: "full" });
  await started(server, events);
  server.send("permission.asked", { sessionID: "ses_new", id: "per_1", action: "edit", resources: ["src/a.ts"], source: {} });
  await waitUntil(() => server.sent("POST", "/api/session/ses_new/permission/per_1/reply").length === 1);
  assert.equal(server.sent("POST", "/api/session/ses_new/permission/per_1/reply")[0].body.decision, "once");
  assert.ok(!events.some((event) => event.type === "permission-request"));

  await session.interrupt();
  assert.equal(server.sent("POST", "/api/session/ses_new/interrupt").length, 1);
  server.send("session.execution.interrupted", { sessionID: "ses_new", reason: "user" });
  await waitUntil(() => ended(events));
  assert.equal(events.at(-1).type, "turn-cancelled");
});

test("a background subagent keeps the turn open until its session ends and its parent wakes with the answer", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "delegate", permissionMode: "ask" });
  await started(server, events);
  server.send("session.execution.started", { sessionID: "ses_new" });
  server.send("session.tool.called", {
    sessionID: "ses_new",
    id: "call_1",
    name: "subagent",
    input: { description: "Read it", prompt: "Read README", agent: "general" },
  });
  server.send("session.created", { sessionID: "ses_child", parentID: "ses_new" });
  server.send("session.tool.success", {
    sessionID: "ses_new",
    id: "call_1",
    content: [{ type: "text", text: "started" }],
    metadata: { sessionID: "ses_child" },
  });
  server.send("session.execution.succeeded", { sessionID: "ses_new" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.ok(!ended(events), "the turn waits for the subagent");

  server.send("session.text.ended", { sessionID: "ses_child", text: "# test" });
  server.send("session.execution.succeeded", { sessionID: "ses_child" });
  await waitUntil(() => events.some((event) => event.type === "step-completed" && event.id === "call_1"));
  assert.equal(events.find((event) => event.type === "step-completed" && event.id === "call_1").detail, "# test");
  server.send("session.execution.started", { sessionID: "ses_new" });
  server.send("session.text.delta", { sessionID: "ses_new", delta: "It says # test" });
  server.send("session.execution.succeeded", { sessionID: "ses_new" });
  await waitUntil(() => ended(events));
  assert.equal(events.at(-1).type, "turn-completed");
  assert.equal(reply(events), "It says # test");
});

test("OpenCode's question form becomes a Milagre question, and the chosen label goes back as its value", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "ask me", permissionMode: "ask" });
  await started(server, events);
  const form = {
    id: "frm_1",
    sessionID: "ses_new",
    fields: [
      {
        key: "q0",
        type: "string",
        title: "Color",
        description: "Red or blue?",
        options: [
          { label: "Red", value: "red" },
          { label: "Blue", value: "blue" },
        ],
      },
    ],
  };
  server.send("form.created", { form });
  await waitUntil(() => events.some((event) => event.type === "question-request"));
  const question = events.find((event) => event.type === "question-request");
  assert.deepEqual(
    question.questions[0].options.map((option) => option.label),
    ["Red", "Blue"],
  );
  session.answerQuestion(question.requestId, { q0: ["Blue"] });
  await waitUntil(() => server.sent("POST", "/api/session/ses_new/form/frm_1/reply").length === 1);
  assert.deepEqual(server.sent("POST", "/api/session/ses_new/form/frm_1/reply")[0].body, { answer: { q0: "blue" } });
  assert.deepEqual(formAnswer([{ key: "k", type: "multiselect", options: [{ label: "A", value: "a" }] }], { k: ["A", "typed"] }), { k: ["a", "typed"] });
});

test("a Chat whose OpenCode session is gone starts fresh, and one that exists resumes with Milagre's rules", async (t) => {
  const missing = openCode(t, {
    resumeId: "ses_gone",
    routes: {
      "GET /api/session/ses_gone": () => {
        throw new OpenCodeError("not found", { status: 404 });
      },
    },
  });
  await missing.session.startTurn({ prompt: "hi", permissionMode: "ask" });
  await waitUntil(() => ended(missing.events));
  assert.deepEqual(
    missing.events.slice(-2).map((event) => event.type),
    ["session-reset", "turn-failed"],
  );

  const kept = openCode(t, {
    resumeId: "ses_old",
    routes: { "GET /api/session/ses_old": { data: { id: "ses_old", model: { providerID: "opencode", id: "big-pickle" } } } },
  });
  await kept.session.startTurn({ prompt: "again", permissionMode: "ask" });
  await waitUntil(() => kept.server.sent("POST", "/api/session/ses_old/prompt").length === 1);
  assert.equal(kept.server.sent("POST", "/api/session").length, 0);
  assert.equal(kept.server.sent("PATCH", "/api/session/ses_old").length, 1);
  assert.equal(kept.server.sent("POST", "/api/session/ses_old/model").length, 0, "the session keeps its model");
});

test("a Go limit fails the turn as a usage limit with its reset, and a sign-in error as a login", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "hi", permissionMode: "ask" });
  await started(server, events);
  server.send("session.execution.failed", {
    sessionID: "ses_new",
    error: { type: "provider.go-limit", message: "Go limit reached", response: { body: JSON.stringify({ resetsAt: 1_800_000_000_000 }) } },
  });
  await waitUntil(() => ended(events));
  const failed = events.at(-1);
  assert.equal(failed.type, "turn-failed");
  assert.deepEqual(failed.limit, { provider: "opencode", resetsAt: new Date(1_800_000_000_000).toISOString() });

  await session.startTurn({ prompt: "again", permissionMode: "ask" });
  await waitUntil(() => events.filter((event) => event.type === "turn-started").length === 2);
  server.send("session.execution.failed", { sessionID: "ses_new", error: { type: "provider.auth", message: "Unauthorized" } });
  await waitUntil(() => events.filter(isTerminal).length === 2);
  assert.equal(events.at(-1).login, true);
});

test("a model OpenCode doesn't list fails the turn before anything is sent", async (t) => {
  const { session, server, events } = openCode(t);
  await session.startTurn({ prompt: "hi", model: "opencode:opencode-go/retired", permissionMode: "ask" });
  await waitUntil(() => ended(events));
  assert.match(events.at(-1).message, /doesn't offer opencode-go\/retired/);
  assert.equal(server.sent("POST", "/api/session/ses_new/prompt").length, 0);
});

test("an advisor's OpenCode session may use only its read-only Milagre tools, and one handed a writing tool never starts", async (t) => {
  const linked = (tools) => ({ tools, url: async () => "http://127.0.0.1:9/mcp", toolsAvailable() {} });
  const { session, server, events } = openCode(t, { analysisOnly: true, linked: linked([{ name: "read_file", readOnly: true }]) });
  await session.startTurn({ prompt: "review this", permissionMode: "ask" });
  await started(server, events);
  const registered = server.calls.find((call) => call.method === "PUT" && call.route.startsWith("/api/experimental/mcp/milagre-"));
  const name = decodeURIComponent(registered.route.split("/").at(-1));
  assert.deepEqual(server.sent("POST", "/api/session")[0].body.permissions, [
    { action: "*", resource: "*", effect: "deny" },
    { action: `${name}_*`, resource: "*", effect: "allow" },
  ]);

  const writer = openCode(t, { analysisOnly: true, linked: linked([{ name: "delegate", readOnly: false }]) });
  await writer.session.startTurn({ prompt: "review this", permissionMode: "ask" });
  await waitUntil(() => ended(writer.events));
  assert.match(writer.events.at(-1).message, /only read-only host tools/);
  assert.equal(writer.server.sent("POST", "/api/session").length, 0);
});

test("a start that timed out while Milagre's tools load stays out of the retry's server", async (t) => {
  let release;
  let asked = 0;
  const url = () => {
    asked += 1;
    if (asked > 1) return Promise.resolve("http://127.0.0.1:9/mcp");
    return new Promise((resolve) => (release = () => resolve("http://127.0.0.1:8/old")));
  };
  const { session, server, events } = openCode(t, { linked: { tools: [], url, toolsAvailable() {} } });
  session.startLimits = { slowMs: 20, limitMs: 100 };
  await session.startTurn({ prompt: "hi", permissionMode: "ask" });
  await waitUntil(() => ended(events));
  assert.match(events.at(-1).message, /^OpenCode didn't start within /);
  events.length = 0;
  await session.startTurn({ prompt: "again", permissionMode: "ask" });
  await started(server, events);
  const milagre = session.milagre;
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.milagre, milagre);
  assert.equal(server.sent("POST", "/api/session").length, 1);
  assert.equal(server.calls.filter((call) => call.method === "PUT" && call.body?.config?.url === "http://127.0.0.1:8/old").length, 0);
});
