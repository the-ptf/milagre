import assert from "node:assert/strict";
import test from "node:test";
import type { AppSettings } from "../../lib/settings";
import { sidebarMenuEntries } from "./sidebar-menu.ts";

type Row = { key: string; label: string; checked?: boolean; onSelect: () => void };
const rows = (entries: ReturnType<typeof sidebarMenuEntries>) => entries.filter((entry): entry is Row => typeof entry === "object" && "key" in entry);

test("the sidebar menu ticks the current layout and order, and each row saves that setting", () => {
  const patches: Partial<AppSettings>[] = [];
  const entries = sidebarMenuEntries({ chatList: "grouped", chatOrder: "recent" }, (patch) => patches.push(patch));
  assert.deepEqual(
    rows(entries).map((row) => [row.key, row.label, row.checked]),
    [
      ["layout-list", "List", false],
      ["layout-grouped", "By Project", true],
      ["layout-tree", "Tree", false],
      ["order-created", "Newest Chat first", false],
      ["order-recent", "Latest message first", true],
      ["order-free", "Free", false],
    ],
  );
  for (const row of rows(entries)) row.onSelect();
  assert.deepEqual(patches, [
    { chatList: "list" },
    { chatList: "grouped" },
    { chatList: "tree" },
    { chatOrder: "created" },
    { chatOrder: "recent" },
    { chatOrder: "free" },
  ]);
});
