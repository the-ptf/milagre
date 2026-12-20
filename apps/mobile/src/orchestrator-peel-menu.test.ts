import { test } from "node:test";
import assert from "node:assert/strict";
import { peelSections } from "./orchestrator-peel-menu.ts";

const profile = (sections: ReturnType<typeof peelSections>) => sections[0]?.items[0]?.subtitle;
const ids = (sections: ReturnType<typeof peelSections>) => sections.map((section) => section.items.map((item) => item.id));

test("the Peel lists desktop's Angelo menu with Chat as the checked view", () => {
  const sections = peelSections({ name: "Angelo", needs: 0, projects: 3, board: true });
  assert.deepEqual(ids(sections), [["profile"], ["chat", "today", "board", "routines"], ["assistant", "settings"]]);
  assert.equal(profile(sections), "3 Projects");
  assert.equal(sections[1]?.title, "View");
  assert.deepEqual(
    sections[1]?.items.map((item) => item.checked),
    [true, false, false, false],
  );
  assert.deepEqual(
    sections[2]?.items.map((item) => item.title),
    ["Brain", "Angelo settings"],
  );
});

test("a hidden board drops Board, and waiting work adds its count and a way to it", () => {
  const sections = peelSections({ name: "Nina", needs: 2, projects: 1, board: false });
  assert.deepEqual(ids(sections), [
    ["profile", "waiting"],
    ["chat", "today", "routines"],
    ["assistant", "settings"],
  ]);
  assert.deepEqual(sections[2]?.items[0], { id: "assistant", title: "Brain", systemImage: "brain" });
  assert.equal(sections[2]?.items[1]?.title, "Nina settings");
  assert.equal(profile(sections), "1 Project · 2 waiting for you");
});

test("before the Projects are read the profile row says only what is known", () => {
  assert.equal(profile(peelSections({ name: "Angelo", needs: 0, projects: null, board: true })), undefined);
  assert.equal(profile(peelSections({ name: "Angelo", needs: 1, projects: null, board: true })), "1 waiting for you");
});
