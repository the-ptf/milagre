// Runs actual Node runtime patch handlers against explicit state/writer/clock doubles.
const fs = require("node:fs");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { patchSession } = require("../../../packages/shared/src/project-edits.mjs");
const { openSubchatsBelow, subchatsDoneWith } = require("../../../packages/shared/src/done.mjs");
const { isLinkScopeKey } = require("../../../packages/shared/src/chat-scopes.mjs");
const { isRunChat, withRunChatsHidden } = require("../../../packages/core/src/routines/runtime-adapter.cjs");
const source = fs.readFileSync(require.resolve("../../../packages/core/src/runtime/chat-lifecycle.cjs"), "utf8");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
let state = input.state,
  now = 0,
  done = [];
let handler;
function section(start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error("Node patch source boundary changed");
  return source.slice(a, b);
}
const code = [
  section("  async function keepRunChat(", "  async function reopenDoneChat("),
  section('  commands.handle("chat:patch",', '  commands.handle("chat:fork",'),
].join("\n");
vm.runInNewContext(code, {
  Date: { now: () => now },
  patchSession,
  openSubchatsBelow,
  subchatsDoneWith,
  isLinkScopeKey,
  isRunChat,
  withRunChatsHidden,
  scopeStates: { has: (p) => p === input.scope, get: async () => state },
  heldState: () => state,
  editProject: async (_path, edit) => {
    state = edit(state);
  },
  routines: () => ({ chatDone: (chat) => done.push(chat) }),
  needsUserCount: () => 0,
  needsUserAt: new Map(),
  archiveChat: async () => {
    throw Error("The chat:patch oracle never archives");
  },
  familyAskedSince: () => false,
  wakeSnoozedChat: async () => false,
  commands: {
    handle: (_name, fn) => {
      handler = fn;
    },
  },
});
(async () => {
  const observations = [];
  for (const op of input.operations) {
    now = op.now;
    await handler({}, input.scope, op.id, op.patch);
    observations.push({ state, done: done.slice() });
  }
  console.log(JSON.stringify({ observations, runtimeSha256: createHash("sha256").update(source).digest("hex") }));
})();
