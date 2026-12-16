const assert = require("node:assert/strict");
const path = require("node:path");
const { fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import SidebarNav from "/src/components/SidebarNav";
import { SettingsPanel } from "/src/components/Settings";
import { updateSettings } from "/src/lib/settings";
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
  "/work/api": state([
    session(4, "API chat", 30, { unread: true }),
    ...(new URLSearchParams(location.search).has("long") ? Array.from({ length: 300 }, (_, index) => session(100 + index, \`Long list chat \${index}\`, 1000 + index)) : []),
  ]),
};
const remoteState = (id, body, path) => ({ ...state([session(id, body, id - 19)]), worktrees: { 1: { id: 1, name: path.split("/").pop(), path } } });
const atlasStates = { "c-atlas|/work/cart": remoteState(21, "Cart totals", "/work/cart/.w/totals"), "c-atlas|/work/docs": remoteState(22, "Docs guide", "/work/docs/.w/guide") };
const atlas = new Proxy({
  listRecentProjects: async () => [{ path: "c-atlas|/work/cart", name: "cart" }, { path: "c-atlas|/work/docs", name: "docs" }],
  listProjects: async () => [{ id: "s-cart", path: "c-atlas|/work/cart", name: "cart" }, { id: "s-docs", path: "c-atlas|/work/docs", name: "docs" }],
  listNamedLinks: async () => [],
  readProject: async (path) => ({ path, name: path.split("/").pop(), state: atlasStates[path] }),
}, { get(target, key) { return target[key] ?? (String(key).startsWith("on") ? () => () => {} : async () => null); } });
const remote = new URLSearchParams(location.search).has("remote");
const atlasView = { id: "c-atlas", name: "atlas", hostId: "atlas-host", relayHost: "relay.milagre.cloud", state: "online", route: "lan", lastSeen: Date.now(), addedAt: 1, message: null, lan: true, lanRoutes: [] };
window.milagre = {
  ...(remote ? { on: () => atlas, computers: { list: async () => ({ thisMac: "victor-mbp", computers: [atlasView] }) }, onComputersChanged: () => () => {} } : {}),
  fleetSetting: async () => false,
  onFleetSetting: () => () => {},
  listRecentProjects: async () => [
    { path: "/work/atlas", name: "atlas" },
    { path: "/work/shop", name: "shop" },
    { path: "/work/api", name: "api" },
  ],
  listProjects: async () => [
    { id: "p-shop", path: "/work/shop", name: "shop" },
    { id: "p-api", path: "/work/api", name: "api" },
  ],
  getLinks: async () => [...(window.links ??= [])],
  onLinksChanged: () => () => {},
  addLink: async (a, b) => {
    (window.links ??= []).push({ id: "l1", a, b, created_at: "" });
    return [...window.links];
  },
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
updateSettings({ chatRowShow: { ...DESKTOP_CHAT_ROW_SHOW, branch: true, lastActivity: true }, otherComputers: remote });
updateSettings({ snoozePresets: [{ kind: "after", minutes: 60 }, { kind: "after", minutes: 180 }, { kind: "at", day: "tomorrow", time: "09:00" }] });
window.updateSettings = updateSettings;
function Fixture() {
  return (
    <div style={{ display: "flex", gap: 12, height: "100vh", padding: "60px 12px 12px" }}>
      <SidebarNav fill scopeChatActions={() => ({ onRename: (id, title) => (window.renames ??= []).push([id, title]) })} workspaceName="atlas" projectPath="/work/atlas" recents={[{ id: "1", label: "Fix the login flow", mark: "running", details: { lastAt: minutes(60), branch: "fix-login", diff: { added: 142, removed: 38 }, pullRequests: [{ number: 980, title: "Fix the login redirect loop", url: "https://github.com/example/atlas/pull/980", state: "OPEN" }] } }]} activeId="1" />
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
  tempProfile(app, "milagre-one-list-");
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
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { delayMs: 300, invalidate: true });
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

    assert.equal(await evaluate(checked), "List", "Settings › General shows the List card picked");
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
      await evaluate(`document.querySelector("aside [data-chat-id]") === document.querySelector("[data-all-pinned] [data-chat-id]")`),
      true,
      "Pinned Chats lead the list",
    );
    assert.equal(await evaluate(`document.querySelector('aside input[type="search"]')`), null, "The sidebar has no search field");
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
    // A running Chat's transcript follows its output; that scroll can't move the row, so the menu stays.
    await evaluate(`document.querySelector("main").dispatchEvent(new Event("scroll"))`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(await evaluate(`!!document.querySelector("[data-chat-menu]")`), true, "A scroll elsewhere keeps the row menu open");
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
    await evaluate(
      `${row(8)}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: ${row(8)}.getBoundingClientRect().left + 20, clientY: ${row(8)}.getBoundingClientRect().top + 10 }))`,
    );
    await waitFor(`!!document.querySelector("[data-chat-menu]")`);
    await evaluate(`${row(8)}.closest("aside").dispatchEvent(new Event("scroll"))`);
    await waitFor(`!document.querySelector("[data-chat-menu]")`);

    const middle = (id) =>
      evaluate(`(() => { const r = ${row(id)}.getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) }; })()`);
    const mouse = (type, { x, y }, down = true) =>
      window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1, modifiers: type === "mouseMove" && down ? ["leftButtonDown"] : [] });
    const from = await middle(8);
    const onto = await middle(4);
    mouse("mouseMove", from, false);
    mouse("mouseDown", from);
    for (let step = 1; step <= 8; step++) {
      mouse("mouseMove", { x: from.x, y: Math.round(from.y + ((onto.y - from.y) * step) / 8) });
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    await waitFor(`document.querySelector("[data-chat-list-flat] [data-drop-target]")?.dataset.dropTarget === "link"`);
    await screenshot("link-target");
    mouse("mouseUp", onto);
    await waitFor(`!!document.querySelector("[data-link-popover]")`);
    assert.equal(await evaluate(`!!document.querySelector("[data-chat-list-flat] [data-drop-target]")`), false, "The target clears on drop");
    await evaluate(`document.querySelector("[data-link-confirm]").click()`);
    await waitFor(`window.links?.length === 1`);
    assert.deepEqual(
      await evaluate(`[window.links[0].a.project_id, window.links[0].b.project_id]`),
      ["p-shop", "p-api"],
      "Dropping a Chat on another's middle links their Worktrees",
    );
    assert.equal(await evaluate(`document.querySelector("[data-one-list-header]")`), null, "No All Chats header");
    assert.deepEqual(
      await evaluate(
        `[...document.querySelector("[data-sidebar-new]").parentElement.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))`,
      ),
      ["New Chat or Project", "Filters"],
      "The + and Filters lead the sidebar's footer",
    );
    await evaluate(`document.querySelector("[data-sidebar-new]").click()`);
    await waitFor(`!!document.querySelector("[data-sidebar-new-menu]")`);
    assert.deepEqual(
      await evaluate(`[...document.querySelectorAll("[data-sidebar-new-menu] [data-menu-row]")].map((row) => row.querySelector(".truncate").textContent)`),
      ["New Chat", "Add Project…"],
      "The + offers a new Chat and a new Project",
    );
    assert.equal(
      await evaluate(
        `document.querySelector("[data-sidebar-new-menu]").getBoundingClientRect().bottom <= document.querySelector("[data-sidebar-new]").getBoundingClientRect().top`,
      ),
      true,
      "The + menu opens upward",
    );
    await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector("[data-sidebar-new-menu]")`);
    await screenshot("one-list");

    await choose("By Project");
    await waitFor(`document.querySelectorAll("[data-sidebar-scope]").length === 3`);
    assert.equal(await evaluate(`document.querySelector("[data-all-pinned] p")?.textContent`), "Pinned", "Project groups keep the Pinned heading");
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

    await choose("List");
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 4`);
    assert.equal(await evaluate(`document.querySelectorAll("[data-sidebar-scope]").length`), 0);
    assert.equal(await evaluate(`Math.round(${row(1)}.querySelector("[data-inbox-row]").getBoundingClientRect().height)`), 54, "List rows are title first");
    assert.equal(await evaluate(`!!${row(1)}.querySelector("[data-row] [data-chat-project-icon]")`), false, "No Project icon before the title");
    assert.equal(JSON.parse(await evaluate(`localStorage.getItem("milagre-settings")`)).chatList, "list");

    await window.loadURL(`${process.argv[2]}?long`);
    await waitFor(`document.querySelectorAll("[data-chat-list-flat] [data-chat-id]").length === 304`);
    const mounted = `document.querySelectorAll("[data-chat-list-flat] [data-chat-id]:not([data-row-placeholder])").length`;
    assert.ok((await evaluate(mounted)) < 100, "A long list mounts only the rows near the visible part");
    const [first, , second, last] = await evaluate(
      `[...document.querySelectorAll("[data-chat-list-flat] [data-chat-id]")].filter((_, index, all) => index < 3 || index === all.length - 1).map((node) => node.dataset.chatId)`,
    );
    assert.equal(await evaluate(`${row(last)}.hasAttribute("data-row-placeholder")`), true, "The last row stands in as a placeholder");
    await evaluate(
      `(() => { const r = ${row(first)}.querySelector("[data-row]").getBoundingClientRect(); ${row(first)}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 })); })()`,
    );
    await waitFor(`[...document.querySelectorAll("[data-chat-menu] [role=menuitem]")].some((item) => item.textContent.trim() === "Rename")`);
    await evaluate(`[...document.querySelectorAll("[data-chat-menu] [role=menuitem]")].find((item) => item.textContent.trim() === "Rename").click()`);
    await waitFor(`!!${row(first)}.querySelector("input")`);
    await evaluate(`${row(last)}.scrollIntoView()`);
    await waitFor(`!${row(last)}.hasAttribute("data-row-placeholder") && !!${row(last)}.querySelector("[data-chat-title]")`);
    await waitFor(`${row(second)}.hasAttribute("data-row-placeholder")`);
    assert.equal(await evaluate(`!!${row(first)}.querySelector("input")`), true, "A row being renamed stays mounted when scrolled away");
    await evaluate(`${row(first)}.querySelector("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`${row(first)}.hasAttribute("data-row-placeholder")`);

    await window.loadURL(`${process.argv[2]}?remote`);
    await waitFor(`!!${row(21)} && !!${row(22)} && !!${row(8)}`);
    const dragOnto = async (sourceId, targetId) => {
      const start = await middle(sourceId);
      const end = await middle(targetId);
      mouse("mouseMove", start, false);
      mouse("mouseDown", start);
      for (let step = 1; step <= 8; step++) {
        mouse("mouseMove", { x: start.x, y: Math.round(start.y + ((end.y - start.y) * step) / 8) });
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return end;
    };
    const flatTarget = `document.querySelector("[data-chat-list-flat] [data-drop-target]")`;
    mouse("mouseUp", await dragOnto(8, 21));
    await waitFor(`!!document.querySelector("[data-link-popover]")`);
    await evaluate(`document.querySelector("[data-link-confirm]").click()`);
    await waitFor(`window.links?.length === 1`);
    assert.deepEqual(
      await evaluate(`window.links[0]`),
      {
        id: "l1",
        a: { project_id: "p-shop", worktree_path: "/work/x" },
        b: { host: "atlas-host", project_id: "s-cart", worktree_path: "/work/cart/.w/totals" },
        created_at: "",
      },
      "A Chat on this computer dropped on one on another computer Links its Worktree there",
    );
    const remoteDrop = await dragOnto(21, 22);
    await waitFor(`${flatTarget}?.dataset.dropTarget === "invalid"`);
    assert.match(await evaluate(`${flatTarget}.textContent`), /Link a Chat on this computer/);
    await screenshot("remote-to-remote");
    mouse("mouseUp", remoteDrop);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(await evaluate(`!!document.querySelector("[data-link-popover]")`), false, "Two Chats on another computer can't be Linked");
    assert.equal(await evaluate(`window.links.length`), 1);

    assert.deepEqual(errors, []);
    console.log(
      "PASS: the List sidebar (title first) leads with pinned Chats (no Pinned heading) with the + (New Chat, Add Project) and Filters in the footer and no search field, and lists every other Chat in one latest-first list of inbox rows (Project icon, title with time, spinner or unread dot, Project leading the second line, no branch or ⋯ button, menu on right-click and Shift-F10 that a scroll elsewhere leaves open, opening the Chat's Project Designs page, and a Chat dropped on another's middle asking to Link them), and Settings › General switches to Project groups and back; a 300-Chat list mounts only the rows near view, mounts a row scrolled to and keeps a row being renamed; a Chat on this computer Links with one on another computer, and two on another computer can't",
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
  await fixtureCheck({
    entry: __filename,
    name: "sidebar-one-list-fixture",
    module: "/__sidebar-one-list.tsx",
    route: "/__sidebar-one-list",
    matchQuery: true,
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-sidebar-one-list"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
