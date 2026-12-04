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
  let idleTimer = null;
  let closing = Promise.resolve();
  const env = withBrowserOwner(setup.chatId, piEnvironment(setup.env, setup.profile));
  const scheduleIdle = () => {
    clearTimeout(idleTimer);
    if (!setup.idleMs) return;
    const idle = session;
    idleTimer = setTimeout(() => {
      closing = closing.then(() => (session === idle ? idle.close() : undefined));
    }, setup.idleMs);
  };
  const forward = (owner, event) => {
    if (recording) record.events.push(JSON.parse(JSON.stringify(event)));
    if (owner !== session) return;
    if (event.type === "turn-started") clearTimeout(idleTimer);
    if (["turn-completed", "turn-cancelled", "turn-failed"].includes(event.type)) scheduleIdle();
  };
  const listModels = async () => {
    if (setup.listDelayMs) await new Promise((resolve) => setTimeout(resolve, setup.listDelayMs));
    return { local: setup.ollama === false ? null : LOCAL, models: MODELS, hidden: new Set(["openai-codex"]) };
  };
  const make = (resumeId) => {
    const made = new PiSession({
      cwd: setup.cwd,
      resumeId,
      command: setup.installed === false ? undefined : process.execPath,
      args: [setup.wrapper],
      env,
      emit: (event) => forward(made, event),
      syncModels: listModels,
      ...(setup.interruptGraceMs ? { interruptGraceMs: setup.interruptGraceMs } : {}),
    });
    return made;
  };
  const turn = (request) => ({
    prompt: request.prompt,
    images: [],
    model: request.model,
    permissionMode: turnMode(request.permissionMode),
    effort: request.effort,
    ...(request.guard ? { guard: request.guard } : {}),
  });
  const begin = async (request) => {
    clearTimeout(idleTimer);
    const result = await session.startTurn(turn(request));
    if (result?.cancelled && !session.turnActive) scheduleIdle();
    return result;
  };
  const start = async (request) => {
    if (setup.idleMs) await closing;
    if (!session || session.closed) session = make(request.resumeId);
    try {
      return await begin(request);
    } catch (error) {
      if (!error.sessionClosed) throw error;
      if (setup.idleMs) await closing;
      session = make(request.resumeId);
      return begin(request);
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
    } else if (step.sleep) {
      await new Promise((resolve) => setTimeout(resolve, step.sleep));
    }
  }
  recording = false;
  clearTimeout(idleTimer);
  await closing;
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
