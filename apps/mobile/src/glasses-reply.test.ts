import { test } from "node:test";
import assert from "node:assert/strict";
import { createGlassesReplies, glassesAnswer } from "./glasses-reply.ts";

const user = (id: string, call: string | null = "glasses-1") => ({ id, role: "user", text: "what is running", call });
const bot = (answers: string, text: string) => ({ id: `r-${answers}`, role: "bot", text, answers });

function manualTimers() {
  const due: (() => void)[] = [];
  return {
    timers: { set: (run: () => void) => due.push(run), clear: () => {} },
    fire: () => due.splice(0).forEach((run) => run()),
  };
}

test("the answer is Angelo's reply to what was said on the glasses, not to an earlier message", () => {
  const before = new Set(["m1"]);
  const messages = [user("m1"), bot("m1", "Old answer."), user("sending-3"), user("m2"), bot("m2", "Two tasks are running.")];
  assert.equal(glassesAnswer(messages, "glasses-1", before), "Two tasks are running.");
  assert.equal(glassesAnswer([user("m1"), user("sending-3")], "glasses-1", before), null);
  assert.equal(glassesAnswer([user("m4", null), bot("m4", "Typed reply.")], "glasses-1", before), null);
});

test("waiting resolves once the reply arrives, and gives up with nothing after the timeout", async () => {
  const { timers, fire } = manualTimers();
  const replies = createGlassesReplies(timers);
  replies.update([user("m1"), bot("m1", "Old answer.")]);
  const before = replies.known();
  const answered = replies.wait("glasses-1", before, 90_000);
  replies.update([user("m1"), bot("m1", "Old answer."), user("sending-1")]);
  replies.update([user("m1"), bot("m1", "Old answer."), user("m2")]);
  replies.update([
    user("m1"),
    bot("m1", "Old answer."),
    user("m2"),
    { id: "e1", role: "event", kind: "failed", text: "Angelo couldn't answer.", answers: "m2" },
  ]);
  assert.equal(await answered, "Angelo couldn't answer.");

  const silent = replies.wait("glasses-1", replies.known(), 90_000);
  fire();
  assert.equal(await silent, null);
});
