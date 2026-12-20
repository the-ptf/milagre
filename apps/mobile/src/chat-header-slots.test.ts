import assert from "node:assert/strict";
import test from "node:test";
import { ASSISTANT_TASK_ID } from "@milagre/shared/orchestrator";
import { OPEN_ARTIFACT, OPEN_PARADISE } from "./artifact-pages.ts";
import { OPEN_BROWSER, OPEN_TABS, chatHeaderSlots, chatInfoSection, phoneMenu } from "./chat-header-slots.ts";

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

test("the phone keeps the Tabs button visible even after closing the other tabs", () => {
  assert.deepEqual(chatHeaderSlots({ ...phone, tabs: true, tabCount: 1 }), { shown: [OPEN_TABS], overflow: [] });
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
});

test("off the phone, Tabs, Browser and the PR each keep their button", () => {
  const slots = chatHeaderSlots({ ...phone, phone: false, pr: true, pages: [designs], browser: true, tabs: true, tabCount: 1 });
  assert.deepEqual(slots, { shown: [OPEN_TABS, OPEN_BROWSER, "pr"], overflow: [] });
});

test("in a side column every action keeps a button, Designs and the Artifact too, even on the phone", () => {
  const slots = chatHeaderSlots({ ...phone, column: true, pr: true, pages: [designs, artifact], browser: true });
  assert.deepEqual(slots, { shown: [OPEN_BROWSER, "pr", OPEN_PARADISE, OPEN_ARTIFACT], overflow: [] });
  assert.deepEqual(chatHeaderSlots({ ...phone, phone: false, column: true, pages: [designs, artifact] }).shown, [OPEN_PARADISE, OPEN_ARTIFACT]);
  const menu = [{ items: [{ id: "changes", title: "View changes" }, designs, artifact] }];
  assert.deepEqual(
    phoneMenu(menu, slots, { pr: 1, tabs: 0 })[0]?.items.map((item) => item.id),
    ["changes"],
  );
});

test("the menu drops pages that have a button and lists the overflowed actions first", () => {
  const menu = [{ items: [{ id: "changes", title: "View changes" }, designs, artifact] }, { items: [{ id: "rename", title: "Rename" }] }];
  const slots = chatHeaderSlots({ ...phone, pr: true, pages: [designs, artifact], browser: true, tabs: true, tabCount: 3 });
  assert.deepEqual(slots.shown, [OPEN_TABS, "pr"]);
  const ids = phoneMenu(menu, slots, { pr: 812, tabs: 3 }).map((section) => section.items.map((item) => item.id));
  assert.deepEqual(ids, [[OPEN_BROWSER, "changes", OPEN_PARADISE, OPEN_ARTIFACT], ["rename"]]);
});

test("Brain has a fixed title while Angelo's Project runners can still be renamed", () => {
  const info = (hidden: boolean) =>
    chatInfoSection({ phone: true, chat: { orchestrator: { taskId: ASSISTANT_TASK_ID, hidden } }, home: true, diff: null, branch: "", pr: null });
  assert.deepEqual(info(true), []);
  assert.equal(info(false)[0]?.items[0]?.id, "rename");
});

test("the phone title opens rename, the changes, the branch and the PR", () => {
  const sections = chatInfoSection({ phone: true, chat: {}, home: false, diff: { added: 148, removed: 32 }, branch: "main", pr: { number: 812 } });
  assert.deepEqual(
    sections[0]?.items.map((item) => [item.id, item.title]),
    [
      ["rename", "Rename"],
      ["changes", "View changes"],
      ["branch", "main"],
      ["pr", "Pull request #812"],
    ],
  );
  assert.deepEqual(chatInfoSection({ phone: false, chat: {}, home: false, diff: null, branch: "main", pr: null }), []);
});
