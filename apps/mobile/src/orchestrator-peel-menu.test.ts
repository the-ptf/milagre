import { test } from "node:test";
import assert from "node:assert/strict";
import { peelSections } from "./orchestrator-peel-menu.ts";

const ids = (sections: ReturnType<typeof peelSections>) => sections.map((section) => section.items.map((item) => item.id));

test("the Peel lists Angelo's views with Chat checked, then Brain and settings", () => {
  const sections = peelSections({ name: "Angelo", needs: 0 });
  assert.deepEqual(ids(sections), [
    ["chat", "today", "routines"],
    ["assistant", "settings"],
  ]);
  assert.equal(sections[0]?.title, "View");
  assert.deepEqual(
    sections[0]?.items.map((item) => item.checked),
    [true, false, false],
  );
  assert.deepEqual(
    sections[1]?.items.map((item) => item.title),
    ["Brain", "Angelo settings"],
  );
});

test("waiting work comes first with its count", () => {
  const sections = peelSections({ name: "Nina", needs: 2 });
  assert.deepEqual(ids(sections), [["waiting"], ["chat", "today", "routines"], ["assistant", "settings"]]);
  assert.equal(sections[0]?.items[0]?.subtitle, "2 waiting");
  assert.equal(sections[2]?.items[1]?.title, "Nina settings");
});
