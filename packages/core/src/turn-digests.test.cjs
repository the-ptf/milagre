const test = require("node:test");
const assert = require("node:assert/strict");
const { createTurnDigests } = require("./turn-digests.cjs");

test("a block goes out once per Chat until it changes or the conversation loses it", () => {
  const resets = [];
  const digests = createTurnDigests(() => [{ reset: (chatId) => resets.push(chatId) }]);
  const send = (chatId, text) => {
    const turn = digests.turn(chatId);
    const taken = turn.take("linked", text);
    turn.commit();
    return taken;
  };
  assert.equal(send("a#1", "links v1"), "links v1");
  assert.equal(send("a#1", "links v1"), "");
  assert.equal(send("a#2", "links v1"), "links v1", "each Chat keeps its own");
  assert.equal(send("a#1", "links v2"), "links v2");
  assert.equal(digests.turn("a#1").take("linked", "links v3"), "links v3");
  assert.equal(send("a#1", "links v3"), "links v3", "a block from a turn that never started goes out again");
  digests.observe("a#1", { type: "context-compacted" });
  assert.deepEqual(resets, ["a#1"], "the other per-Chat notes reset too");
  assert.equal(send("a#1", "links v3"), "links v3", "after compaction it goes out again");
  digests.observe("a#1", { type: "session-started", nativeId: "n1" });
  digests.observe("a#1", { type: "session-started", nativeId: "n1" });
  assert.equal(send("a#1", "links v3"), "", "the same native session keeps it");
  digests.observe("a#1", { type: "session-started", nativeId: "n2" });
  assert.equal(send("a#1", "links v3"), "links v3", "a new native session starts empty");
  const turn = digests.turn("a#1");
  assert.equal(turn.take("linked", "", { keepOnEmpty: true }), "", "an empty summary while steering changes nothing");
  turn.commit();
  assert.equal(send("a#1", "links v3"), "");
});

test("another provider or a rewinding edit starts the blocks over, and dependents hear the start", () => {
  const heard = [];
  const digests = createTurnDigests(() => [{ reset: (chatId) => heard.push(`reset ${chatId}`), commit: (chatId) => heard.push(`commit ${chatId}`) }]);
  const send = (options) => {
    const turn = digests.turn("a#1", options);
    const taken = turn.take("linked", "links");
    turn.commit();
    return taken;
  };
  assert.equal(send({ provider: "claude" }), "links");
  assert.equal(send({ provider: "claude" }), "");
  assert.equal(send({ provider: "codex" }), "links", "a new provider has never seen it");
  assert.equal(send({ provider: "codex", rewind: true }), "links", "an edit rewinds past it");
  assert.deepEqual(heard, ["commit a#1", "commit a#1", "reset a#1", "commit a#1", "reset a#1", "commit a#1"]);
});
