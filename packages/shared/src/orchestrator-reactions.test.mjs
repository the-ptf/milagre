import assert from "node:assert/strict";
import test from "node:test";
import { MORE_REACTIONS, QUICK_REACTIONS, isReactionEmoji, reactionChips, reactionLabel, toggledReaction, withReaction } from "./orchestrator-reactions.mjs";
import { normalizeOrchestratorMessage } from "./orchestrator.mjs";

test("the quick set is thumbs up, thumbs down, heart, laugh and party", () => {
  assert.deepEqual(QUICK_REACTIONS, ["👍", "👎", "❤️", "😂", "🎉"]);
  assert.ok(QUICK_REACTIONS.every(isReactionEmoji));
});

test("a reaction is one emoji, never words", () => {
  for (const emoji of ["🇧🇷", "👍🏽", "⚠️", "1️⃣", "#⃣", "👨‍👩‍👧‍👦", "🧑🏽‍💻", "🏳️‍🌈", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", ...QUICK_REACTIONS, ...MORE_REACTIONS])
    assert.equal(isReactionEmoji(emoji), true, emoji);
  for (const value of ["", "ok", "1", "👍 nice", null, "👍👍", "👍1", "🇧", "🇧🇷🇧", "‍👍", "👍‍", "🏽", "👍".repeat(9)])
    assert.equal(isReactionEmoji(value), false, String(value));
});

test("each side keeps one reaction: a new one replaces it, null takes it off", () => {
  let reactions = withReaction([], "user", "👍", 1);
  reactions = withReaction(reactions, "bot", "❤️", 2);
  reactions = withReaction(reactions, "user", "🎉", 3);
  assert.deepEqual(reactions, [
    { emoji: "❤️", by: "bot", at: 2 },
    { emoji: "🎉", by: "user", at: 3 },
  ]);
  assert.deepEqual(withReaction(reactions, "user", null, 4), [{ emoji: "❤️", by: "bot", at: 2 }]);
  assert.deepEqual(withReaction(reactions, "user", "hello", 4), reactions);
});

test("tapping your own reaction again takes it off", () => {
  const reactions = [{ emoji: "👍", by: "user", at: 1 }];
  assert.equal(toggledReaction(reactions, "👍"), null);
  assert.equal(toggledReaction(reactions, "😂"), "😂");
});

test("the same emoji from both sides shows as one chip", () => {
  const chips = reactionChips([
    { emoji: "❤️", by: "bot", at: 1 },
    { emoji: "❤️", by: "user", at: 2 },
  ]);
  assert.deepEqual(chips, [{ emoji: "❤️", by: ["bot", "user"], mine: true }]);
  assert.equal(reactionLabel(chips[0], "Angelo"), "❤️ from Angelo and you");
});

test("messages keep their reactions through a save, and drop bad ones", () => {
  const message = normalizeOrchestratorMessage({
    id: "m1",
    role: "bot",
    text: "Done",
    reactions: [
      { emoji: "👍", by: "user", at: 5 },
      { emoji: "x", by: "bot", at: 6 },
      { emoji: "🎉", by: "someone", at: 7 },
    ],
  });
  assert.deepEqual(message.reactions, [{ emoji: "👍", by: "user", at: 5 }]);
  assert.equal("reactions" in normalizeOrchestratorMessage({ id: "m2", role: "user", text: "hi" }), false);
});
