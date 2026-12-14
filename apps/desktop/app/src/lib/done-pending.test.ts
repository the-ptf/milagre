import assert from "node:assert/strict";
import { test } from "node:test";

test("a Done or Reopen moves the row before its host answers, and the host's rows take over once they agree", async () => {
  let answer!: (value?: unknown) => void;
  (globalThis as { window?: unknown }).window = {
    milagre: { patchChat: () => new Promise((resolve) => (answer = resolve)) },
  };
  const { patchChatShowingDone, pendingDoneMarks, settleDonePending, withDonePending } = await import("./done-pending.ts");
  const rows = [
    { id: "1", label: "One" },
    { id: "2", label: "Two", doneAt: 5 },
  ];

  const saving = patchChatShowingDone("/p", 1, { done: true, unread: false });
  const shown = withDonePending("/p", rows, pendingDoneMarks());
  assert.ok(shown[0]!.doneAt, "the row is Done at once");
  assert.equal(shown[1], rows[1], "other rows stay the same objects");
  assert.equal(withDonePending("/other", rows, pendingDoneMarks()), rows, "another scope's rows are untouched");

  answer();
  await saving;
  // The host hasn't sent its rows yet: the mark holds.
  settleDonePending("/p", rows);
  assert.ok(withDonePending("/p", rows, pendingDoneMarks())[0]!.doneAt);
  // Its rows now agree: the mark goes, so a later reopen on the host shows.
  settleDonePending("/p", [{ id: "1", label: "One", doneAt: 9 }]);
  assert.equal(pendingDoneMarks().size, 0);

  const reopening = patchChatShowingDone("/p", 2, { done: false });
  assert.equal(withDonePending("/p", rows, pendingDoneMarks())[1]!.doneAt, undefined, "a reopened row leaves Done at once");
  answer();
  await reopening;
  settleDonePending("/p", [{ id: "2", label: "Two" }]);
  assert.equal(pendingDoneMarks().size, 0);
});

test("a failed Done puts the row back", async () => {
  (globalThis as { window?: unknown }).window = { milagre: { patchChat: () => Promise.reject(new Error("offline")) } };
  const { patchChatShowingDone, pendingDoneMarks } = await import("./done-pending.ts");
  await assert.rejects(patchChatShowingDone("/p", 3, { done: true }), /offline/);
  assert.equal(pendingDoneMarks().has("/p#3"), false);
});

test("a Done on a main Chat moves its open subchats with it before the host answers; a subchat's own reopen stays on its row", async () => {
  (globalThis as { window?: unknown }).window = { milagre: { patchChat: async () => {} } };
  const { patchChatShowingDone, pendingDoneMarks, settleDonePending, withDonePending } = await import("./done-pending.ts");
  const rows = [
    { id: "10", label: "Main" },
    { id: "11", label: "Sub", parent: "10" },
    { id: "12", label: "Sub of sub", parent: "11" },
    { id: "13", label: "Done before", parent: "10", doneAt: 4 },
    { id: "14", label: "Alone" },
  ];
  void patchChatShowingDone("/f", 10, { done: true });
  const shown = withDonePending("/f", rows, pendingDoneMarks());
  assert.deepEqual(
    shown.map((row) => Boolean(row.doneAt)),
    [true, true, true, true, false],
  );
  assert.equal(shown[3], rows[3], "a subchat already Done keeps its own time");
  assert.equal(shown[4], rows[4], "a Chat outside the family is untouched");

  void patchChatShowingDone("/f", 11, { done: false });
  assert.equal(withDonePending("/f", rows, pendingDoneMarks())[1]!.doneAt, undefined, "a subchat's own reopen wins over its main Chat's Done");
  settleDonePending("/f", [
    { id: "10", label: "Main", doneAt: 9 },
    { id: "11", label: "Sub" },
  ]);
  assert.equal(pendingDoneMarks().size, 0);
});

test("reopening a main Chat brings back the subchats that went to Done with it before the host answers", async () => {
  (globalThis as { window?: unknown }).window = { milagre: { patchChat: async () => {} } };
  const { patchChatShowingDone, pendingDoneMarks, settleDonePending, withDonePending } = await import("./done-pending.ts");
  const rows = [
    { id: "20", label: "Main", doneAt: 9 },
    { id: "21", label: "Sub", parent: "20", doneAt: 9 },
    { id: "22", label: "Sub of sub", parent: "21", doneAt: 9 },
    { id: "23", label: "Done on its own", parent: "20", doneAt: 4 },
  ];
  void patchChatShowingDone("/r", 20, { done: false });
  assert.deepEqual(
    withDonePending("/r", rows, pendingDoneMarks()).map((row) => row.doneAt ?? null),
    [null, null, null, 4],
  );
  settleDonePending("/r", [{ id: "20", label: "Main" }]);
  assert.equal(pendingDoneMarks().size, 0);
});
