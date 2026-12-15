import assert from "node:assert/strict";
import test from "node:test";
import { activeFamilyRoot, chatFamily, jumpChatRows, railFamilies, rowKeys, shownChats, standInRow } from "./subchat-rows.ts";

const row = (id: string, parent?: string) => ({ id, label: id, ...(parent ? { parent } : {}) });

test("subchats follow their parent's row, and a folded family shows the parent alone", () => {
  const rows = [row("4", "1"), row("2"), row("1"), row("3", "1")];
  const open = shownChats(rows, { ...rowKeys("/p"), folded: new Set() });
  assert.deepEqual(
    open.map(({ item, subchat, family }) => [item.id, subchat, family?.count, family?.folded]),
    [
      ["1", false, 2, false],
      ["4", true, undefined, undefined],
      ["3", true, undefined, undefined],
      ["2", false, undefined, undefined],
    ],
  );
  const folded = shownChats(rows, { ...rowKeys("/p"), folded: new Set(["/p#1"]) });
  assert.deepEqual(
    folded.map(({ item }) => item.id),
    ["1", "2"],
  );
  assert.equal(folded[0]!.family!.onToggle, open[0]!.family!.onToggle, "one toggle per family keeps the row's memo");
});

test("a subchat whose parent isn't listed stays a row of its own", () => {
  const shown = shownChats([row("2", "9"), row("3")], { ...rowKeys("/p"), folded: new Set() });
  assert.deepEqual(
    shown.map(({ item, subchat }) => [item.id, subchat]),
    [
      ["2", false],
      ["3", false],
    ],
  );
});

test("a Chat's family: its topmost listed ancestor and that one's live subchats", () => {
  const sessions = {
    1: { id: 1 },
    2: { id: 2, parent: 1 },
    3: { id: 3, parent: 2 },
    4: { id: 4, parent: 1, archived: true },
    5: { id: 5, parent: 1, done_at: 10 },
    6: { id: 6 },
    7: { id: 7, parent: 8 },
  };
  assert.deepEqual(chatFamily(sessions, "/p#3"), { root: "/p#1", children: ["/p#2", "/p#3"] });
  assert.deepEqual(chatFamily(sessions, "/p#1"), { root: "/p#1", children: ["/p#2", "/p#3"] });
  assert.equal(chatFamily(sessions, "/p#6"), null);
  assert.equal(chatFamily(sessions, "/p#7"), null, "a parent that's gone leaves no family");
});

test("a family is asking when one of its subchats waits on the user, folded or not", () => {
  const rows = [row("1"), { ...row("2", "1"), mark: "question" }, row("3", "1"), row("5"), row("6", "5")];
  const asking = (item: { mark?: string }) => item.mark === "question";
  const shown = shownChats(rows, { ...rowKeys("/p"), folded: new Set(["/p#1", "/p#5"]), asking });
  assert.deepEqual(
    shown.map(({ item, family }) => [item.id, family?.asking]),
    [
      ["1", true],
      ["5", false],
    ],
  );
});

test("a grandchild sits one indent deeper under its own parent, capped at 2", () => {
  const rows = [row("1"), row("2", "1"), row("3", "2"), row("4", "3"), row("5", "1")];
  const shown = shownChats(rows, { ...rowKeys("/p"), folded: new Set() });
  assert.deepEqual(
    shown.map(({ item, depth }) => [item.id, depth]),
    [
      ["1", 0],
      ["2", 1],
      ["3", 2],
      ["4", 2],
      ["5", 1],
    ],
  );
});

test("activeFamilyRoot: the family to unfold for the open subchat, nothing for a top-level Chat", () => {
  const rows = [row("1"), row("2", "1"), row("3", "2"), row("6")];
  const keys = rowKeys("/p");
  assert.equal(
    activeFamilyRoot(rows, keys, (item) => item.id === "3"),
    "/p#1",
  );
  assert.equal(
    activeFamilyRoot(rows, keys, (item) => item.id === "1"),
    undefined,
  );
  assert.equal(
    activeFamilyRoot(rows, keys, (item) => item.id === "6"),
    undefined,
  );
  assert.equal(
    activeFamilyRoot(rows, keys, () => false),
    undefined,
  );
});

test("standInRow: a folded family's parent stands in for its open subchat, at any depth", () => {
  const rows = [row("1"), row("2", "1"), row("3", "2"), row("6")];
  const keys = rowKeys("/p");
  const folded = shownChats(rows, { ...keys, folded: new Set(["/p#1"]) });
  const open = shownChats(rows, { ...keys, folded: new Set() });
  assert.equal(
    standInRow(folded, rows, keys, (item) => item.id === "3"),
    "/p#1",
  );
  assert.equal(
    standInRow(folded, rows, keys, (item) => item.id === "2"),
    "/p#1",
  );
  assert.equal(
    standInRow(open, rows, keys, (item) => item.id === "3"),
    undefined,
    "the subchat's own row shows",
  );
  assert.equal(
    standInRow(folded, rows, keys, (item) => item.id === "6"),
    undefined,
    "a top-level Chat stands for itself",
  );
  assert.equal(
    standInRow(folded, rows, keys, () => false),
    undefined,
  );
});

test("the ⌘1–9 shortcuts skip Done and snoozed Chats, pins first", () => {
  const rows = [row("1"), { ...row("2"), doneAt: 5 }, { ...row("3"), snoozedUntil: 9 }, { ...row("4"), pinned: true }];
  assert.deepEqual(
    jumpChatRows(rows, "/p", new Set()).map((item) => item.id),
    ["4", "1"],
  );
});

test("the collapsed rail's ⌘1–9 shortcuts skip sub-Chats, which ride on their parent's icon", () => {
  const rows = [row("2", "1"), row("3"), row("1"), { ...row("4"), pinned: true }];
  assert.deepEqual(
    jumpChatRows(rows, "/p", new Set(), true).map((item) => item.id),
    ["4", "3", "1"],
  );
});

test("rail: sub-Chats ride on their nearest listed ancestor instead of getting their own icon", () => {
  const families = railFamilies([
    { scopeKey: "/a", row: row("1") },
    { scopeKey: "/a", row: row("2", "1") },
    { scopeKey: "/a", row: row("3", "2") },
    { scopeKey: "/a", row: row("4", "9") },
    { scopeKey: "/b", row: row("2", "1") },
  ]);
  assert.deepEqual(
    families.map(({ scopeKey, family }) => [scopeKey, family.map((chat) => chat.id)]),
    [
      ["/a", ["1", "2", "3"]],
      ["/a", ["4"]],
      ["/b", ["2"]],
    ],
  );
});
