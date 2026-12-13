const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLimitSwitch, recoverLimit, UNKNOWN_RESET_MS } = require("./limit-switch.cjs");

const PROJECT = "/work/app";
const NOW = Date.parse("2026-10-13T12:00:00.000Z");
const RESET = "2026-10-13T16:10:00.000Z";

function setup({ effectiveId = "default", accounts } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "limit-switch-"));
  const choices = accounts ?? [
    { id: "default", provider: "claude", label: "Default", state: "ready", email: "me@home.com" },
    { id: "work", provider: "claude", label: "Work", state: "ready", email: "me@work.com" },
    { id: "old", provider: "claude", label: "Old", state: "signed-out" },
  ];
  const snapshot = () => ({ scopeKey: PROJECT, providers: [{ provider: "claude", accountId: null, effectiveId, defaultId: "default", accounts: choices }] });
  const calls = [];
  const limits = createLimitSwitch({
    file: path.join(dir, "limit-switch.json"),
    now: () => NOW,
    scope: async () => snapshot(),
    assign: async (scopeKey, provider, id) => {
      calls.push(["assign", scopeKey, provider, id]);
      effectiveId = id;
      return snapshot();
    },
    chats: {
      continueAfterLimit: async (projectPath, sessionId, provider, label) => {
        calls.push(["continue", projectPath, sessionId, provider, label]);
        return true;
      },
    },
  });
  return { limits, calls, snapshot };
}

const failed = (accountId, resetsAt) => ({
  type: "turn-failed",
  message: "limit",
  notice: true,
  limit: { provider: "claude", accountId, ...(resetsAt ? { resetsAt } : {}) },
});

test("a switch assigns the account to the Chat's Project, then continues the Chat on it", async () => {
  const { limits, calls } = setup();
  assert.deepEqual(await limits.switchTo(PROJECT, "3", "claude", "work"), { continued: true, label: "me@work.com" });
  assert.deepEqual(calls, [
    ["assign", PROJECT, "claude", "work"],
    ["continue", PROJECT, 3, "claude", "me@work.com"],
  ]);
});

test("a limited account is marked until it resets, or for an hour when the reset is unknown", async () => {
  const { limits, snapshot } = setup();
  await limits.observe(`${PROJECT}#3`, failed("default", RESET));
  await limits.observe(`${PROJECT}#4`, failed("work"));
  const accounts = limits.decorate(snapshot()).providers[0].accounts;
  assert.equal(accounts[0].limitedUntil, RESET);
  assert.equal(accounts[1].limitedUntil, new Date(NOW + UNKNOWN_RESET_MS).toISOString());
  assert.equal(accounts[2].limitedUntil, undefined);
});

test("auto-switch is off by default and is saved", async () => {
  const { limits, calls } = setup();
  assert.equal(limits.autoSwitch(), false);
  assert.equal(await limits.observe(`${PROJECT}#3`, failed("default", RESET)), null);
  assert.deepEqual(calls, []);
  assert.equal(limits.setAutoSwitch(true), true);
  assert.equal(limits.autoSwitch(), true);
});

test("auto-switch moves to the next ready account that isn't limited, and stops when none is left", async () => {
  const { limits, calls } = setup();
  limits.setAutoSwitch(true);
  assert.deepEqual(await limits.observe(`${PROJECT}#3`, failed("default", RESET)), { continued: true, label: "me@work.com" });
  assert.deepEqual(calls, [
    ["assign", PROJECT, "claude", "work"],
    ["continue", PROJECT, 3, "claude", "me@work.com"],
  ]);
  // The work account hits its limit too: the default one is still limited and the old one is signed out.
  assert.equal(await limits.observe(`${PROJECT}#3`, failed("work")), null);
  assert.equal(calls.length, 2);
});

