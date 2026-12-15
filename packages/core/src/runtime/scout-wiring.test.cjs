const assert = require("node:assert/strict");
const test = require("node:test");
const { createScoutInvestigator } = require("./scout-wiring.cjs");

const group = (provider, state = "ready") => ({ provider, installed: true, selectedId: "default", accounts: [{ id: "default", state }] });

function setup({ providers = [group("claude"), group("codex")], problem = {}, script, timeoutMs } = {}) {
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
    selection: () => ({ claude: "default", codex: "default" }),
    forAccount: async (provider) => (problem[provider] ? { problem: "signed out" } : { command: provider }),
  };
  const investigator = createScoutInvestigator({ agents, routing, accounts: { snapshot: () => ({ providers }) }, timeoutMs });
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
  assert.ok(options.linked.tools.includes(tool));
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

test("a turn that never ends is interrupted and closed after the timeout", async (t) => {
  const { investigator, log } = setup({ timeoutMs: 20, script: () => new Promise(() => {}) });
  t.after(() => investigator.close());
  await investigate(investigator);
  assert.equal(log.interrupted, 1);
  assert.equal(log.closed, 1);
});
