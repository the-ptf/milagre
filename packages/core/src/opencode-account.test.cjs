const assert = require("node:assert/strict");
const test = require("node:test");
const { OpenCodeError } = require("./agents/opencode-server.cjs");
const { readOpenCodeUsage } = require("./opencode-account.cjs");

const leaseAnswering = (answer) => async () => ({
  server: {
    async request() {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  },
  release() {},
});

const read = (answer) => readOpenCodeUsage({ command: "/usr/local/bin/opencode", lease: leaseAnswering(answer), now: () => 0 });

test("Go's three windows come from OpenCode's server, a limited one reading full", async () => {
  const usage = await read({
    data: {
      go: {
        rolling: { percent: 42, limited: false, resetsAt: 1_800_000_000_000 },
        weekly: { percent: 80, limited: true, resetsAt: 1_800_100_000_000 },
        monthly: { percent: 3, limited: false, resetsAt: 1_800_200_000_000 },
      },
    },
  });
  assert.equal(usage.status, "ok");
  assert.deepEqual(
    usage.windows.map((window) => [window.id, window.usedPercent, window.resetsAt]),
    [
      ["go:5h", 42, new Date(1_800_000_000_000).toISOString()],
      ["go:weekly", 100, new Date(1_800_100_000_000).toISOString()],
      ["go:monthly", 3, new Date(1_800_200_000_000).toISOString()],
    ],
  );
});

test("no Go subscription, an old OpenCode and a failed read each say so", async () => {
  assert.equal((await read({ data: null })).status, "unavailable");
  assert.equal((await read({ data: { workspace: { id: "org_1" }, budgets: [] } })).status, "unavailable");
  assert.match((await read(new OpenCodeError("no route", { status: 404 }))).message, /Update OpenCode/);
  const failed = await read(new OpenCodeError("Console sign-in expired", { status: 401 }));
  assert.equal(failed.status, "error");
  assert.match(failed.message, /Console sign-in expired/);
  assert.equal((await readOpenCodeUsage({ command: null })).status, "unavailable");
});