test("a runner losing permission before account assignment preserves the Project and sibling retries", async (t) => {
  const { registerAccountScopes } = require("./runtime/accounts-wiring.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "switch-watch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const changes = [];
  let cleanupFails = false;
  let unsaved = false;
  let allowed = false;
  let onRead = () => {};
  const snapshot = { providers: [{ provider: "claude", effectiveId: "default", accounts: [{ id: "work", state: "ready" }] }] };
  const handlers = {};
  let pending = {};
  const read = async () => {
    onRead();
    if (unsaved) return { sessions: {}, persistence: { error: "write failed" } };
    return {
      sessions: { 3: { id: 3, limitTurn: { provider: "claude", sourceMessageId: 1 } }, 4: { id: 4, limitResume: { provider: "claude", sendId: "retry" } } },
    };
  };
  const { limitSwitch, assignAccount } = registerAccountScopes({
    dataDir: dir,
    options: {},
    commands: { handle: (name, fn) => (handlers[name] = fn) },
    accounts: {
      selected: () => "default",
      scope: async () => snapshot,
      validateAssignment() {},
      cancellations: () => pending,
      acknowledgeCancellations: () => {
        pending = {};
      },
      assign: (key, _provider, _id, targets) => {
        if (targets.length) pending[key] = targets;
        changes.push("assign");
        return snapshot;
      },
    },
    projectRegistry: () => ({ list: async () => [{ id: 1, name: "project", path: PROJECT }], snapshot: async () => ({}) }),
    chatsHome: { exists: async () => false },
    queueAccountMutation: (run) => run(),
    projectStateReadOnly: read,
    scopeStates: {
      has: () => true,
      get: read,
      update: async (_, edit) => {
        const state = await read();
        const next = edit(state);
        if (next !== state)
          for (const session of Object.values(state.sessions)) {
            if (next.sessions[session.id] !== session) changes.push(["cancel", session.id]);
          }
        return { changed: next !== state, state: next };
      },
      flush: async (key) => {
        if (unsaved) changes.push(["retry", key]);
        if (cleanupFails) throw new Error("write failed");
        unsaved = false;
      },
    },
    chats: {
      broadcast() {},
      resumePolicy: () => ({ allowed: () => allowed }),
      limitResumeGenerations: new Map([
        [`${PROJECT}#3`, 1],
        [`${PROJECT}#4`, 1],
      ]),
      invalidateLimitResume: (_, id) => changes.push(["invalidate", id]),
      continueAfterLimit: async () => {
        changes.push("continue");
        return true;
      },
    },
  });
  limitSwitch.setAutoSwitch(true);
  const attempt = () => limitSwitch.observe(`${PROJECT}#3`, failed("default", RESET), { valid: () => true });
  assert.equal(await attempt(), null);
  assert.deepEqual(changes, []);
  allowed = true;
  onRead = () => {
    allowed = false;
  };
  assert.equal(await attempt(), null);
  assert.deepEqual(changes, []);
  allowed = true;
  onRead = () => {};
  assert.equal((await attempt()).continued, true);
  assert.deepEqual(changes, ["assign", ["invalidate", 4], ["cancel", 4], "continue"]);
  changes.length = 0;
  cleanupFails = true;
  const result = await attempt();
  assert.equal(result.continued, false);
  assert.equal(result.snapshot.providers, snapshot.providers);
  assert.match(result.cleanupWarning, /Account changed/);
  assert.deepEqual(changes, ["assign", ["invalidate", 4], ["cancel", 4]]);
  const readWarnings = async () => (await handlers["accounts:scopes"]())[0].cleanupWarnings;
  assert.deepEqual(await readWarnings(), { claude: result.cleanupWarning });
  assert.deepEqual((await handlers["accounts:scope"](null, PROJECT)).cleanupWarnings, await readWarnings());
  unsaved = true;
  assert.equal((await assignAccount(PROJECT, "codex", null)).cleanupWarning, undefined);
  assert.equal(
    changes.some(([action]) => action === "retry"),
    false,
  );
  assert.match((await assignAccount(PROJECT, "claude", "default")).cleanupWarning, /Account changed/);
  assert.deepEqual(changes.at(-1), ["retry", PROJECT]);
  cleanupFails = false;
  assert.equal((await assignAccount(PROJECT, "claude", "work")).cleanupWarning, undefined);
  assert.equal(unsaved, false);
  assert.deepEqual(await readWarnings(), {});
});

test("auto-switch leaves a Project someone already moved to another account", async () => {
  const { limits, calls } = setup({ effectiveId: "work" });
  limits.setAutoSwitch(true);
  assert.equal(await limits.observe(`${PROJECT}#3`, failed("default", RESET)), null);
  assert.deepEqual(calls, []);
});

test("Angelo's retry holds Chat recovery, and a declined handoff gets the normal account switch, else its reset", async () => {
  const { limits, calls } = setup();
  limits.setAutoSwitch(true);
  const event = failed("default", RESET);
  const decision = Promise.withResolvers();
  const resets = [];
  const chatId = `${PROJECT}#3`;
  const recovery = { limitSwitch: limits, limitResume: { observe: (key) => resets.push(key) } };
  const routing = recoverLimit({ ...recovery, routing: decision.promise }, chatId, event);
  assert.equal(limits.limitedUntil("claude", "default"), Date.parse(RESET));
  assert.deepEqual(resets, []);
  decision.resolve(true);
  await routing;
  assert.deepEqual(resets, []);
  assert.deepEqual(calls, []);
  await recoverLimit({ ...recovery, routing: Promise.resolve(false) }, chatId, event);
  assert.deepEqual(resets, []);
  assert.deepEqual(calls, [
    ["assign", PROJECT, "claude", "work"],
    ["continue", PROJECT, 3, "claude", "me@work.com"],
  ]);
  limits.setAutoSwitch(false);
  await recoverLimit({ ...recovery, routing: Promise.resolve(false) }, chatId, failed("work", RESET));
  assert.deepEqual(resets, [chatId]);
});

test("failures that aren't the usage limit are ignored", async () => {
  const { limits, snapshot } = setup();
  limits.setAutoSwitch(true);
  assert.equal(await limits.observe(`${PROJECT}#3`, { type: "turn-failed", message: "boom" }), null);
  assert.equal(await limits.observe(`${PROJECT}#3`, { type: "turn-completed" }), null);
  assert.ok(limits.decorate(snapshot()).providers[0].accounts.every((account) => !account.limitedUntil));
});

test("continue-at-reset defaults on and saving either setting preserves the other", () => {
  const { limits } = setup();
  assert.equal(limits.resumeAtReset(), true);
  assert.equal(limits.autoSwitch(), false);
  limits.setResumeAtReset(false);
  limits.setAutoSwitch(true);
  assert.equal(limits.resumeAtReset(), false);
  limits.setResumeAtReset(true);
  assert.equal(limits.autoSwitch(), true);
});
