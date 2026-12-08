import assert from "node:assert/strict";
import test from "node:test";
import { addFolder, emptyLayout, folderLines, placeItem, readLayout, toggleFolder } from "./sidebar-folders.ts";

test("folder membership and order survive changing modes, partial lists and reloads", () => {
  const keys = ["atlas", "studio", "release"];
  let layout = addFolder(emptyLayout(), "planning", " Planning ");
  layout = placeItem(layout, keys, "release", "planning", "inside");
  layout = placeItem(layout, keys, "studio", "planning", "inside");
  layout = placeItem(layout, keys, "studio", "release", "before");
  const closed = toggleFolder(layout, "planning");
  assert.deepEqual(
    folderLines(closed, keys).map((line) => line.key),
    ["planning", "atlas"],
  );
  assert.deepEqual(readLayout(JSON.stringify(closed)), closed);
  assert.deepEqual(
    folderLines(layout, ["atlas", "release"]).map((line) => line.key),
    ["planning", "release", "atlas"],
  );
  assert.deepEqual(
    folderLines(layout, [...keys, "new"]).map((line) => line.key),
    ["planning", "studio", "release", "atlas", "new"],
  );
  layout = placeItem(layout, keys, "studio", null, "after");
  assert.deepEqual(
    folderLines(layout, keys).map((line) => [line.key, line.parent]),
    [
      ["planning", undefined],
      ["release", "planning"],
      ["atlas", undefined],
      ["studio", undefined],
    ],
  );
});

test("invalid moves leave saved lists unchanged", () => {
  const tree = addFolder(emptyLayout(), "folder", "Notes");
  assert.equal(placeItem(tree, ["a"], "a", "gone", "before"), tree);
  assert.equal(placeItem(tree, ["a"], "a", "a", "inside"), tree);
  assert.equal(placeItem(tree, ["a"], "folder", "folder", "inside"), tree);
  assert.deepEqual(readLayout("bad"), emptyLayout());
});
