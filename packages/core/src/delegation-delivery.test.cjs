const test = require("node:test");
const assert = require("node:assert/strict");
const { createDelegationDelivery } = require("./delegation-delivery.cjs");

const KEY = "/repo#1";
const FROM = "/other#2";

function delivery({ saved, requester = "ask" } = {}) {
  const sent = [];
  const state = { sessions: { 1: { id: 1, provider: "claude", worktree_id: "w1", ...(saved ? { permissionMode: saved } : {}) } }, messages: [], worktrees: {} };
  const api = createDelegationDelivery({
    chats: { turnSettings: () => null, send: async (turn) => (sent.push(turn), { started: true }) },
    agents: { permissionMode: (key, fallback) => (key === KEY ? fallback : requester) },
    project: async () => state,
    messages: async () => [],
  });
  return { api, sent };
}

test("an idle Chat keeps the permission mode it saved instead of the requester's", async () => {
  const { api, sent } = delivery({ saved: "full", requester: "ask" });
  assert.equal(await api.deliveryMode(KEY, FROM), "full");
  await api.deliver(KEY, { body: "hi", prompt: "hi", context: { from: FROM } });
  assert.equal(sent[0].permissionMode, "full");
});

test("a Chat with no saved mode runs in the requester's mode", async () => {
  const { api, sent } = delivery({ requester: "auto" });
  assert.equal(await api.deliveryMode(KEY, FROM), "auto");
  await api.deliver(KEY, { body: "hi", prompt: "hi", context: { from: FROM } });
  assert.equal(sent[0].permissionMode, "auto");
});
