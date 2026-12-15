const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { until } = require("../orchestrator/service-test-helpers.cjs");
const test = require("node:test");
const { createScoutInvestigator, wireScout } = require("./scout-wiring.cjs");
const { createOrchestratorStore } = require("../orchestrator/store.cjs");

const group = (provider, state = "ready") => ({ provider, installed: true, selectedId: "default", accounts: [{ id: "default", state }] });

function setup({ providers = [group("claude"), group("codex")], problem = {}, script, timeoutMs, piModels } = {}) {
  const log = { created: [], started: [], interrupted: 0, closed: 0 };
  const agents = {
    createSession(provider, options) {
      log.created.push({ provider, options });
      return {
        startTurn: async (turn) => {
          log.started.push(turn);
          return script({ emit: options.emit, options });
        },
        interrupt: async () => void (log.interrupted += 1),
        close: async () => void (log.closed += 1),
      };
    },
  };
  const routing = {
    selection: () => ({ claude: "default", codex: "default", pi: "default" }),
    forAccount: async (provider) => (problem[provider] ? { problem: "signed out" } : { command: provider }),
  };
  const investigator = createScoutInvestigator({
    agents,
    routing,
    accounts: { list: async () => (await new Promise((resolve) => setImmediate(resolve)), { providers }) },
    timeoutMs,
    piModels,
  });
  return { investigator, log };
}

const investigate = (investigator, tools = []) => investigator.investigate({ projectPath: "/p/x", prompt: "Look", tools });

test("an investigation is a read-only side session in the Project that ends with its turn, and is always closed", async (t) => {
  const { investigator, log } = setup({ script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-completed" })) });
  t.after(() => investigator.close());
  const tool = { name: "orchestrator_propose_idea", readOnly: true };
  await investigate(investigator, [tool]);
  const [{ provider, options }] = log.created;
  assert.equal(provider, "claude");
  assert.deepEqual([options.cwd, options.analysisOnly, options.sideChat, options.ephemeral, options.accountId], ["/p/x", true, true, true, "default"]);
  assert.ok(options.linked.tools.some((entry) => entry.name === tool.name));
  assert.ok(options.linked.tools.every((entry) => entry.readOnly === true));
  assert.deepEqual([log.started[0].prompt, log.started[0].permissionMode], ["Look", "ask"]);
  assert.equal(log.closed, 1);
});

test("Claude is used when signed in, else the next provider with a usable account", async (t) => {
  const codex = setup({
    providers: [group("claude", "signed-out"), group("codex")],
    script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-completed" })),
  });
  t.after(() => codex.investigator.close());
  await investigate(codex.investigator);
  assert.equal(codex.log.created[0].provider, "codex");

  const problem = setup({ problem: { claude: true }, script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-completed" })) });
  t.after(() => problem.investigator.close());
  await investigate(problem.investigator);
  assert.equal(problem.log.created[0].provider, "codex");

  const none = setup({ providers: [group("claude", "signed-out")], script: () => assert.fail("no session") });
  t.after(() => none.investigator.close());
  await assert.rejects(investigate(none.investigator), /No signed-in provider/);
  assert.equal(none.log.created.length, 0);
});

test("a failed turn rejects, and the session is still closed", async (t) => {
  const { investigator, log } = setup({ script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-failed", message: "out of quota" })) });
  t.after(() => investigator.close());
  await assert.rejects(investigate(investigator), /out of quota/);
  assert.equal(log.closed, 1);
});

test("a turn that never ends is interrupted and closed after the timeout, and rejects unless it proposed something", async (t) => {
  const { investigator, log } = setup({ timeoutMs: 20, script: () => new Promise(() => {}) });
  t.after(() => investigator.close());
  await assert.rejects(investigate(investigator), /timed out/);
  assert.equal(log.interrupted, 1);
  assert.equal(log.closed, 1);

  const proposed = setup({
    timeoutMs: 20,
    script: ({ options }) => options.linked.tools.find((tool) => tool.name === "propose").run({}) && new Promise(() => {}),
  });
  t.after(() => proposed.investigator.close());
  await investigate(proposed.investigator, [{ name: "propose", readOnly: true, run: () => "ok" }]);
  assert.equal(proposed.log.interrupted, 1);
  assert.equal(proposed.log.closed, 1);
});

test("a cancelled turn rejects after the session is closed, unless it proposed something", async (t) => {
  const cancelled = setup({ script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-cancelled" })) });
  t.after(() => cancelled.investigator.close());
  await assert.rejects(investigate(cancelled.investigator), /cancelled/);
  assert.equal(cancelled.log.closed, 1);

  const proposed = setup({
    script: ({ emit, options }) => {
      options.linked.tools.find((tool) => tool.name === "propose").run({});
      queueMicrotask(() => emit({ type: "turn-cancelled" }));
    },
  });
  t.after(() => proposed.investigator.close());
  await investigate(proposed.investigator, [{ name: "propose", readOnly: true, run: () => "ok" }]);
});

test("a Pi-only setup gets a model Pi lists, and none means no investigation", async (t) => {
  const listed = [];
  const piModels = async (options) => {
    listed.push(options);
    return { local: [], reported: [{ provider: "openrouter", id: "qwen/qwen3", cost: { input: 1, output: 2 } }] };
  };
  const pi = setup({ providers: [group("pi")], piModels, script: ({ emit }) => queueMicrotask(() => emit({ type: "turn-completed" })) });
  t.after(() => pi.investigator.close());
  await investigate(pi.investigator);
  assert.deepEqual([pi.log.created[0].provider, pi.log.started[0].model], ["pi", "pi:openrouter/qwen/qwen3"]);
  assert.equal(listed[0].command, "pi");

  const none = setup({ providers: [group("pi")], piModels: async () => ({ local: [], reported: [] }), script: () => assert.fail("no session") });
  t.after(() => none.investigator.close());
  await assert.rejects(investigate(none.investigator), /No signed-in provider/);
});

test("a failed Routine create is tried again at the next change of the Orchestrator's state", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-scout-wiring-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, enabled: true, ideasScout: true }) }));
  let attempts = 0;
  const listed = [];
  const routines = {
    list: () => ({ routines: [...listed] }),
    create: async (input) => {
      attempts += 1;
      if (attempts === 1) throw new Error("read only");
      listed.push({ id: "r1", ...input });
      return listed[0];
    },
    remove: async () => {},
  };
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  const scout = wireScout({ store, orchestrator: {}, routines, commands: new Map(), agents: {}, routing: {}, accounts: {}, pullRequests: null });
  await until(() => attempts === 1);
  await new Promise((resolve) => setImmediate(resolve));
  scout.storeChanged();
  await until(() => store.read().ideas.scoutRoutineId === "r1");
  assert.equal(attempts, 2);
});
