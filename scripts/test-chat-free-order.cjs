// Run with npm test -- --only test-chat-free-order. Free Chat order: picked from the sidebar's menu, Chats dragged into
// place in List, By Project and Tree, and the order and the choice still there after a reload.
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { fixtureCheck, runCheck, screenshotOf, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import SidebarNav from "/src/components/SidebarNav";
import { updateSettings } from "/src/lib/settings";
import { DESKTOP_CHAT_ROW_SHOW } from "@milagre/shared/chat-row";
import "/src/styles.css";
const START = 1_765_000_000_000;
const titles = { 11: "Plan the release", 12: "Fix the login flow", 13: "Write the changelog", 14: "Tree: cache warmup", 15: "Tree: retry budget" };
const session = (id, worktree) => ({ id, worktree_id: worktree, agent_name: "Claude", status: "Idle", summary: { count: 1, firstId: id, lastId: id, titleLine: titles[id], firstAt: START + id * 1000, lastAt: START + id * 1000 } });
const shop = {
  sessions: { 11: session(11, 1), 12: session(12, 1), 13: session(13, 1), 14: session(14, 2), 15: session(15, 2) },
  worktrees: { 1: { id: 1, name: "main", path: "/work/shop" }, 2: { id: 2, name: "speed-up", path: "/work/shop-trees/speed-up" } },
  messages: [],
};
window.milagre = {
  listRecentProjects: async () => [{ path: "/work/atlas", name: "atlas" }, { path: "/work/shop", name: "shop" }],
  listProjects: async () => [],
  listNamedLinks: async () => [],
  getProjectImage: async () => null,
  listEditors: async () => [],
  readProject: async (path) => ({ path, name: "shop", state: shop }),
  onProjectState: () => () => {},
  onLinkState: () => () => {},
};
// A reload keeps this device's preferences; the first load starts clean on Newest Chat first.
if (!sessionStorage.getItem("freeOrderLoaded")) {
  localStorage.removeItem("milagre.chatFreeOrder");
  localStorage.removeItem("milagre.sidebarClosedScopes");
  updateSettings({ chatRowShow: DESKTOP_CHAT_ROW_SHOW, chatList: "list", chatOrder: "created" });
  sessionStorage.setItem("freeOrderLoaded", "1");
}
window.setChatList = (chatList) => updateSettings({ chatList });
createRoot(document.getElementById("root")).render(
  <div style={{ display: "flex", height: "100vh", padding: "60px 12px 12px" }}>
    <SidebarNav fill workspaceName="atlas" projectPath="/work/atlas" recents={[{ id: "1", label: "Atlas notes", details: { firstAt: START, lastAt: START } }]} activeId="1" />
  </div>,
);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1100,
    height: 700,
    show: false,
    webPreferences: { backgroundThrottling: false, partition: "chat-free-order-check" },
  });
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
  const screenshot = screenshotOf(window, { delayMs: 300 });
  const mouse = (type, x, y) => window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  const shopRow = (id) => `[data-chat-id="${id}"]:is([data-chat-key="/work/shop#${id}"] *, [data-sidebar-scope="/work/shop"] *)`;
  const rect = (selector) =>
    evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + 60), top: Math.round(r.top), bottom: Math.round(r.bottom), y: Math.round(r.top + r.height / 2) }; })()`,
    );
  const order = (within) =>
    evaluate(
      `[...document.querySelectorAll(${JSON.stringify(`${within} [data-chat-id]`)})].filter((node) => !node.closest("[inert]")).map((node) => node.textContent.trim().split("\\n")[0].trim()).filter(Boolean)`,
    );
  const titlesIn = async (within) => (await order(within)).map((text) => Object.values(TITLES).find((title) => text.includes(title)) ?? text);
  // Where the dragged row's gap is drawn among the rows of `onto`'s list: the index of the first row drawn below a
  // space as tall as the lifted row, once every row has finished sliding.
  const gapAt = (onto) =>
    evaluate(`(() => {
      const lifted = document.querySelector("[data-lifted]");
      const target = document.querySelector(${JSON.stringify(shopRow(onto))});
      if (!lifted || !target) return null;
      const flat = target.closest("[data-chat-list-flat]");
      const frame = flat ?? target.parentElement;
      const rows = [...(flat ? flat.querySelectorAll("[data-chat-id]") : frame.children)].filter((row) => row !== lifted && row.matches("[data-chat-id]"));
      if (rows.some((row) => row.getAnimations().length)) return null;
      const drawn = rows.map((row) => ({ id: row.dataset.chatId, ...row.getBoundingClientRect().toJSON() })).sort((a, b) => a.top - b.top);
      const tall = lifted.getBoundingClientRect().height - 2;
      const box = frame.getBoundingClientRect();
      const gap = drawn.findIndex((row, at) => row.top - (at ? drawn[at - 1].bottom : box.top) >= tall);
      return { gap: gap === -1 ? (box.bottom - drawn.at(-1).bottom >= tall ? drawn.length : -1) : gap, at: drawn.findIndex((row) => row.id === "${onto}") };
    })()`);
  // Drags Chat `id` of shop onto the top or bottom edge of Chat `onto`, waits for the rows to open its gap there, and
  // drops it. Free order draws no drop line: the rows sliding aside show where the Chat lands.
  const drag = async (id, onto, zone, shot, { settle = true, pinnedHeadingOf } = {}) => {
    const from = await rect(shopRow(id));
    const end = async () => {
      const to = await rect(shopRow(onto));
      return { x: to.x, y: zone === "before" ? to.top + 3 : to.bottom - 3 };
    };
    let to = await end();
    mouse("mouseMove", from.x, from.y);
    mouse("mouseDown", from.x, from.y);
    mouse("mouseMove", from.x, from.y + (to.y > from.y ? 6 : -6));
    await waitFor(`!!document.querySelector('${shopRow(id)}[data-lifted]')`);
    for (let step = 1; step <= 12; step++) {
      mouse("mouseMove", from.x, Math.round(from.y + ((to.y - from.y) * step) / 12));
      await delay(16);
    }
    // Moves coalesce in a hidden window: settle on the target until the gap opens on its edge.
    for (let attempt = 0; ; attempt++) {
      to = await end();
      mouse("mouseMove", to.x + (attempt % 2), to.y);
      await delay(120);
      const drawn = await gapAt(onto);
      if (drawn && drawn.gap === drawn.at + (zone === "after" ? 1 : 0)) break;
      if (attempt === 25) throw new Error(`The rows never opened a gap ${zone} ${onto} dragging ${id}: ${JSON.stringify(drawn)}`);
    }
    assert.equal(await evaluate(`document.querySelectorAll("[data-drop-line]").length`), 0, "Free order shows the gap, not a drop line");
    if (shot) await screenshot(shot);
    if (pinnedHeadingOf) {
      const off = await rect(`[data-chat-list-pins][data-chat-scope="${pinnedHeadingOf}"] .sidebar-copy`);
      for (let attempt = 0; ; attempt++) {
        to = { x: off.x + (attempt % 2), y: off.y };
        mouse("mouseMove", to.x, to.y);
        await delay(120);
        const home = await evaluate(
          `!document.querySelector("[data-lifted]") && ![...document.querySelectorAll("[data-chat-id]")].some((row) => row.style.transform || row.getAnimations().length)`,
        );
        if (home) break;
        if (attempt === 25) throw new Error(`The Chat never went back to its place with the pointer on the Pinned heading`);
      }
    }
    mouse("mouseUp", to.x, to.y);
    if (!settle) return waitFor(`!document.querySelector("[data-reordering]")`);
    await waitFor(
      `!document.querySelector("[data-lifted], [data-reordering]") && ![...document.querySelectorAll("[data-chat-id]")].some((row) => row.style.transform)`,
    );
    await delay(150);
  };
  const ranked = () => evaluate(`Object.keys(JSON.parse(localStorage.getItem("milagre.chatFreeOrder") ?? "{}")).sort()`);
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector(${JSON.stringify(shopRow(11))})`);
    assert.deepEqual(await titlesIn("[data-chat-list-flat]"), [T15, T14, T13, T12, T11, ATLAS], "Newest Chat first before Free is picked");

    await evaluate(`(() => {
      const list = document.querySelector("[data-chat-list-flat]").getBoundingClientRect();
      const x = list.left + list.width / 2, y = list.bottom + 12;
      document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
    })()`);
    await waitFor(`[...document.querySelectorAll('[role="menuitemradio"]')].some((item) => item.textContent.trim() === "Free")`);
    await screenshot("menu-free");
    await evaluate(`[...document.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.trim() === "Free").click()`);
    await waitFor(`JSON.parse(localStorage.getItem("milagre-settings")).chatOrder === "free"`);
    assert.deepEqual(await titlesIn("[data-chat-list-flat]"), [T15, T14, T13, T12, T11, ATLAS], "Free starts where Newest Chat first left off");
    console.log("PASS: the sidebar menu offers Free, and picking it keeps the Chats where they were");

    await drag(11, 13, "before", "list-dragging");
    assert.deepEqual(await titlesIn("[data-chat-list-flat]"), [T15, T14, T11, T13, T12, ATLAS]);
    assert.deepEqual(await ranked(), ["/work/shop#11"]);
    await screenshot("list-dropped");
    console.log("PASS: List: a Chat dragged between two others stays there");

    await evaluate(`window.setChatList("grouped")`);
    await waitFor(`!!document.querySelector('[data-sidebar-scope="/work/shop"] [data-chat-id="11"]')`);
    const shopScope = '[data-sidebar-scope="/work/shop"]';
    assert.deepEqual(await titlesIn(shopScope), [T15, T14, T11, T13, T12], "By Project shows the order List was given");
    await drag(15, 12, "after", "by-project-dragging");
    assert.deepEqual(await titlesIn(shopScope), [T14, T11, T13, T12, T15]);
    await screenshot("by-project-dropped");
    console.log("PASS: By Project: the same order, and a Chat dragged to the bottom stays there");

    await evaluate(`window.setChatList("tree")`);
    await waitFor(`!!document.querySelector('[data-sidebar-worktree="/work/shop-trees/speed-up"] [data-chat-id="14"]')`);
    const tree = '[data-sidebar-worktree="/work/shop-trees/speed-up"]';
    assert.deepEqual(await titlesIn(tree), [T14, T15], "the speed-up Worktree keeps Free order");
    assert.deepEqual(await titlesIn(shopScope), [T11, T13, T12, T14, T15], "main's Chats, then the speed-up Worktree's");
    await drag(15, 14, "before", "tree-dragging");
    assert.deepEqual(await titlesIn(tree), [T15, T14]);
    await screenshot("tree-dropped");
    console.log("PASS: Tree: a Chat dragged within its Worktree stays there");

    const saved = await evaluate(`localStorage.getItem("milagre.chatFreeOrder")`);
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector('[data-sidebar-worktree="/work/shop-trees/speed-up"] [data-chat-id="15"]')`);
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem("milagre-settings")).chatOrder`), "free");
    assert.equal(await evaluate(`localStorage.getItem("milagre.chatFreeOrder")`), saved);
    assert.deepEqual(await titlesIn(tree), [T15, T14], "Tree after a reload");
    await screenshot("tree-after-reload");
    await evaluate(`window.setChatList("grouped")`);
    await waitFor(`!document.querySelector("[data-sidebar-worktree]")`);
    assert.deepEqual(await titlesIn(shopScope), [T15, T14, T11, T13, T12], "By Project after a reload");
    await screenshot("by-project-after-reload");
    await evaluate(`window.setChatList("list")`);
    await waitFor(`!!document.querySelector("[data-chat-list-flat]")`);
    assert.deepEqual(await titlesIn("[data-chat-list-flat]"), [T15, T14, T11, T13, T12, ATLAS], "List after a reload");
    await screenshot("list-after-reload");
    console.log("PASS: after a reload Free is still picked and every layout shows the order the Chats were dragged into");

    await drag(11, 13, "after", null, { settle: false });
    await drag(12, 15, "before", null);
    assert.deepEqual(await titlesIn("[data-chat-list-flat]"), [T12, T15, T14, T13, T11, ATLAS]);
    assert.equal(
      await evaluate(`document.querySelectorAll("[data-lifted]").length`),
      0,
      "the first Chat lands even though the second was picked up while it settled",
    );
    console.log("PASS: List: picking up a Chat while another settles leaves no Chat lifted");

    await evaluate(`window.setChatList("grouped")`);
    await waitFor(`!!document.querySelector('[data-sidebar-scope="/work/shop"] [data-chat-id="13"]')`);
    assert.deepEqual(await titlesIn(shopScope), [T12, T15, T14, T13, T11]);
    await drag(13, 15, "before", null, { pinnedHeadingOf: "/work/shop" });
    assert.deepEqual(await titlesIn(shopScope), [T12, T15, T14, T13, T11], "dropping off the rows leaves the order alone");
    console.log("PASS: By Project: a Chat dropped on the Pinned heading after opening a gap stays where it was");

    assert.deepEqual(errors, []);
    await evaluate(`sessionStorage.clear(); localStorage.removeItem("milagre.chatFreeOrder")`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors);
    await screenshot("failure").catch(() => {});
    await evaluate(`sessionStorage.clear(); localStorage.removeItem("milagre.chatFreeOrder")`).catch(() => {});
    app.exit(1);
  }
}

const ATLAS = "Atlas notes";
const T11 = "Plan the release";
const T12 = "Fix the login flow";
const T13 = "Write the changelog";
const T14 = "Tree: cache warmup";
const T15 = "Tree: retry budget";
const TITLES = { ATLAS, T11, T12, T13, T14, T15 };

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "chat-free-order-fixture",
    module: "/__chat-free-order.tsx",
    route: "/__chat-free-order",
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-chat-free-order"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
