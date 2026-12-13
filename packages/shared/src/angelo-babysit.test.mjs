import test from "node:test";
import assert from "node:assert/strict";
import { babysitFoot, babysitGroups, babysitRow, babysitTally, babysitWatchAction } from "./angelo-babysit.mjs";

test("the tray can stop a watch before consent and dismiss only an ended watch", () => {
  for (const state of ["asking", "ready"]) assert.equal(babysitWatchAction({ state }), "stop");
  for (const state of ["working", "waiting", "held", "needs-you"]) assert.equal(babysitWatchAction({ state }), "pause");
  for (const state of ["paused", "working", "held", "needs-you", "ready", "asking"]) assert.equal(babysitWatchAction({ state, paused: true }), "resume");
  assert.equal(babysitWatchAction({ state: "paused" }), "resume");
  assert.equal(babysitWatchAction({ state: "needs-you", endedAt: 42 }), "stop");
  for (const state of ["merged", "closed", "ended"]) assert.equal(babysitWatchAction({ state }), "dismiss");
});

const status = (over = {}) => ({
  routineId: "r1",
  pr: { number: 42, url: "https://github.com/acme/app/pull/42" },
  state: "waiting",
  paused: false,
  runnerChatId: "/p#3",
  since: 0,
  endedAt: null,
  level: 3,
  takeOver: "idle",
  memory: true,
  passes: 3,
  quiet: [],
  working: null,
  latest: null,
  attention: null,
  checks: null,
  approved: false,
  items: [],
  cwd: "/wt",
  ...over,
});
const fixed = { kind: "fixed", text: "null check", sha: "abc1234", at: 2 };
const answered = { kind: "answered", text: "@mira about the timeout", at: 1 };

test("the ready row counts what Angelo did on the PR", () => {
  assert.equal(babysitTally([]), null);
  assert.equal(babysitTally([fixed, answered, { ...fixed, at: 3 }]), "2 fixes, 1 reply");
  assert.deepEqual(babysitRow(status({ state: "ready", items: [fixed] })), { badge: "ready", text: "#42 can merge", tally: "1 fix" });
});

test("the row puts what needs the owner first, and what Angelo is on while it works", () => {
  const question = { id: "q", header: "", question: "Retry or raise the timeout?", options: [] };
  assert.deepEqual(babysitRow(status({ state: "needs-you", attention: { kind: "question", requestId: "a", questions: [question] } })), {
    badge: "needs-you",
    text: "Retry or raise the timeout?",
  });
  assert.equal(babysitRow(status({ state: "working", working: { title: null, summary: "\nCheck failed: lint\nmore" } })).detail, "Check failed: lint");
  assert.equal(babysitRow(status()).detail, "watching for changes");
});

test("the open tray groups passes by what they did, quiet passes last", () => {
  const groups = babysitGroups(status({ items: [fixed, answered], quiet: [5, 6] }));
  assert.deepEqual(
    groups.map((group) => [group.kind, group.items.length, group.times?.length ?? 0]),
    [
      ["fixed", 1, 0],
      ["answered", 1, 0],
      ["quiet", 0, 2],
    ],
  );
});

test("the foot says a message here holds the next pass, except when Angelo takes over right away", () => {
  assert.match(babysitFoot(status()), /^Watching since .+ · 3 passes · sending here holds its next pass$/);
  assert.doesNotMatch(babysitFoot(status({ takeOver: "now" })), /holds/);
  assert.equal(babysitFoot(status({ state: "needs-you", paused: true })), "Paused · 3 passes");
  assert.equal(babysitFoot(status({ state: "needs-you", passes: 1 })), "Waiting on you · 1 pass");
});
