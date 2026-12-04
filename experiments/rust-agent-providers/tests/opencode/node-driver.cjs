// Runs one scenario through Node's real OpenCodeSession against the scripted fake and prints what it did, for
// tests/opencode_differential.rs: `node node-driver.cjs <scenario.json>`.
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

const root = path.resolve(__dirname, "../../../..");
const sharedRoot = path.join(root, "packages/shared");
const sharedExports = JSON.parse(fs.readFileSync(path.join(sharedRoot, "package.json"), "utf8")).exports;
const resolve = Module._resolveFilename;
// This worktree's @milagre/shared, not the one a parent checkout's node_modules links to.
Module._resolveFilename = function (request, ...rest) {
  if (request === "@milagre/shared" || request.startsWith("@milagre/shared/")) {
    const entry = sharedExports[`.${request.slice("@milagre/shared".length)}`];
    const target = typeof entry === "string" ? entry : (entry?.require ?? entry?.default);
    if (target) return path.join(sharedRoot, target);
  }
  return resolve.call(this, request, ...rest);
};

const agents = path.join(root, "packages/core/src/agents");
const { OpenCodeSession } = require(path.join(agents, "opencode-session.cjs"));
const { stopOpenCodeServers } = require(path.join(agents, "opencode-server.cjs"));
const { sessionInstructions } = require(path.join(agents, "events.cjs"));

const scenario = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const events = [];
const started = [];
const answers = [];
let session = null;
let instructions = null;

const WAIT_MS = 20_000;

async function until(check, what) {
  const deadline = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const ofType = (type) => events.filter((event) => event.type === type);
const nthRequest = (type, nth) => ofType(type)[nth - 1]?.requestId;

async function run() {
  for (const step of scenario.steps) {
    if (step.do === "start") {
      const request = { chatId: scenario.chatId, cwd: scenario.cwd, ...step.request };
      if (!session) {
        session = new OpenCodeSession({
          cwd: request.cwd,
          resumeId: request.resumeId,
          command: scenario.command,
          env: scenario.env,
          emit: (event) => events.push(event),
          workspaceRoots: request.workspaceRoots,
          readOnlyRoots: request.readOnlyRoots,
          ...(scenario.interruptGraceMs ? { interruptGraceMs: scenario.interruptGraceMs } : {}),
        });
        instructions = sessionInstructions(session);
      }
      session.startTurn(request).then(
        (result) => started.push({ turn: step.turn, result }),
        (error) => started.push({ turn: step.turn, error: error.message }),
      );
    } else if (step.do === "wait") {
      await until(() => ofType(step.type).length >= (step.count ?? 1), `${step.count ?? 1} × ${step.type}`);
    } else if (step.do === "settled") {
      await until(() => started.some((entry) => entry.turn === step.turn), `turn ${step.turn} to settle`);
    } else if (step.do === "permission") {
      await until(() => nthRequest("permission-request", step.nth ?? 1), "the permission request");
      const accepted = session.respondToPermission(nthRequest("permission-request", step.nth ?? 1), step.decision);
      answers.push({ answer: step.answer, accepted });
    } else if (step.do === "question") {
      await until(() => nthRequest("question-request", step.nth ?? 1), "the question request");
      const accepted = session.answerQuestion(nthRequest("question-request", step.nth ?? 1), step.answers);
      answers.push({ answer: step.answer, accepted });
    } else if (step.do === "interrupt") {
      void session.interrupt();
    } else if (step.do === "close") {
      await session.close();
    } else throw new Error(`Unknown step ${step.do}`);
  }
}

run()
  .then(async () => {
    await stopOpenCodeServers();
    process.stdout.write(`${JSON.stringify({ instructions, events, started, answers })}\n`);
    process.exit(0);
  })
  .catch(async (error) => {
    await stopOpenCodeServers().catch(() => {});
    process.stderr.write(`${error.stack}\nEvents: ${JSON.stringify(events)}\n`);
    process.exit(1);
  });
