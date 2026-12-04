// Runs a Pi scenario through Node's PiSession (as SessionManager drives it) and prints what it emitted, how each
// start resolved and how each answer settled, for tests/pi_differential.rs to compare with the Rust adapter.
const fs = require("node:fs");
const path = require("node:path");

const AGENTS = path.join(__dirname, "..", "..", "..", "..", "packages", "core", "src", "agents");
const { PiSession } = require(path.join(AGENTS, "pi-session.cjs"));
const { piEnvironment } = require(path.join(AGENTS, "pi-profile.cjs"));
const { sessionInstructions } = require(path.join(AGENTS, "events.cjs"));
const { turnMode } = require(path.join(AGENTS, "permissions.cjs"));
const { withBrowserOwner } = require(path.join(AGENTS, "..", "browser-owner.cjs"));

const LOCAL = [{ name: "qwen3:8b", capabilities: ["tools", "thinking"], contextWindow: 65536 }];
const MODELS = [
  { id: "pi:ollama/qwen3:8b", name: "qwen3:8b", recommended: true, efforts: ["low", "medium", "high"], local: true },
  { id: "pi:openrouter/z-ai/glm-4.6", name: "GLM 4.6", recommended: false, efforts: [] },
];

async function waitUntil(check, what) {
  const deadline = Date.now() + 20_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function main() {
  if (process.argv[2] === "--instructions") {
    const hosted = sessionInstructions({ localModel: false, tldrEnabled: true });
    const local = sessionInstructions({ localModel: true, tldrEnabled: true });
    process.stdout.write(JSON.stringify({ hosted, local }));
    return;
  }
  const { setup, steps } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const record = { events: [], started: [], settled: [] };
  let recording = true;
  let session = null;
  const env = withBrowserOwner(setup.chatId, piEnvironment(setup.env, setup.profile));
  const make = (resumeId) =>
    new PiSession({
      cwd: setup.cwd,
      resumeId,
      command: setup.installed === false ? undefined : process.execPath,
      args: [setup.wrapper],
      env,
      emit: (event) => recording && record.events.push(JSON.parse(JSON.stringify(event))),
      syncModels: async () => ({ local: setup.ollama === false ? null : LOCAL, models: MODELS, hidden: new Set(["openai-codex"]) }),
      ...(setup.interruptGraceMs ? { interruptGraceMs: setup.interruptGraceMs } : {}),
    });
  const turn = (request) => ({
    prompt: request.prompt,
    images: [],
    model: request.model,
    permissionMode: turnMode(request.permissionMode),
    effort: request.effort,
  });
  const start = async (request) => {
    if (!session || session.closed) session = make(request.resumeId);
    try {
      return await session.startTurn(turn(request));
    } catch (error) {
      if (!error.sessionClosed) throw error;
      session = make(request.resumeId);
      return session.startTurn(turn(request));
    }
  };
  const count = (type) => record.events.filter((event) => event.type === type).length;
  for (const step of steps) {
    if (step.start) {
      start(step.start).then(
        (result) => record.started.push(result),
        (error) => record.started.push({ error: error.message }),
      );
    } else if (step.waitFor) {
      await waitUntil(() => count(step.waitFor.type) >= (step.waitFor.count ?? 1), step.waitFor.type);
    } else if (step.waitStarted) {
      await waitUntil(() => record.started.length >= step.waitStarted, "starts");
    } else if (step.permission) {
      const request = record.events.filter((event) => event.type === "permission-request").at(-1);
      record.settled.push(session.respondToPermission(request.requestId, step.permission));
    } else if (step.question) {
      record.settled.push(session.answerQuestion("question-1", null));
    } else if (step.interrupt) {
      void session.interrupt();
    } else if (step.close) {
      await session.close();
    }
  }
  recording = false;
  await session?.close();
  process.stdout.write(JSON.stringify(record));
}

main().then(
  () => process.exit(0),
  (error) => {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  },
);
