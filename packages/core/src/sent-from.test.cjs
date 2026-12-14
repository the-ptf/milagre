const test = require("node:test");
const assert = require("node:assert/strict");
const { createSentFromNotes } = require("./sent-from.cjs");

const away = /sent this from their phone/;
const back = /back at this computer/;

test("the place is told once a turn carrying it starts, and again after the conversation loses it", () => {
  const notes = createSentFromNotes();
  const send = (sentFrom, started = true) => {
    const { prompt } = notes.message({ prompt: "hi", sentFrom }, "a#1");
    if (started) notes.commit("a#1", prompt);
    return prompt;
  };
  assert.match(send("phone", false), away);
  assert.match(send("phone"), away, "a turn that never started leaves the note to tell");
  assert.equal(send("phone"), "hi");
  notes.reset("a#1");
  assert.match(send("phone"), away, "compaction loses it");
  notes.reset("a#1");
  assert.match(send(undefined), back, "a reset keeps the last place");
  assert.equal(send(undefined), "hi");
});

test("queued messages each tell their own place", () => {
  const notes = createSentFromNotes();
  notes.commit("a#1", notes.message({ prompt: "hi" }, "a#1").prompt);
  notes.sent("a#1");
  const phone = notes.message({ prompt: "hi", sentFrom: "phone" }, "a#1").prompt;
  const local = notes.message({ prompt: "hi" }, "a#1").prompt;
  assert.match(phone, away);
  assert.match(local, back, "the local message queued behind a phone one says the user is back");
  notes.commit("a#1", phone);
  notes.commit("a#1", local);
  assert.equal(notes.message({ prompt: "hi" }, "a#1").prompt, "hi");
});
