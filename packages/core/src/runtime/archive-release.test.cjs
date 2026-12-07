const assert = require("node:assert/strict");
const test = require("node:test");
const { scopeKey } = require("@milagre/shared/chat-scopes");
const { createArchiveAndRelease } = require("./archive-release.cjs");

const SCOPE = scopeKey({ kind: "link", linkId: "11111111-1111-4111-8111-111111111111" });

function fixture({ gate = null } = {}) {
  const sessions = {
    1: { id: 1, worktrees: [{ worktreePath: "/api" }] },
    2: { id: 2, worktrees: [{ worktreePath: "/api", borrowed: true }] },
  };
  const stops = {};
  const releases = [];
  const { archiveAndRelease, inReleaseOrder } = createArchiveAndRelease({
    archiveChat: async (_scope, id) => {
      sessions[id] = { ...sessions[id], archived: true };
      let settle;
      const stopped = new Promise((resolve, reject) => (settle = { resolve, reject }));
      stops[id] = settle;
      return { stopped };
    },
    chats: { runs: {} },
    scopeStates: { get: async () => ({ sessions }) },
    linkRuntime: () => ({
      releaseChat: async (_linkId, id, { borrowedOnly, running }) =>
        (await gate) ?? releases.push({ id, borrowedOnly, ownerUsing: running(1), stillRetiring: running(id) }),
    }),
  });
  return { archiveAndRelease, inReleaseOrder, stops, releases, sessions };
}

test("a Subchat archived while its parent is still retiring keeps the Worktree, and is released again once the parent stops", async () => {
  const { archiveAndRelease, stops, releases } = fixture();
  const parent = await archiveAndRelease(SCOPE, 1, { archived: true });
  const subchat = await archiveAndRelease(SCOPE, 2, { archived: true });
  stops[2].resolve();
  await subchat.released;
  assert.deepEqual(releases, [{ id: 2, borrowedOnly: true, ownerUsing: true, stillRetiring: false }]);
  stops[1].resolve();
  await parent.released;
  assert.deepEqual(releases.slice(1), [
    { id: 1, borrowedOnly: true, ownerUsing: false, stillRetiring: false },
    { id: 2, borrowedOnly: true, ownerUsing: false, stillRetiring: false },
  ]);
});

test("a parent whose retirement fails keeps counting as a user of its Worktree", async () => {
  const { archiveAndRelease, stops, releases } = fixture();
  const parent = await archiveAndRelease(SCOPE, 1, { archived: true });
  stops[1].reject(new Error("terminal stuck"));
  assert.equal(await parent.released, false);
  const subchat = await archiveAndRelease(SCOPE, 2, { archived: true });
  stops[2].resolve();
  await subchat.released;
  assert.deepEqual(releases, [{ id: 2, borrowedOnly: true, ownerUsing: true, stillRetiring: false }]);
});

test("a parent that stops before its Subchat reports that Subchat as still retiring, so its Worktree stays", async () => {
  const { archiveAndRelease, stops, releases } = fixture();
  const subchat = await archiveAndRelease(SCOPE, 2, { archived: true });
  const parent = await archiveAndRelease(SCOPE, 1, { archived: true });
  stops[1].resolve();
  await parent.released;
  assert.deepEqual(releases, [
    { id: 1, borrowedOnly: true, ownerUsing: false, stillRetiring: false },
    { id: 2, borrowedOnly: true, ownerUsing: false, stillRetiring: true },
  ]);
  stops[2].reject(new Error("terminal stuck"));
  assert.equal(await subchat.released, false);
});

test("a Subchat that stops after its parent is released then, and a restore waits for a release in progress", async () => {
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  const { archiveAndRelease, inReleaseOrder, stops, releases, sessions } = fixture({ gate });
  const subchat = await archiveAndRelease(SCOPE, 2, { archived: true });
  const parent = await archiveAndRelease(SCOPE, 1, { archived: true });
  stops[1].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  let seen = null;
  const restoring = inReleaseOrder(SCOPE, async () => (seen = releases.length));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(seen, null);
  open();
  await Promise.all([restoring, parent.released]);
  assert.equal(seen, 2);
  stops[2].resolve();
  await subchat.released;
  assert.deepEqual(releases.at(-1), { id: 2, borrowedOnly: true, ownerUsing: false, stillRetiring: false });
  assert.equal(sessions[2].archived, true);
});
