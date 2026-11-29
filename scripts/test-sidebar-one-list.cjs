const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { useAsyncMiddleware } = require("./async-middleware.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import SidebarNav from "/src/components/SidebarNav";
import { SettingsPanel } from "/src/components/Settings";
import { updateSettings } from "/src/lib/settings";
import { DEFAULT_APPEARANCE } from "@milagre/shared/appearance";
import { DESKTOP_CHAT_ROW_SHOW } from "@milagre/shared/chat-row";
import "/src/styles.css";
const minutes = (count) => Date.now() - count * 60000;
const session = (id, body, age, extra = {}) => ({ id, worktree_id: 1, agent_name: "Claude", status: "Idle", summary: { count: 1, firstId: id, lastId: id, titleLine: body, lastAt: minutes(age) }, ...extra });
const state = (sessions) => ({
  sessions: Object.fromEntries(sessions.map((one) => [one.id, one])),
  worktrees: { 1: { id: 1, name: "main", path: "/work/x" } },
  messages: sessions.map((one) => ({ id: one.id, session_id: one.id, role: "user", body: one.summary.titleLine })),
});
const states = {
  "/work/shop": state([
    session(7, "Older shop chat", 180),
    session(8, "Shop chat", 5),
    session(9, "Pinned shop chat", 400, { pinned: true, pin_order: 1 }),
    session(6, "Done shop chat", 90, { done_at: minutes(60) }),
    session(5, "Snoozed shop chat", 20, { snoozed_until: Date.now() + 45 * 60000 }),
  ]),
  "/work/api": state([session(4, "API chat", 30, { unread: true })]),
};
window.milagre = {
  listRecentProjects: async () => [
    { path: "/work/atlas", name: "atlas" },
    { path: "/work/shop", name: "shop" },
    { path: "/work/api", name: "api" },
  ],
  listProjects: async () => [],
  listNamedLinks: async () => [],
  getProjectImage: async () => null,
  listEditors: async () => [],
  readProject: async (path) => ({ path, name: path, state: states[path] }),
  onProjectState: () => () => {},
  onLinkState: () => () => {},
  patchChat: async (...args) => {
    (window.patches ??= []).push(args);
  },
};
localStorage.removeItem("milagre.sidebarClosedScopes");
localStorage.removeItem("milagre-settings");
// Branch on: the One list's rows still never show it.
updateSettings({ chatRowShow: { ...DESKTOP_CHAT_ROW_SHOW, branch: true, lastActivity: true } });
// Appearance › Sidebar rows: Title first (design Alt A) for most of the checks; Classic is checked at the end.
updateSettings({ appearance: { ...DEFAULT_APPEARANCE, sidebarRows: "edge" } });
updateSettings({ snoozePresets: [{ kind: "after", minutes: 60 }, { kind: "after", minutes: 180 }, { kind: "at", day: "tomorrow", time: "09:00" }] });
window.updateSettings = updateSettings;
window.DEFAULT_APPEARANCE = DEFAULT_APPEARANCE;
function Fixture() {
  return (
    <div style={{ display: "flex", gap: 12, height: "100vh", padding: "60px 12px 12px" }}>
      <SidebarNav fill workspaceName="atlas" projectPath="/work/atlas" recents={[{ id: "1", label: "Fix the login flow", mark: "running", details: { lastAt: minutes(60), branch: "fix-login", diff: { added: 142, removed: 38 }, pullRequests: [{ number: 980, title: "Fix the login redirect loop", url: "https://github.com/example/atlas/pull/980", state: "OPEN" }] } }]} activeId="1" />
      <main style={{ flex: 1, minWidth: 0 }}><SettingsPanel section="general" models={[]} update={null} /></main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
`;

const card = (label) => `document.querySelector('[role="radiogroup"][aria-label="Chat list"] [aria-label=${JSON.stringify(label)}]')`;
const row = (id) => `document.querySelector('[data-chat-list-flat] [data-chat-id="${id}"]')`;
const checked = `document.querySelector('[role="radiogroup"][aria-label="Chat list"] [aria-checked="true"]')?.getAttribute("aria-label")`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  app.setPath("userData", fs.mkdtempSync(path.join(require("node:os").tmpdir(), "milagre-one-list-")));
  await app.whenReady();
  const window = new BrowserWindow({ width: 1280, height: 640, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = async (source) => {
    try {
      return await window.webContents.executeJavaScript(source);
    } catch (error) {
      throw new Error(`${error.message}\n  in: ${source.replace(/\s+/g, " ").slice(0, 220)}`, { cause: error });
    }
  };
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = async (source) => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${source}`);
  };
  const screenshot = async (name) => {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    window.webContents.invalidate();
    await delay(300);
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, name + ".png"), (await window.webContents.capturePage()).toPNG());
  };
  const rows = (container) =>
    evaluate(
      `[...document.querySelectorAll(${JSON.stringify(container + " [data-chat-id]")})].map((node) => [node.querySelector("[data-chat-title]").textContent.trim(), node.querySelector("[data-chat-project]")?.textContent.trim() ?? null])`,
    );
  const choose = async (label) => {
    await evaluate(`${card(label)}.click()`);
    await waitFor(`${checked} === ${JSON.stringify(label)}`);
  };
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 4`);

    assert.equal(await evaluate(checked), "Title first", "Settings › General shows the Title first card picked");
    assert.equal(await evaluate(`document.querySelectorAll("[data-sidebar-scope]").length`), 0, "No Project groups");
    assert.equal(await evaluate(`document.querySelectorAll("[data-sidebar-chats]").length`), 0, "No Chats group without a Chat without a Project");
    assert.equal(await evaluate(`document.querySelectorAll("[data-chats-divider]").length`), 0, "No divider without the Chats group");
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-scope-toggle]")].filter((node) => !node.closest("[data-sidebar-chats]")).length`),
      0,
      "No Project headers to fold",
    );
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-chat-list-flat]")].filter((node) => !node.closest("[data-sidebar-chats]")).length`),
      1,
      "One flat list",
    );

    await waitFor(`document.querySelectorAll("[data-all-pinned] [data-chat-id]").length === 1`);
    assert.equal(await evaluate(`document.querySelector("[data-all-pinned] p")`), null, "One list pins have no Pinned heading");
    assert.equal(
      await evaluate(
        `!!(document.querySelector("[data-sidebar-search]").compareDocumentPosition(document.querySelector("[data-all-pinned] [data-chat-id]")) & Node.DOCUMENT_POSITION_FOLLOWING)`,
      ),
      true,
      "Pinned Chats lead the list, right under Search",
    );
    assert.deepEqual(
      (await rows("[data-all-pinned]")).map(([title, project]) => [title.includes("Pinned shop chat"), project]),
      [[true, "shop"]],
      "The pinned Chat leads, with its Project on its second line",
    );

    const expected = [
      ["Shop chat", "shop"],
      ["API chat", "api"],
      ["Fix the login flow", "atlas"],
      ["Older shop chat", "shop"],
    ];
    const flat = await rows("[data-chat-list-flat]");
    assert.deepEqual(
      flat.map(([, project]) => project),
      expected.map(([, project]) => project),
      "One list: latest activity first, across Projects",
    );
    flat.forEach(([title], index) => assert.ok(title.includes(expected[index][0]), `row ${index} is ${expected[index][0]}, not ${title}`));
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-chat-list-flat] [data-chat-id]")].every((row) => {
        const line = row.querySelector("[data-chat-line]");
        return line && line.firstElementChild.querySelector("[data-chat-project]");
      })`),
      true,
      "The Project is the first item of every second line",
    );

    const inbox = await evaluate(`[...document.querySelectorAll("[data-chat-list-flat] [data-chat-id], [data-all-pinned] [data-chat-id]")].map((row) => ({
      icon: !!row.querySelector("[data-chat-line] [data-chat-project-icon]") && !row.querySelector("[data-row] [data-chat-project-icon]"),
      actions: !!row.querySelector('[aria-label="Chat actions"]'),
      branch: !!row.querySelector("[data-chat-branch]"),
      mono: [...row.querySelectorAll("[data-chat-line] *")].some((node) => /mono/i.test(getComputedStyle(node).fontFamily)),
    }))`);
    assert.equal(inbox.length, 5);
    assert.ok(
      inbox.every((row) => row.icon),
      "Every row names its Project with its icon on line two, not before the title",
    );
    assert.ok(
      inbox.every((row) => !row.actions),
      "No ⋯ button on One list rows",
    );
    assert.ok(
      inbox.every((row) => !row.branch),
      "No branch on One list rows, even with Branch on",
    );
    assert.ok(
      inbox.every((row) => !row.mono),
      "No monospace on the second line",
    );
    assert.equal(await evaluate(`${row(1)}.querySelector("[data-chat-time] [data-mark]")?.dataset.mark`), "running");
    assert.equal(await evaluate(`!!${row(1)}.querySelector("[data-chat-ago]")`), false, "A running row shows its spinner, not its time");
    assert.equal(await evaluate(`!!${row(1)}.querySelector("[data-chat-status]")`), false, "The second line says no state");
    const pr = `${row(1)}.querySelector("[data-chat-pr]")`;
    assert.equal(await evaluate(`${pr}.textContent`), "980");
    assert.match(await evaluate(`${pr}.className`), /\btext-green-ink\b/);
    assert.equal(
      await evaluate(`Math.round(${row(1)}.querySelector("[data-chat-line]").getBoundingClientRect().right - ${pr}.getBoundingClientRect().right)`),
      0,
      "The PR ends on line two's right edge",
    );
    await evaluate(`${pr}.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))`);
    await waitFor(`!!document.querySelector("[role=tooltip] [data-chat-pr-tooltip]")`);
    assert.equal(await evaluate(`document.querySelector("[role=tooltip] [data-chat-pr-tooltip]").textContent`), "#980Fix the login redirect loop");
    assert.match(await evaluate(`getComputedStyle(document.querySelector("[role=tooltip] [data-chat-pr-tooltip] .font-mono")).fontFamily`), /mono/i);
    await screenshot("one-list-pr-tooltip");
    await evaluate(`${pr}.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body }))`);
    assert.equal(await evaluate(`!!${row(6)}`), false, "A Done Chat leaves the list");
    assert.equal(await evaluate(`document.querySelector("[data-done-count]")?.textContent`), "1");
    assert.equal(await evaluate(`!!document.querySelector('[data-done-row="6"]')`), false, "The Done section starts folded");
    await evaluate(`document.querySelector("[data-done-toggle]").click()`);
    await waitFor(`!!document.querySelector('[data-done-row="6"]')`);
    await screenshot("one-list-done-open");
    assert.match(await evaluate(`document.querySelector('[data-done-row="6"] [data-done-countdown]').textContent`), /^2[23]:\d\d$/);
    await evaluate(`document.querySelector('[data-done-row="6"] [data-done-reopen]').click()`);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 6, { done: false }]);
    await waitFor(`!!${row(6)} && !document.querySelector('[data-done-row="6"]')`);
    assert.equal(await evaluate(`!!${row(7)}.querySelector("[data-chat-done]")`), true);
    await evaluate(`${row(7)}.querySelector("[data-chat-done]").click()`);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 7, { done: true, unread: false }]);
    await waitFor(`!${row(7)} && !!document.querySelector('[data-done-row="7"]')`);
    await waitFor(`[...document.querySelectorAll("[role=status], [data-chat-toast]")].some((node) => node.textContent.includes("Moved to Done"))`);
    assert.equal(
      await evaluate(`(() => {
        const toast = document.querySelector("[data-chat-toast]").getBoundingClientRect();
        const aside = document.querySelector("aside").getBoundingClientRect();
        return toast.left >= aside.right && !!document.querySelector("[data-toast]:popover-open [data-chat-toast]");
      })()`),
      true,
      "the toast joins the Chat's toast stack, beside the sidebar",
    );
    await screenshot("one-list-done-toast");
    const undoKey = (shift) =>
      evaluate(`(() => {
        const mac = /Mac/.test(navigator.userAgent);
        const init = { key: ${JSON.stringify(shift ? "Z" : "z")}, shiftKey: ${shift}, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true };
        return document.body.dispatchEvent(new KeyboardEvent("keydown", init));
      })()`);
    await undoKey(false);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 7, { done: false }]);
    await waitFor(`!!${row(7)} && document.querySelector("[data-chat-toast]")?.textContent.includes("Back in Chats")`);
    assert.equal(await evaluate(`!!document.querySelector("[data-chat-toast-redo]")`), true, "the undone toast offers Redo");
    await undoKey(true);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 7, { done: true, unread: false }]);
    await waitFor(`!${row(7)} && document.querySelector("[data-chat-toast]")?.textContent.includes("Moved to Done")`);
    const done7 = `document.querySelector('[data-done-row="7"]')`;
    assert.equal(
      await evaluate(
        `Math.abs(${done7}.querySelector("[data-done-countdown]").getBoundingClientRect().top - ${done7}.querySelector("[data-chat-title]").getBoundingClientRect().top) < 6`,
      ),
      true,
      "the countdown sits on the title's line",
    );
    assert.equal(await evaluate(`${done7}.querySelector("[data-done-reopen]").textContent`), "", "Reopen is icon-only");
    assert.match(await evaluate(`${done7}.querySelector("[data-done-reopen]").getAttribute("aria-label")`), /^Reopen /);

    assert.equal(await evaluate(`!!${row(5)}`), false, "A snoozed Chat leaves the list");
    assert.equal(await evaluate(`document.querySelector("[data-snoozed-count]")?.textContent`), "1");
    assert.match(await evaluate(`document.querySelector('[data-snoozed-row="5"] [data-snoozed-label]').textContent`), /^4[45]m$/);
    assert.equal(
      await evaluate(
        `document.querySelector("[data-snoozed-section]").getBoundingClientRect().bottom <= document.querySelector("[data-done-section]").getBoundingClientRect().top`,
      ),
      true,
      "Snoozed sits above Done",
    );
    assert.equal(await evaluate(`${row(8)}.querySelector("[data-chat-snooze]")?.getAttribute("aria-label")`), "Snooze Shop chat");
    await evaluate(`${row(8)}.querySelector("[data-chat-snooze]").click()`);
    await waitFor(`!!document.querySelector('[data-snooze-menu] [data-snooze-choice="after:60"]')`);
    assert.equal(
      await evaluate(`document.querySelector("[data-snooze-menu] [data-snooze-choice]").textContent.startsWith("In 1 hour")`),
      true,
      "the soonest choice comes first",
    );
    await screenshot("one-list-snooze-menu");
    const beforeSnooze = Date.now();
    await evaluate(`document.querySelector('[data-snooze-menu] [data-snooze-choice="after:60"]').click()`);
    const snoozePatch = await evaluate(`window.patches.at(-1)`);
    assert.deepEqual(snoozePatch.slice(0, 2), ["/work/shop", 8]);
    assert.ok(Math.abs(snoozePatch[2].snoozed_until - (beforeSnooze + 3_600_000)) < 10_000, `an hour from now: ${JSON.stringify(snoozePatch)}`);
    await waitFor(`!document.querySelector("[data-snooze-menu]") && !${row(8)} && !!document.querySelector('[data-snoozed-row="8"]')`);
    assert.deepEqual(
      await evaluate(`[...document.querySelectorAll("[data-snoozed-row]")].map((node) => node.dataset.snoozedRow)`),
      ["5", "8"],
      "soonest wake first",
    );
    await waitFor(`document.querySelector("[data-chat-toast]")?.textContent.includes("Snoozed")`);
    await screenshot("one-list-snoozed");
    assert.equal(await evaluate(`document.querySelector('[data-snoozed-row="8"] [data-snoozed-wake]').textContent`), "", "Wake is icon-only");
    await evaluate(`document.querySelector('[data-snoozed-row="8"] [data-snoozed-wake]').click()`);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 8, { snoozed_until: false }]);
    await waitFor(`!!${row(8)} && !document.querySelector('[data-snoozed-row="8"]')`);
    await evaluate(
      `(() => { const r = ${row(8)}.querySelector("[data-row]").getBoundingClientRect(); ${row(8)}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 })); })()`,
    );
    await waitFor(`!!document.querySelector("[data-chat-menu]")`);
    await evaluate(`document.querySelector('[data-chat-menu] [data-sub="snooze"]').click()`);
    await waitFor(`!!document.querySelector('[data-chat-submenu="snooze"] [data-sub-choice="after:180"]')`);
    assert.equal(
      await evaluate(`document.querySelector('[data-chat-submenu="snooze"] [data-sub-choice]').textContent.startsWith("In 1 hour")`),
      true,
      "the menu offers the same Snooze options",
    );
    await evaluate(`document.querySelector("[data-chat-menu]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector("[data-chat-menu]")`);
    await evaluate(`${row(8)}.querySelector("[data-chat-snooze]").click()`);
    await waitFor(`!!document.querySelector('[data-snooze-menu] [data-snooze-choice="after:180"]')`);
    const beforeMenu = Date.now();
    await evaluate(`document.querySelector('[data-snooze-menu] [data-snooze-choice="after:180"]').click()`);
    const menuPatch = await evaluate(`window.patches.at(-1)`);
    assert.ok(Math.abs(menuPatch[2].snoozed_until - (beforeMenu + 3 * 3_600_000)) < 10_000, `three hours from now: ${JSON.stringify(menuPatch)}`);
    await waitFor(`!document.querySelector("[data-snooze-menu]") && !${row(8)} && !!document.querySelector('[data-snoozed-row="8"]')`);
    await undoKey(false);
    assert.deepEqual(await evaluate(`window.patches.at(-1)`), ["/work/shop", 8, { snoozed_until: false }]);
    await waitFor(`!!${row(8)} && !document.querySelector('[data-snoozed-row="8"]')`);
    assert.equal(await evaluate(`${row(4)}.querySelector("[data-chat-ago]")?.textContent`), "30m");
    const ago = await evaluate(`${row(4)}.querySelector("[data-chat-ago]").className`);
    assert.ok(/\btext-ink\b/.test(ago) && /\bfont-medium\b/.test(ago) && !ago.includes("accent"), `unread time: ${ago}`);
    assert.equal(await evaluate(`!!${row(4)}.querySelector('[data-chat-time] [data-mark="unread"]')`), true, "The unread dot follows the time");
    assert.equal(await evaluate(`getComputedStyle(${row(4)}.querySelector("[data-chat-title]").parentElement).fontWeight`), "500");
    assert.match(await evaluate(`${row(4)}.querySelector("[data-chat-title]").parentElement.className`), /\btext-ink\b/);
    assert.equal(await evaluate(`getComputedStyle(${row(8)}.querySelector("[data-chat-title]").parentElement).fontWeight`), "500");
    assert.equal(await evaluate(`Math.round(${row(4)}.querySelector("[data-row]").getBoundingClientRect().height)`), 54);
    assert.equal(await evaluate(`!!document.querySelector('[data-all-pinned] [data-chat-id="9"] [data-chat-pinned]')`), true, "Pinned rows show a pin");
    await evaluate(
      `(() => { const r = ${row(8)}.querySelector("[data-row]").getBoundingClientRect(); ${row(8)}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 })); })()`,
    );
    await waitFor(`!!document.querySelector("[data-chat-menu]")`);
    // With no Project headings in One list, a row's menu is the way to its Project's Designs page.
    await evaluate(`window.addEventListener("milagre:design-library", (event) => (window.libraryOpened = event.detail), { once: true })`);
    await evaluate(`[...document.querySelectorAll("[data-chat-menu] button")].find((button) => button.textContent === "Designs").click()`);
    await waitFor(`window.libraryOpened?.projectKey === "/work/shop" && window.libraryOpened.name === "shop" && !document.querySelector("[data-chat-menu]")`);
    await evaluate(
      `${row(8)}.querySelector("[data-row]").focus(); ${row(8)}.querySelector("[data-row]").dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }))`,
    );
    await waitFor(`!!document.querySelector("[data-chat-menu]")`);
    await evaluate(`document.querySelector("[data-chat-menu]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector("[data-chat-menu]")`);
    assert.equal(await evaluate(`document.querySelector("[data-one-list-header]")`), null, "No All Chats header");
    assert.deepEqual(
      await evaluate(`[...document.querySelectorAll("[data-sidebar-search] button")].map((button) => button.getAttribute("aria-label"))`),
      ["Filters", "Add Project", "New chat"],
      "Filters, Add Project and New chat sit beside Search",
    );
    await screenshot("one-list");

    const search = (text) =>
      evaluate(
        `(() => { const input = document.querySelector('[data-sidebar-search] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
    await search("shop");
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 3`);
    assert.deepEqual(
      (await rows("[data-chat-list-flat]")).map(([title]) => title.includes("Pinned shop chat")),
      [true, false, false],
      "A Project name matches all its Chats, pinned first",
    );
    assert.equal(await evaluate(`document.querySelector("[data-all-pinned]")`), null, "Search shows one list of matches");
    await search("LOGIN");
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 1`);
    assert.ok((await rows("[data-chat-list-flat]"))[0][0].includes("Fix the login flow"), "Titles match without case");
    await search("fix-log");
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 1`);
    await search("nothing like this");
    await waitFor(`document.querySelector("[data-sidebar-search-empty]")?.textContent === "No Chats match your search."`);
    await evaluate(`document.querySelector('[data-sidebar-search] input').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(
      `document.querySelector('[data-sidebar-search] input').value === "" && document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 4`,
    );

    await choose("By Project");
    await waitFor(`document.querySelectorAll("[data-sidebar-scope]").length === 3`);
    assert.equal(await evaluate(`document.querySelector("[data-all-pinned] p")?.textContent`), "Pinned", "Project groups keep the Pinned heading");
    await search("api");
    await waitFor(
      `document.querySelectorAll("[data-sidebar-scope]").length === 0 && document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 1`,
    );
    await search("");
    await waitFor(`document.querySelectorAll("[data-sidebar-scope]").length === 3`);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll("[data-sidebar-scope]")].map((node) => node.dataset.sidebarScope)`), [
      "/work/atlas",
      "/work/shop",
      "/work/api",
    ]);
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-chat-list-flat]")].filter((node) => !node.closest("[data-sidebar-chats]")).length`),
      0,
      "The flat list is gone",
    );
    assert.equal(await evaluate(`document.querySelectorAll("[data-inbox-row]").length`), 0, "Grouped rows keep their own look");
    assert.equal(JSON.parse(await evaluate(`localStorage.getItem("milagre-settings")`)).chatList, "grouped", "Grouped by Project is saved");
    await screenshot("grouped");

    await choose("One list");
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 4`);
    assert.equal(await evaluate(`document.querySelectorAll("[data-sidebar-scope]").length`), 0);
    await evaluate(`window.updateSettings({ appearance: { ...window.DEFAULT_APPEARANCE, sidebarRows: "classic" } })`);
    await waitFor(`${checked} === "One list"`);
    await waitFor(`!!${row(1)}.querySelector("[data-row] [data-chat-project-icon]")`);
    assert.equal(await evaluate(`Math.round(${row(1)}.querySelector("[data-row]").getBoundingClientRect().height)`), 50);
    assert.equal(await evaluate(`${row(1)}.querySelector("[data-chat-pr]").textContent`), "#980");
    assert.match(await evaluate(`${row(4)}.querySelector("[data-chat-ago]").className`), /text-accent/);
    await screenshot("one-list-classic");
    assert.equal(JSON.parse(await evaluate(`localStorage.getItem("milagre-settings")`)).chatList, "list");

    assert.deepEqual(errors, []);
    console.log(
      "PASS: the One list sidebar leads with pinned Chats (no Pinned heading) under a Search row with Filters, Add Project and New chat, searches Chats by title, branch and Project in both views, and lists every other Chat in one latest-first list of inbox rows (Project icon, title with time, spinner or unread dot, Project leading the second line, no branch or ⋯ button, menu on right-click and Shift-F10, opening the Chat's Project Designs page), and Settings › General switches to Project groups and back",
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors);
    await screenshot("failure").catch(() => {});
    app.exit(1);
  }
}

async function main() {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
    cacheDir: path.resolve(__dirname, "../node_modules/.vite-sidebar-one-list"),
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "sidebar-one-list-fixture",
        resolveId(id) {
          if (id === "/__sidebar-one-list.tsx") return id;
        },
        load(id) {
          if (id === "/__sidebar-one-list.tsx") return fixture;
        },
        configureServer(server) {
          useAsyncMiddleware(server.middlewares, async (request, response, next) => {
            if (request.url !== "/__sidebar-one-list") return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              await server.transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/__sidebar-one-list.tsx"></script></body></html>',
              ),
            );
          });
        },
      },
    ],
  });
  try {
    await server.listen();
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require("node:child_process").spawn(require("electron"), [path.resolve(__filename), `${server.resolvedUrls.local[0]}__sidebar-one-list`], {
      env,
      stdio: "inherit",
    });
    process.exitCode = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await server.close();
  }
}
(process.versions.electron ? browserChecks() : main()).catch((error) => {
  console.error(error);
  if (process.versions.electron) require("electron").app.exit(1);
  else process.exitCode = 1;
});
