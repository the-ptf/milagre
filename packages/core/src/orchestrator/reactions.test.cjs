const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");
const { setup, until } = require("./service-test-helpers.cjs");

const botReply = (store) => store.read().messages.find((message) => message.role === "bot");

test("Angelo reacts to the owner's message when its router picks an emoji, and its reply stays the same", async (t) => {
  const { orchestrator, store } = setup(t, { reply: { intent: "chat", reply: "Glad it worked.", reaction: "❤️" } });
  await orchestrator.send("thanks, that fixed it");
  await until(() => Boolean(botReply(store)));
  const [sent, reply] = store.read().messages;
  assert.deepEqual(sent.reactions, [{ emoji: "❤️", by: "bot", at: 1000 }]);
  assert.equal(reply.text, "Glad it worked.");
  assert.equal(reply.reactions, undefined);
});

test("a router reaction outside the quick set, or none, leaves the message bare", async (t) => {
  const { orchestrator, store } = setup(t, { reply: { intent: "chat", reply: "Two tasks are running.", reaction: "lol" } });
  await orchestrator.send("what's running?");
  await until(() => Boolean(botReply(store)));
  assert.equal(store.read().messages[0].reactions, undefined);
});

test("the owner reacts to Angelo's reply and to their own message, and the reactions are still there after a reload", async (t) => {
  const { orchestrator, store, dir } = setup(t, { reply: { intent: "chat", reply: "Noted.", reaction: "👍" } });
  await orchestrator.send("use pnpm");
  await until(() => Boolean(botReply(store)));
  const [sent, reply] = store.read().messages;
  orchestrator.react(reply.id, "🎉");
  orchestrator.react(sent.id, "😂");
  const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") }).read().messages;
  assert.deepEqual(reloaded.find((message) => message.id === reply.id).reactions, [{ emoji: "🎉", by: "user", at: 1000 }]);
  assert.deepEqual(
    reloaded.find((message) => message.id === sent.id).reactions.map(({ emoji, by }) => [emoji, by]),
    [
      ["👍", "bot"],
      ["😂", "user"],
    ],
  );
  assert.equal(orchestrator.react(reply.id, null).reactions, undefined);
});

test("only saved messages from either side take one emoji", async (t) => {
  const { orchestrator, store } = setup(t);
  store.addMessage({ role: "event", kind: "started", text: "Started" });
  const event = store.read().messages.at(-1);
  assert.throws(() => orchestrator.react(event.id, "👍"), /can't take a reaction/);
  assert.throws(() => orchestrator.react("sending-1", "👍"), /can't take a reaction/);
  assert.throws(() => orchestrator.react(event.id, "nice"), /one emoji/);
});

test("an agent reacts for the owner through orchestrator_react", async (t) => {
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const { orchestrator, store } = setup(t, { reply: { intent: "chat", reply: "Done." } });
  await orchestrator.send("ship it");
  await until(() => Boolean(botReply(store)));
  const mcp = orchestratorMcpMethods({ react: orchestrator.react });
  const reacted = mcp.orchestratorReact({ messageId: botReply(store).id, emoji: "👍" }, () => {});
  assert.deepEqual(reacted.reactions, [{ emoji: "👍", by: "user", at: 1000 }]);
});
