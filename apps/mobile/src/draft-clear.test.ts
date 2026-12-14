import assert from "node:assert/strict";
import test from "node:test";
import { carryOver, clearSentDraft } from "./draft-clear.ts";

test("the draft that was sent clears", () => {
  assert.deepEqual(clearSentDraft({ a: "hi", b: "x" }, "a", "hi"), { a: "", b: "x" });
});

test("text typed while the send waited stays", () => {
  const drafts = { a: "hi and more" };
  assert.equal(clearSentDraft(drafts, "a", "hi"), drafts);
});

test("an issue start clears whatever is there", () => {
  assert.deepEqual(clearSentDraft({ a: "other" }, "a", "hi", true), { a: "" });
});

test("a sent message's composer moves onto its Chat after what that Chat holds, and stays put when it is the same", () => {
  const join = (into: string | undefined, moved: string | undefined) => [into, moved].filter(Boolean).join("\n");
  assert.deepEqual(carryOver({ "new:1": "typed", "/p#7": "kept" }, "new:1", "/p#7", join), { "/p#7": "kept\ntyped" });
  assert.deepEqual(carryOver({ "/p#7": "typed" }, "/p#7", "/p#7", join), { "/p#7": "typed" });
});
