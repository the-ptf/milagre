#!/usr/bin/env node
// Plays a differential scenario (argv[2], JSON) against the real Node AcpSession with the agent's real config and
// prints what it recorded: every emitted event, what startTurn resolved or rejected with, and each answer's result.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const root = path.resolve(__dirname, "../../../..");
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  const shared = /^@milagre\/shared\/(.+)$/.exec(request);
  if (shared) return path.join(root, "packages/shared/src", `${shared[1]}.mjs`);
  return resolveFilename.call(this, request, ...rest);
};

const scenario = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const agents = path.join(root, "packages/core/src/agents");
require(path.join(agents, "events.cjs")).sessionInstructions = () => scenario.instructions;
const { AcpSession } = require(path.join(agents, "acp-session.cjs"));

const configs = {
  antigravity: () => ({ ...require(path.join(agents, "antigravity-acp.cjs")).antigravityAcp, tempRoot: scenario.tempRoot }),
  kiro: () => require(path.join(agents, "kiro-acp.cjs")).kiroAcp,
  grok: () => require(path.join(agents, "grok-acp.cjs")).grokAcp,
};

const records = [];
const starts = [];
let idleTimer = null;
let closing = Promise.resolve();

// SessionManager's idle close, when the scenario sets idleMs.
function scheduleIdle() {
  clearTimeout(idleTimer);
  if (!scenario.idleMs) return;
  const idle = session;
  idleTimer = setTimeout(() => {
    closing = closing.then(() => (session === idle ? idle.close() : undefined));
  }, scenario.idleMs);
}

function make() {
  const made = new AcpSession({
    cwd: scenario.cwd,
    resumeId: scenario.resumeId ?? undefined,
    command: scenario.command,
    args: scenario.args,
    env: scenario.env,
    emit: (event) => {
      records.push({ event: JSON.parse(JSON.stringify(event)) });
      if (made !== session) return;
      if (event.type === "turn-started") clearTimeout(idleTimer);
      if (["turn-completed", "turn-cancelled", "turn-failed"].includes(event.type)) scheduleIdle();
    },
    workspaceRoots: scenario.workspaceRoots ?? undefined,
    readOnlyRoots: scenario.readOnlyRoots ?? [],
    clientVersion: "0.0.0",
    interruptGraceMs: scenario.graceMs,
    config: configs[scenario.provider](),
  });
  return made;
}

let session = make();

async function begin(request) {
  clearTimeout(idleTimer);
  const result = await session.startTurn(request);
  if (result?.cancelled && !session.turnActive) scheduleIdle();
  return result;
}

// SessionManager.startTurn: a closed session is replaced, and a start it refused as closed is retried once.
async function startTurn(request) {
  if (!scenario.idleMs) return session.startTurn(request);
  await closing;
  if (session.closed) session = make();
  try {
    return await begin(request);
  } catch (error) {
    if (!error.sessionClosed) throw error;
    await closing;
    session = make();
    return begin(request);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const count = (type) => records.filter((record) => (type === "started" ? record.started : record.event?.type === type)).length;
const latest = (type) => [...records].reverse().find((record) => record.event?.type === type)?.event;

async function until(predicate, what) {
  const deadline = Date.now() + 20_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(records)}`);
    await sleep(5);
  }
}

async function main() {
  for (const step of scenario.steps) {
    if (step.start) {
      const started = startTurn(step.start).then(
        (started) => records.push({ started }),
        (error) => records.push({ startFailed: error.message }),
      );
      starts.push(started);
    } else if (step.waitFor) {
      await until(() => count(step.waitFor.type) >= (step.waitFor.count ?? 1), step.waitFor.type);
    } else if (step.permission) {
      records.push({ answered: session.respondToPermission(latest("permission-request").requestId, step.permission) });
    } else if ("answer" in step) {
      records.push({ answered: session.answerQuestion(latest("question-request").requestId, step.answer) });
    } else if (step.interrupt) {
      await session.interrupt();
    } else if (step.sleep) {
      await sleep(step.sleep);
    } else if (step.released) {
      await until(() => session.closed, "the idle close");
      await closing;
    }
  }
  clearTimeout(idleTimer);
  await closing;
  await session.close();
  await until(() => !session.rpc || session.rpc.exited, "the agent to exit");
  await Promise.all(starts);
  process.stdout.write(JSON.stringify(records));
}

main().then(
  () => process.exit(0),
  (error) => {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  },
);
