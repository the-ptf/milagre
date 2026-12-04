#!/usr/bin/env node
// A scripted `opencode serve --stdio` for the OpenCode differential test: the readiness line, Basic auth, the session
// API Milagre calls, and one scenario per prompt (its first word). Every request but the event stream is appended to
// FAKE_OPENCODE_LOG as one JSON line, so both adapters' calls can be compared.
const fs = require("node:fs");
const http = require("node:http");

const expected = `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`, "utf8").toString("base64")}`;
const log = (entry) => fs.appendFileSync(process.env.FAKE_OPENCODE_LOG, `${JSON.stringify(entry)}\n`);
const streams = new Set();
const waiters = new Map();
const sessions = new Map([["ses_saved", { model: { providerID: "opencode", id: "big-pickle" } }]]);
let count = 0;

log({
  method: "START",
  args: process.argv.slice(2),
  cwd: process.cwd(),
  client: process.env.OPENCODE_CLIENT ?? null,
  autoupdate: process.env.OPENCODE_DISABLE_AUTOUPDATE ?? null,
  owner: process.env.MILAGRE_BROWSER_OWNER ?? null,
  serverPassword: process.env.OPENCODE_SERVER_PASSWORD ?? null,
});

const CATALOG = [
  { providerID: "opencode-go", id: "glm-5.3", name: "GLM 5.3", limit: { context: 200000 }, variants: [{ id: "low" }, { id: "high" }] },
  { providerID: "opencode", id: "big-pickle", name: "Big Pickle", limit: { context: 100000 }, variants: [] },
  { providerID: "anthropic", id: "claude-x", name: "Claude X", limit: { context: 300000 } },
];

const emit = (type, data) => {
  const frame = `data: ${JSON.stringify({ type, data })}\n\n`;
  for (const stream of streams) stream.write(frame);
};
const pause = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = (key) => new Promise((resolve) => waiters.set(key, resolve));
const wake = (key, value) => {
  const resolve = waiters.get(key);
  waiters.delete(key);
  resolve?.(value);
};

async function steps(sessionID, list) {
  for (const [type, data] of list) {
    await pause();
    emit(type, { sessionID, ...data });
  }
}

const TOKENS = { input: 1200, output: 80, reasoning: 0, cache: { read: 300, write: 0 } };

async function permission(sessionID, id, command) {
  await steps(sessionID, [
    ["session.tool.input.started", { id, name: "bash" }],
    ["session.tool.called", { id, name: "bash", input: { command, description: "Remove the build" } }],
    ["permission.asked", { id: `per_${id}`, action: "shell", resources: [command], source: { id } }],
  ]);
  const reply = await waitFor(`permission:per_${id}`);
  if (reply.decision === "once") await steps(sessionID, [["session.tool.success", { id, content: [{ type: "text", text: "removed" }] }]]);
  else await steps(sessionID, [["session.tool.failed", { id, error: { message: reply.message } }]]);
  return reply.decision;
}

const scenarios = {
  async plain(sessionID, text) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.step.started", {}],
      ["session.text.delta", { delta: "Hello" }],
      ["session.text.delta", { delta: ` from ${text}` }],
      ["session.text.ended", { text: `Hello from ${text}` }],
      ["session.step.ended", { tokens: TOKENS, cost: 0.0125 }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async tools(sessionID) {
    const directory = sessions.get(sessionID)?.directory ?? "/";
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.step.started", {}],
      ["session.reasoning.started", {}],
      ["session.reasoning.delta", { delta: "Let me look" }],
      ["session.reasoning.delta", { delta: " at the file." }],
      ["session.reasoning.ended", { text: "Let me look at the file." }],
      ["session.tool.input.started", { id: "call_read", name: "read" }],
      ["session.tool.called", { id: "call_read", name: "read", input: { filePath: `${directory}/notes.txt` } }],
      ["session.tool.success", { id: "call_read", content: [{ type: "text", text: "line one\nline two" }] }],
      ["session.tool.called", { id: "call_grep", name: "grep", input: { pattern: "two", path: directory } }],
      ["session.tool.failed", { id: "call_grep", error: { message: "grep failed" } }],
      ["session.step.ended", { tokens: TOKENS, cost: 0 }],
      ["session.step.started", {}],
      ["session.text.delta", { delta: "The file has two lines." }],
      ["session.tool.called", { id: "call_list", name: "list", input: { path: "src" } }],
      ["session.step.ended", { tokens: { ...TOKENS, output: 120 }, cost: 0.002 }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async permission(sessionID) {
    await steps(sessionID, [["session.execution.started", {}]]);
    await permission(sessionID, "call_p1", "rm -rf build");
    await permission(sessionID, "call_p2", "rm -rf build");
    await steps(sessionID, [
      ["session.text.delta", { delta: "Cleaned up." }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async question(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.tool.called", { id: "call_q", name: "question", input: {} }],
      [
        "form.created",
        {
          form: {
            id: "frm_1",
            sessionID,
            fields: [
              { key: "color", type: "string", title: "Color", description: "Pick a color", options: [{ label: "Red", value: "red" }, { label: "Blue", value: "blue", description: "Calm" }] },
              { key: "extras", type: "multiselect", title: "Extras", options: [{ label: "Sprinkles", value: "s" }], custom: true },
            ],
          },
        },
      ],
    ]);
    const answer = await waitFor("form:frm_1");
    await steps(sessionID, [
      answer.reply ? ["session.tool.success", { id: "call_q", content: [{ type: "text", text: "answered" }] }] : ["session.tool.failed", { id: "call_q", error: { message: answer.deleted } }],
      ["session.text.delta", { delta: answer.reply ? `You picked ${answer.reply.answer.color}.` : "No answer." }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async interrupt(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.text.delta", { delta: "Working" }],
      ["session.tool.called", { id: "call_slow", name: "bash", input: { command: "sleep 100" } }],
      ["permission.asked", { id: "per_slow", action: "shell", resources: ["sleep 100"], source: { id: "call_slow" } }],
    ]);
    await waitFor(`interrupt:${sessionID}`);
    await steps(sessionID, [["session.execution.interrupted", {}]]);
  },
  async steer(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.text.delta", { delta: "Working on it." }],
    ]);
    const text = await waitFor(`steer:${sessionID}`);
    await steps(sessionID, [
      ["session.step.started", {}],
      ["session.text.delta", { delta: `Also: ${text}` }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async subagent(sessionID) {
    const child = `${sessionID}_child`;
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.tool.called", { id: "call_task", name: "task", input: { description: "Look around", prompt: "Find the notes", subagent_type: "explore" } }],
      ["session.created", { sessionID: child, parentID: sessionID }],
      ["session.tool.success", { id: "call_task", metadata: { sessionID: child }, content: [{ type: "text", text: `sessionID: ${child}` }] }],
      ["session.execution.succeeded", {}],
    ]);
    await steps(child, [
      ["session.execution.started", {}],
      ["session.text.delta", { delta: "Found" }],
      ["session.text.ended", { text: "Found the notes in notes.txt" }],
      ["session.execution.succeeded", {}],
    ]);
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.text.delta", { delta: "The subagent found them." }],
      ["session.execution.succeeded", {}],
    ]);
  },
  async crash(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.text.delta", { delta: "About to crash" }],
    ]);
    await pause(50);
    process.stderr.write("opencode starting\nfatal: out of memory\n");
    process.exit(3);
  },
  async limit(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.step.ended", { tokens: TOKENS, cost: 0 }],
      [
        "session.execution.failed",
        { error: { type: "provider.go-limit", message: "You've used this window of OpenCode Go.", response: { body: JSON.stringify({ resetsAt: 1900000000 }) } } },
      ],
    ]);
  },
  async login(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.execution.failed", { error: { type: "provider.auth", message: "Unauthorized" } }],
    ]);
  },
  async failed(sessionID) {
    await steps(sessionID, [
      ["session.execution.started", {}],
      ["session.execution.failed", { error: { message: "<none>", response: { body: JSON.stringify({ error: { message: "Model overloaded" } }) } } }],
    ]);
  },
};

const json = (response, status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

const server = http.createServer((request, response) => {
  if (request.headers.authorization !== expected) return json(response, 401, { _tag: "Unauthorized", message: "Unauthorized" });
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname === "/api/event") {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ type: "server.connected", data: {} })}\n\n`);
    streams.add(response);
    request.on("close", () => streams.delete(response));
    return;
  }
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    const query = Object.fromEntries(url.searchParams);
    log({ method: request.method, path: url.pathname, query, body });
    route(request.method, url.pathname.split("/").slice(1), query, body, response);
  });
});

