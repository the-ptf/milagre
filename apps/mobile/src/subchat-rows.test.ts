import { test } from "node:test";
import assert from "node:assert/strict";
import { hideSubchatRows, nestChatRows } from "./subchat-rows.ts";

const chat = (id: number, extra: { parent?: number; pinned?: boolean } = {}, path = "/p") => ({
  kind: "chat" as const,
  key: `mac|${path}#${id}`,
  chat: { id, ...extra },
});
const project = (path: string) => ({ kind: "project" as const, key: `mac|${path}` });

test("each Project's subchats sit under their parent; pinned rows keep their place", () => {
  const rows = [project("/p"), chat(9, { pinned: true }), chat(3, { parent: 1 }), chat(2), chat(1), chat(4, { parent: 3 }), project("/q"), chat(3, {}, "/q")];
  const nested = nestChatRows(rows, new Set());
  assert.deepEqual(
    nested.map((row) => [row.key, "subchat" in row ? row.subchat : undefined, "family" in row ? row.family?.count : undefined]),
    [
      ["mac|/p", undefined, undefined],
      ["mac|/p#9", undefined, undefined],
      ["mac|/p#1", undefined, 2],
      ["mac|/p#3", true, undefined],
      ["mac|/p#4", true, undefined],
      ["mac|/p#2", undefined, undefined],
      ["mac|/q", undefined, undefined],
      ["mac|/q#3", undefined, undefined],
    ],
  );
});

test("a folded family shows its parent alone, and a list without subchats comes back as it was", () => {
  const rows = [chat(2, { parent: 1 }), chat(1)];
  assert.deepEqual(
    nestChatRows(rows, new Set(["mac|/p#1"])).map((row) => row.key),
    ["mac|/p#1"],
  );
  const plain = [chat(1), chat(2)];
  assert.equal(nestChatRows(plain, new Set()), plain);
});

test("a grandchild sits one level deeper than its parent, and no row goes past the second level", () => {
  const rows = [chat(5, { parent: 4 }), chat(4, { parent: 2 }), chat(2, { parent: 1 }), chat(1)];
  const nested = nestChatRows(rows, new Set(["mac|/p#9"]));
  assert.deepEqual(
    nested.map((row) => [row.key, "depth" in row ? row.depth : undefined]),
    [
      ["mac|/p#1", undefined],
      ["mac|/p#2", 1],
      ["mac|/p#4", 2],
      ["mac|/p#5", 2],
    ],
  );
});

test("one list leaves Subchats inside their parent, with no family badge; a Subchat whose parent isn't listed stays", () => {
  const rows = [project("/p"), chat(3, { parent: 1 }), chat(2), chat(1), chat(4, { parent: 3 }), chat(7, { parent: 6 })];
  assert.deepEqual(
    hideSubchatRows(rows).map((row) => [row.key, "family" in row]),
    [
      ["mac|/p", false],
      ["mac|/p#2", false],
      ["mac|/p#1", false],
      ["mac|/p#7", false],
    ],
  );
});

test("one list carries a hidden Subchat's question or approval onto the parent it sits inside", () => {
  const asking = { ...chat(3, { parent: 2 }), mark: "waiting" };
  const rows = [chat(2, { parent: 1 }), { ...chat(1), mark: "idle" }, asking, chat(5)];
  assert.deepEqual(
    hideSubchatRows(rows).map((row) => [row.key, "mark" in row ? row.mark : undefined]),
    [
      ["mac|/p#1", "waiting"],
      ["mac|/p#5", undefined],
    ],
  );
});
