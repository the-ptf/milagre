const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { OpenCodeError } = require("./opencode-server.cjs");
const { helperModel, openCodeTextModel } = require("./opencode-text.cjs");

const GO = { providerID: "opencode-go", id: "glm-5.3-flash", variants: [{ id: "low" }, { id: "high" }] };
const PICKLE = { providerID: "opencode", id: "big-pickle", variants: [] };

function fakeServer(routes) {
  const server = new EventEmitter();
  server.calls = [];
  server.request = async (method, route, options = {}) => {
    server.calls.push({ method, route, ...options });
    return routes[`${method} ${route}`]?.(options, server) ?? null;
  };
  return server;
}

const textModel = (server, catalog) =>
  openCodeTextModel({
    getCommand: async () => "/usr/local/bin/opencode",
    outputSchema: { type: "object" },
    lease: async () => ({ server, release() {} }),
    readCatalog: async () => catalog,
  });

test("helper text runs on a Go Flash model at its lowest effort, else on Big Pickle", () => {
  assert.deepEqual(helperModel([PICKLE, GO]), { providerID: "opencode-go", id: "glm-5.3-flash", variant: "low" });
  assert.deepEqual(helperModel([PICKLE]), { providerID: "opencode", id: "big-pickle" });
  assert.equal(helperModel([{ providerID: "anthropic", id: "claude-haiku", variants: [] }]), null, "never a provider outside Go and Zen");
});

test("with Go, helper text is one generate call with the system prompt and schema", async () => {
  const server = fakeServer({ "POST /api/experimental/generate/text": () => ({ data: { text: '{"title":"Fix"}' } }) });
  assert.equal(await textModel(server, [GO])({ system: "Title it.", prompt: "fix login" }), '{"title":"Fix"}');
  const [call] = server.calls;
  assert.match(call.body.prompt, /^Title it\.[\s\S]*JSON schema[\s\S]*fix login$/);
  assert.deepEqual(call.query, { "location[directory]": call.query["location[directory]"] });
});

test("without Go, or when generate refuses, a throwaway session with no tools answers and is deleted", async () => {
  const server = fakeServer({
    "POST /api/experimental/generate/text": () => {
      throw new OpenCodeError("refused", { status: 502 });
    },
    "POST /api/session": () => ({ data: { id: "ses_tmp" } }),
    "POST /api/session/ses_tmp/prompt": (_options, self) => {
      setImmediate(() => {
        self.emit("event", { type: "session.text.delta", data: { sessionID: "ses_tmp", delta: '{"title":' } });
        self.emit("event", { type: "session.text.delta", data: { sessionID: "ses_tmp", delta: '"Fix"}' } });
        self.emit("event", { type: "session.execution.succeeded", data: { sessionID: "ses_tmp" } });
      });
    },
  });
  assert.equal(await textModel(server, [GO])({ system: "Title it.", prompt: "fix login" }), '{"title":"Fix"}');
  const created = server.calls.find((call) => call.method === "POST" && call.route === "/api/session");
  assert.deepEqual(created.body.permissions, [{ action: "*", resource: "*", effect: "deny" }]);
  assert.ok(server.calls.some((call) => call.method === "DELETE" && call.route === "/api/session/ses_tmp"));
  assert.equal(server.listenerCount("event"), 0);
});
