const assert = require("node:assert/strict");
const test = require("node:test");
const { cancelledLines, conversationLines, earlierLines, notesFor, recall } = require("./recall.cjs");

let next = 0;
const message = (role, text, extra = {}) => ({ id: `m${(next += 1)}`, at: Date.UTC(2026, 10, 1) + next * 60_000, role, text, ...extra });

function longConversation() {
  const asked = message("user", "which passkey providers does milagre-ade support for sign in?");
  const answered = message("bot", "Apple and Google passkeys; Windows Hello isn't wired yet.", { answers: asked.id });
  const filler = Array.from({ length: 60 }, (_, index) =>
    message(index % 2 ? "bot" : "user", `${index % 2 ? "Done" : "status of the lanuq checkout redesign"} ${index} ${"x".repeat(200)}`),
  );
  return { asked, answered, messages: [asked, answered, message("event", "Started"), ...filler] };
}

test("the router reads the newest messages that fit its budget, not a fixed count, and no events but cancellations", () => {
  const { messages } = longConversation();
  const lines = conversationLines(messages);
  assert.ok(lines.length > 10 && lines.length <= 40, `${lines.length} lines`);
  assert.ok(lines.join("").length <= 8000 + 40 * 12);
  assert.match(lines.at(-1), /^you: Done 59/);
  assert.ok(!lines.some((line) => line.includes("Started")));
  assert.equal(conversationLines([message("user", "y".repeat(5000))])[0].length, "developer: ".length + 800, "one long message still fits, cut");
});

test("a task cancelled before it started stays in what the router reads, with what was asked and briefed", () => {
  const asked = message("user", "add a share card for the workout summary", { taskId: "t1" });
  const briefed = message("bot", "On it.", { taskId: "t1", kind: "brief", brief: { summary: "Share the summary as an image." } });
  const cancelled = message("event", "Cancelled Workout summary share card", { taskId: "t1", kind: "cancelled" });
  const messages = [asked, briefed, message("event", "Started Rest timer", { taskId: "t2", kind: "started" }), cancelled];
  assert.deepEqual(conversationLines(messages), [
    "developer: add a share card for the workout summary",
    "you: On it.",
    '(the developer cancelled the task "Workout summary share card" before it started)',
  ]);
  assert.deepEqual(cancelledLines(messages), [
    "Workout summary share card | asked: add a share card for the workout summary | briefed: Share the summary as an image.",
  ]);
  assert.deepEqual(
    cancelledLines([...longConversation().messages.slice(0, 2), cancelled, ...longConversation().messages.slice(3)]),
    [],
    "a cancellation past the window is gone",
  );
});

test("coming back to a question past the window brings back what was asked and answered, dated", () => {
  const { messages } = longConversation();
  assert.deepEqual(earlierLines(messages, "what passkey providers do we support for sign in again?"), [
    "2026-11-01 developer: which passkey providers does milagre-ade support for sign in?",
    "2026-11-01 you: Apple and Google passkeys; Windows Hello isn't wired yet.",
  ]);
  assert.deepEqual(earlierLines(messages, "status of the lanuq checkout redesign"), [], "a question the window already has isn't brought back");
  assert.deepEqual(earlierLines(messages, "thanks"), []);
});

test("notes fill the always-read budget owner-first, and the rest join only when the message is about them", () => {
  const note = (id, text, source, createdAt) => ({ id, text, source, createdAt, enabled: true, project: null });
  const imported = Array.from({ length: 80 }, (_, index) => note(`i${index}`, `Imported rule ${index} ${"z".repeat(80)}`, "Claude Code", index));
  const notes = [
    note("o", "Always open small PRs", "Milagre", 1),
    note("l", "lanuq copy is in Brazilian Portuguese", "Conversation", 2),
    note("deploy", "Deploys to the staging cluster need a heads-up in Slack", "Claude Code", 0),
    ...imported,
    { ...note("off", "Disabled note", "Milagre", 3), enabled: false },
  ];
  const plain = notesFor(notes, "fix the login");
  assert.equal(plain[0], "Always open small PRs");
  assert.ok(plain.includes("lanuq copy is in Brazilian Portuguese"));
  assert.ok(!plain.includes("Deploys to the staging cluster need a heads-up in Slack"), "an old imported note stays searchable");
  assert.ok(!plain.includes("Disabled note"));
  assert.ok(plain.join("").length <= 4000);
  assert.ok(notesFor(notes, "can you deploy to staging?").includes("Deploys to the staging cluster need a heads-up in Slack"));
});

test("recall finds kept messages and notes by their words, best match first", () => {
  const { messages } = longConversation();
  const found = recall({ messages, notes: [{ text: "Passkeys ship behind a flag", enabled: true, createdAt: 0 }] }, "passkey providers");
  assert.equal(found[0], "2026-11-01 developer: which passkey providers does milagre-ade support for sign in?");
  assert.ok(!found.includes("note: Passkeys ship behind a flag"), "words match whole, not by stem");
  assert.deepEqual(recall({ messages, notes: [] }, "kubernetes"), []);
});
