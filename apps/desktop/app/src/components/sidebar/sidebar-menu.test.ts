import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_APPEARANCE } from "@milagre/shared/appearance";
import type { AppSettings } from "../../lib/settings";
import { sidebarMenuEntries } from "./sidebar-menu.ts";

type Row = { key: string; label: string; checked?: boolean; onSelect: () => void };
const rows = (entries: ReturnType<typeof sidebarMenuEntries>) => entries.filter((entry): entry is Row => typeof entry === "object" && "key" in entry);

test("the sidebar menu ticks the current layout and order, and each row saves the same patch as Settings", () => {
  const patches: Partial<AppSettings>[] = [];
  const settings = { chatList: "list" as const, chatOrder: "created" as const, appearance: { ...DEFAULT_APPEARANCE, sidebarRows: "edge" as const } };
  const entries = sidebarMenuEntries(settings, (patch) => patches.push(patch));
  assert.deepEqual(
    rows(entries).map((row) => [row.key, row.label, row.checked]),
    [
      ["layout-list", "One list", false],
      ["layout-title-first", "Title first", true],
      ["layout-grouped", "By Project", false],
      ["layout-tree", "Tree", false],
      ["order-created", "Newest Chat first", true],
      ["order-recent", "Latest message first", false],
    ],
  );
  for (const row of rows(entries)) row.onSelect();
  assert.deepEqual(patches, [
    { chatList: "list", appearance: { ...settings.appearance, sidebarRows: "classic" } },
    { chatList: "list", appearance: { ...settings.appearance, sidebarRows: "edge" } },
    { chatList: "grouped" },
    { chatList: "tree" },
    { chatOrder: "created" },
    { chatOrder: "recent" },
  ]);
});