function route(method, parts, query, body, response) {
  const [, area, id, what, sub, action] = parts;
  if (area === "info") return json(response, 200, { version: "2.4.3" });
  if (area === "model") return json(response, 200, { data: CATALOG });
  if (area === "provider") return json(response, 200, { data: [{ id: "opencode-go", activation: "enabled" }] });
  if (area === "experimental") return json(response, 200, {});
  if (area !== "session") return json(response, 404, { _tag: "NotFound", message: `No route ${parts.join("/")}` });
  if (method === "POST" && !id) {
    const created = `ses_${++count}`;
    sessions.set(created, { model: body?.model ?? null, directory: body?.location?.directory });
    return json(response, 200, { data: { id: created } });
  }
  if (id === "active") return json(response, 200, { data: {} });
  const session = sessions.get(id);
  if (!session) return json(response, 404, { _tag: "NotFound", message: `Session ${id} not found` });
  if (!what && method === "GET") return json(response, 200, { data: { id, model: session.model ? { ...session.model, variant: "default" } : null } });
  if (!what && method === "PATCH") return json(response, 200, { data: { id } });
  if (what === "model") {
    session.model = body.model;
    return json(response, 200, {});
  }
  if (what === "environment") return json(response, 200, {});
  if (what === "interrupt") {
    wake(`interrupt:${id}`);
    return json(response, 200, {});
  }
  if (what === "permission" && action === "reply") {
    wake(`permission:${sub}`, body);
    return json(response, 200, {});
  }
  if (what === "form" && action === "reply") {
    wake(`form:${sub}`, { reply: body });
    return json(response, 200, {});
  }
  if (what === "form" && method === "DELETE") {
    wake(`form:${sub}`, { deleted: query.message });
    return json(response, 200, {});
  }
  if (what === "compact") {
    json(response, 200, {});
    void steps(id, [
      ["session.compaction.started", {}],
      ["session.compaction.ended", { reason: "manual" }],
    ]);
    return;
  }
  if (what === "prompt") {
    json(response, 200, {});
    if (body.delivery === "steer") return wake(`steer:${id}`, body.text);
    const [word, ...rest] = String(body.text).split(" ");
    void (scenarios[word] ?? scenarios.plain)(id, rest.join(" ") || word);
    return;
  }
  return json(response, 404, { _tag: "NotFound", message: `No route ${parts.join("/")}` });
}

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` })}\n`);
});

process.stdin.resume();
if (process.env.FAKE_OPENCODE_STUBBORN) process.on("SIGTERM", () => {});
else process.stdin.on("end", () => process.exit(0));
