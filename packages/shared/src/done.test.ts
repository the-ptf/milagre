import assert from "node:assert/strict";
import test from "node:test";
import {
  doneCountdown,
  doneDue,
  doneFromReply,
  familyDoneMark,
  subchatsDoneWith,
  isDone,
  openSubchatsBelow,
  normalizeDoneSettings,
  retentionLabel,
  DONE_RETENTION_OPTIONS,
} from "./done.mjs";

const HOUR = 60 * 60 * 1000;

test("Done settings keep a listed retention and fall back to 24 hours", () => {
  assert.deepEqual(normalizeDoneSettings(null), { retentionHours: 24 });
  assert.deepEqual(normalizeDoneSettings({ retentionHours: 72 }), { retentionHours: 72 });
  assert.deepEqual(normalizeDoneSettings({ retentionHours: 0 }), { retentionHours: 0 });
  assert.deepEqual(normalizeDoneSettings({ retentionHours: 5 }), { retentionHours: 24 });
  assert.deepEqual(normalizeDoneSettings({ retentionHours: "24" }), { retentionHours: 24 });
});

test("each retention reads as Settings lists it", () => {
  assert.deepEqual(DONE_RETENTION_OPTIONS.map(retentionLabel), ["1 hour", "8 hours", "24 hours", "3 days", "1 week", "Never"]);
});

test("a Done Chat is due once its retention has passed, never with Never or once archived", () => {
  const at = 1_000_000;
  const chat = { done_at: at };
  assert.equal(isDone(chat), true);
  assert.equal(doneDue(chat, 24, at + 24 * HOUR - 1), false);
  assert.equal(doneDue(chat, 24, at + 24 * HOUR), true);
  assert.equal(doneDue(chat, 0, at + 1000 * HOUR), false);
  assert.equal(doneDue({ ...chat, archived: true }, 1, at + 2 * HOUR), false);
  assert.equal(doneDue({}, 1, at + 2 * HOUR), false);
});

test("the countdown reads hours:minutes left, rounds up, and stops at 0:00", () => {
  const at = 1_000;
  assert.equal(doneCountdown({ done_at: at }, 24, at + 2 * HOUR + 46 * 60_000 - 30_000), "21:15");
  assert.equal(doneCountdown({ done_at: at }, 1, at + 18 * 60_000), "0:42");
  assert.equal(doneCountdown({ done_at: at }, 1, at + 5 * HOUR), "0:00");
  assert.equal(doneCountdown({ done_at: at }, 0, at), null);
  assert.equal(doneCountdown({ done_at: at }, 24, at - 90_000), "24:00", "a clock behind the Mac's never shows more than the retention");
});

test("a reply offers Done only on an open, writable Chat with nothing queued", () => {
  assert.equal(doneFromReply({}), true);
  assert.equal(doneFromReply({ queued: [] }), true);
  assert.equal(doneFromReply(null), false);
  assert.equal(doneFromReply({ done_at: 1 }), false);
  assert.equal(doneFromReply({ archived: true }), false);
  assert.equal(doneFromReply({ readOnlyReason: "Worktree removed" }), false);
  assert.equal(doneFromReply({ queued: [{}] }), false);
});

test("a Chat's open subchats at any depth go to Done with it; Done, archived and unrelated Chats don't", () => {
  const sessions = {
    1: { id: 1 },
    2: { id: 2, parent: 1 },
    3: { id: 3, parent: 2 },
    4: { id: 4, parent: 1, done_at: 7 },
    5: { id: 5, parent: 1, archived: true },
    6: { id: 6 },
    7: { id: 7, parent: 8 },
    8: { id: 8, parent: 7 },
  };
  assert.deepEqual(
    openSubchatsBelow(sessions, 1).map(({ id }) => id),
    [2, 3],
  );
  assert.deepEqual(openSubchatsBelow(sessions, 6), [], "a Chat without subchats moves alone");
  assert.deepEqual(
    openSubchatsBelow(sessions, 7).map(({ id }) => id),
    [8],
    "a loop in a broken chain stops where it repeats",
  );
});

test("reopening a Chat brings back the subchats that went to Done with it, not ones Done on their own", () => {
  const sessions = {
    1: { id: 1, done_at: 9 },
    2: { id: 2, parent: 1, done_at: 9 },
    3: { id: 3, parent: 2, done_at: 9 },
    4: { id: 4, parent: 1, done_at: 7 },
    5: { id: 5, parent: 1, done_at: 9, archived: true },
    6: { id: 6, done_at: 9 },
  };
  assert.deepEqual(
    subchatsDoneWith(sessions, 1).map(({ id }) => id),
    [2, 3],
  );
  assert.deepEqual(subchatsDoneWith(sessions, 6), [], "a Chat without subchats reopens alone");
  assert.deepEqual(subchatsDoneWith({ 1: { id: 1 }, 2: { id: 2, parent: 1 } }, 1), [], "an open Chat brings back nothing");
});

test("a pending mark above a Chat shows on it: Done takes it along, a reopen brings it back only if it went with it", () => {
  const parents: Record<number, number | undefined> = { 2: 1, 3: 2 };
  const parentOf = (id: number) => parents[id];
  const savedDone = (id: number) => (id === 1 || id === 3 ? 9 : undefined);
  const savedApart = (id: number) => (id === 1 ? 9 : id === 3 ? 4 : undefined);
  assert.equal(
    familyDoneMark(
      3,
      parentOf,
      (id) => (id === 1 ? 9 : undefined),
      () => undefined,
    ),
    9,
  );
  assert.equal(
    familyDoneMark(
      3,
      parentOf,
      (id) => (id === 1 ? 9 : id === 3 ? null : undefined),
      () => undefined,
    ),
    null,
    "its own mark wins",
  );
  assert.equal(
    familyDoneMark(3, parentOf, (id) => (id === 1 ? null : undefined), savedDone),
    null,
    "Done with it: reopens with it",
  );
  assert.equal(
    familyDoneMark(3, parentOf, (id) => (id === 1 ? null : undefined), savedApart),
    undefined,
    "Done on its own: stays",
  );
  assert.equal(
    familyDoneMark(1, parentOf, () => undefined, savedDone),
    undefined,
  );
});
