import assert from "node:assert/strict";
import test from "node:test";
import { OPEN_ARTIFACT, OPEN_PARADISE } from "./artifact-pages.ts";
import { OPEN_BROWSER, OPEN_TABS, chatHeaderSlots, chatInfoSection, phoneMenu, railMenuItems } from "./chat-header-slots.ts";

const designs = { id: OPEN_PARADISE, title: "Paradise" };
const artifact = { id: OPEN_ARTIFACT, title: "Artifact" };
const phone = { phone: true, pr: false, pages: [], browser: false, tabs: false, tabCount: 0 };

test("the phone header shows the PR and Designs before Browser, which moves into the menu", () => {
  const slots = chatHeaderSlots({ ...phone, pr: true, pages: [designs, artifact], browser: true });
  assert.deepEqual(slots.shown, ["pr", OPEN_PARADISE]);
  assert.deepEqual(slots.overflow, [OPEN_ARTIFACT, OPEN_BROWSER]);
});

test("without a PR, Designs and Browser take the two buttons", () => {
  assert.deepEqual(chatHeaderSlots({ ...phone, pages: [designs], browser: true }).shown, [OPEN_PARADISE, OPEN_BROWSER]);
});

test("the tab count is a button only from two tabs; one tab stays reachable from the menu", () => {
  assert.deepEqual(chatHeaderSlots({ ...phone, tabs: true, tabCount: 1 }), { shown: [], overflow: [OPEN_TABS] });
  assert.deepEqual(chatHeaderSlots({ ...phone, tabs: true, tabCount: 2 }).shown, [OPEN_TABS]);
});

test("Close keeps its place beside the menu on an Angelo Chat, moving optional actions into the menu", () => {
  const input = { ...phone, pr: true, browser: true, close: true };
  const slots = chatHeaderSlots(input);
  assert.deepEqual(slots.shown, ["pr"]);
  assert.deepEqual(
    phoneMenu([{ items: [] }], slots, { pr: 1, tabs: 0 })[0]?.items.map((item) => item.id),
    [OPEN_BROWSER],
  );
  const rail = chatHeaderSlots({ ...input, room: 3 });
  assert.deepEqual(rail.shown, ["pr"]);
  assert.deepEqual(railMenuItems([{ items: [{ id: "changes", title: "Changes" }] }], rail), []);
});

test("off the phone, Tabs, Browser and the PR each keep their button", () => {
  const slots = chatHeaderSlots({ ...phone, phone: false, pr: true, pages: [designs], browser: true, tabs: true, tabCount: 1 });
  assert.deepEqual(slots, { shown: [OPEN_TABS, OPEN_BROWSER, "pr"], overflow: [] });
});

test("the menu drops pages that have a button and lists the overflowed actions first", () => {
  const menu = [{ items: [{ id: "changes", title: "View changes" }, designs, artifact] }, { items: [{ id: "rename", title: "Rename" }] }];
  const slots = chatHeaderSlots({ ...phone, pr: true, pages: [designs, artifact], browser: true, tabs: true, tabCount: 3 });
  const ids = phoneMenu(menu, slots, { pr: 812, tabs: 3 }).map((section) => section.items.map((item) => item.id));
  assert.deepEqual(ids, [[OPEN_BROWSER, OPEN_TABS, "changes", OPEN_ARTIFACT], ["rename"]]);
});

test("on a side rail every page button that fits shows, the Chat's own items follow, and ⋯ keeps the rest", () => {
  const menu = [
    {
      items: [
        { id: "changes", title: "View changes", subtitle: "+3 −1" },
        designs,
        { id: "undo", title: "Undo changes" },
        { id: "link-hint", title: "Linked", disabled: true },
        { id: "agents", title: "Subagents", subtitle: "2" },
      ],
    },
    { items: [{ id: "rename", title: "Rename" }] },
  ];
  const slots = chatHeaderSlots({ ...phone, pr: true, pages: [designs], browser: true, tabs: true, tabCount: 1, room: 7 });
  assert.deepEqual(slots, { shown: ["pr", OPEN_PARADISE, OPEN_BROWSER, OPEN_TABS], overflow: [], room: 7 });
  const buttons = railMenuItems(menu, slots);
  assert.deepEqual(
    buttons.map((item) => item.id),
    ["changes", "agents"],
  );
  const ids = phoneMenu(menu, slots, { pr: 812, tabs: 1 }, buttons).map((section) => section.items.map((item) => item.id));
  assert.deepEqual(ids, [["undo", "link-hint"], ["rename"]]);
});

test("a short rail keeps the page buttons that fit beside ⋯ and moves the rest into it", () => {
  const slots = chatHeaderSlots({ ...phone, pr: true, pages: [designs, artifact], browser: true, room: 3 });
  assert.deepEqual(slots, { shown: ["pr", OPEN_PARADISE], overflow: [OPEN_ARTIFACT, OPEN_BROWSER], room: 3 });
  assert.deepEqual(railMenuItems([{ items: [{ id: "changes", title: "View changes" }] }], slots), []);
});

test("the phone title opens rename, the changes, the branch and the PR", () => {
  const sections = chatInfoSection({ phone: true, hasChat: true, home: false, diff: { added: 148, removed: 32 }, branch: "main", pr: { number: 812 } });
  assert.deepEqual(
    sections[0]?.items.map((item) => [item.id, item.title]),
    [
      ["rename", "Rename"],
      ["changes", "View changes"],
      ["branch", "main"],
      ["pr", "Pull request #812"],
    ],
  );
  assert.deepEqual(chatInfoSection({ phone: false, hasChat: true, home: false, diff: null, branch: "main", pr: null }), []);
});
