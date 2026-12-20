const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React, { Activity, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserPanel } from "/src/components/agents/BrowserPanel";
import { WorkspaceTabStrip } from "/src/components/agents/WorkspaceTabStrip";
import { useDesignsStage, useOfferDesigns } from "/src/components/agents/designs-stage";
import { useTabMenu } from "/src/components/agents/ChatTopBar";
import { closeBrowserTab, openBrowserTab } from "/src/lib/browser-panel";
import { updateSettings } from "/src/lib/settings";
import { useStage } from "/src/lib/workspace-stage";
import { tabSet } from "/src/lib/workspace-tabs-store";
import "/src/styles.css";
window.patched = [];
window.stopped = [];
window.milagre = {
  patchChat: (path, id, patch) => { window.patched.push([id, patch]); return Promise.resolve(); },
  interruptAgent: (key) => { window.stopped.push(key); return Promise.resolve(); },
};
const session = (id, worktree_id, extra = {}) => ({ id, worktree_id, title: "Chat " + id, provider: "claude", ...extra });
window.opened = [];
window.openPage = (chatId, url, agent) => openBrowserTab("/p#" + chatId, url, { agent });
window.closePage = (chatId, pageId) => closeBrowserTab("/p#" + chatId, pageId);
function StageProbe() {
  const stage = useStage();
  return <output data-stage={stage ? stage.tab.kind + ":" + stage.chatKey : ""} />;
}
updateSettings({ workspaceTabs: true });
window.activeTab = () => tabSet("/p#wt:1").active;
window.designsCommits = 0;
function DesignsProbe({ opened, open }) {
  useDesignsStage("/p#3", opened, open);
  useOfferDesigns("/p#3", 2, null);
  useEffect(() => {
    window.designsCommits += 1;
  });
  return null;
}
window.newChats = 0;
function Harness() {
  const [designs, setDesigns] = useState(null);
  const [designsShown, setDesignsShown] = useState(true);
  window.openDesigns = () => setDesigns((current) => ({ page: "canvas", focus: { nonce: (current?.focus.nonce ?? 0) + 1 } }));
  window.closeDesigns = () => setDesigns(null);
  window.choosePage = (page) => setDesigns((current) => current && { ...current, page, agent: undefined });
  const openPage = (page) => setDesigns((current) => ({ page, focus: { nonce: (current?.focus.nonce ?? 0) + 1 } }));
  window.showDesignsChat = setDesignsShown;
  const [active, setActive] = useState(3);
  const [sessions, setSessions] = useState({ 1: session(1, 1), 2: session(2, 1, { parent: 1 }), 3: session(3, 1), 4: session(4, 2) });
  window.show = setActive;
  window.archive = (id) => setSessions((current) => ({ ...current, [id]: { ...current[id], archived: true } }));
  window.patch = (id, patch) => setSessions((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  window.addChat = (id, extra) => setSessions((current) => ({ ...current, [id]: session(id, 1, extra) }));
  const menu = useTabMenu({ changes: { open: false, toggle: () => {} } }, "/p", active);
  const rows = Object.values(sessions).map((chat) => ({ id: String(chat.id), label: chat.title, mark: chat.mark, ...(chat.parent ? { parent: String(chat.parent) } : {}) }));
  return (
    <main style={{ position: "relative", height: 300, marginLeft: 240 }}>
      <WorkspaceTabStrip
        workspace="/p#wt:1"
        projectPath="/p"
        panels={{}}
        sessions={sessions}
        belongs={(chat) => chat.worktree_id === 1}
        rows={rows}
        activeChatId={active}
        corner={0}
        menu={menu}
        onOpenChat={(id) => { window.opened.push(id); setActive(id); }}
        onNewChat={() => { window.newChats += 1; setActive(null); }}
      />
      <StageProbe />
      {active !== null && <BrowserPanel chatKey={"/p#" + active} ports={[]} />}
      <Activity mode={designsShown ? "visible" : "hidden"}>
        <DesignsProbe opened={designs} open={openPage} />
      </Activity>
    </main>
  );
}
createRoot(document.getElementById("root")).render(<Harness />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-workspace-tabs-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1280, height: 400, show: false, webPreferences: { backgroundThrottling: false } });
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
  const tabs = () =>
    evaluate(`[...document.querySelectorAll("[data-workspace-tab]")].map((tab) => tab.dataset.workspaceTab + (tab.dataset.active ? "*" : ""))`);
  const expectTabs = async (expected, message) => {
    await waitFor(
      `JSON.stringify([...document.querySelectorAll("[data-workspace-tab]")].map((tab) => tab.dataset.workspaceTab + (tab.dataset.active ? "*" : ""))) === ${JSON.stringify(JSON.stringify(expected))}`,
    ).catch(() => {});
    assert.deepEqual(await tabs(), expected, message);
  };
  const pointer = (selector, type, x, button = 0) =>
    evaluate(`(() => {
      const target = ${selector === "window" ? "window" : `document.querySelector(${JSON.stringify(selector)})`};
      const rect = target === window ? { left: 0, top: 0, width: 0, height: 0 } : target.getBoundingClientRect();
      target.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { bubbles: true, button: ${button}, clientX: ${x ?? "rect.left + rect.width / 2"}, clientY: rect.top + rect.height / 2 }));
    })()`);
  const press = (key) =>
    evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ${process.platform === "darwin" ? "metaKey" : "ctrlKey"}: true, bubbles: true }))`,
    );
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector("[data-workspace-tabs]")`);
    await expectTabs(["chat:3*"], "the open Chat gets a tab");
    assert.equal(
      await evaluate(
        `document.querySelector("[data-workspace-tab]").getBoundingClientRect().left - document.querySelector("main").getBoundingClientRect().left`,
      ),
      0,
      "the first tab starts on the content column's left edge",
    );
    assert.deepEqual(
      await evaluate(
        `[...document.querySelectorAll("[data-workspace-tabs] button")].filter((button) => !button.closest(".no-drag")).map((button) => button.getAttribute("aria-label"))`,
      ),
      [],
      "every strip button sits in a no-drag area, so a mouse press reaches it instead of dragging the window",
    );
    await evaluate(
      `(() => {
        const tab = document.querySelector('[data-workspace-tab="chat:3"]');
        const box = tab.getBoundingClientRect();
        tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: box.left + 8, clientY: box.top + box.height / 2 }));
      })()`,
    );
    await waitFor(`!!document.querySelector("[data-menu-row]")`);
    assert.equal(
      await evaluate(`(() => {
        let menu = document.querySelector("[data-menu-row]");
        while (menu && getComputedStyle(menu).position !== "fixed") menu = menu.parentElement;
        const box = menu.getBoundingClientRect();
        return menu.contains(document.elementFromPoint(box.left + 12, box.top + 6));
      })()`),
      true,
      "a tab's menu paints over the tab strip where they overlap",
    );
    assert.deepEqual(
      await evaluate(`[...document.querySelectorAll("[data-menu-row]")].filter((row) => !row.querySelector("svg")).map((row) => row.textContent)`),
      [],
      "every row of a tab's menu has an icon, so the labels line up",
    );
    await evaluate(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
    await waitFor(`!document.querySelector("[data-menu-row]")`);
    await evaluate(`window.show(1)`);
    await expectTabs(["chat:3", "chat:1*"], "opening another Chat of the Worktree adds its tab at the end");
    await evaluate(`window.show(2)`);
    await expectTabs(["chat:3", "chat:1", "chat:2*"], "a Subchat opens after its parent");
    await evaluate(`window.show(4)`);
    await expectTabs(["chat:3", "chat:1", "chat:2*"], "a Chat of another Worktree adds nothing to this set");
    await evaluate(`window.show(2)`);
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown");
    await pointer("window", "pointerup", 0);
    await expectTabs(["chat:3*", "chat:1", "chat:2"], "a click brings a tab forward");
    assert.equal(await evaluate(`window.opened.at(-1)`), 3);
    await press("9");
    await expectTabs(["chat:3", "chat:1", "chat:2*"], "the last digit picks the last tab");
    await press("2");
    await expectTabs(["chat:3", "chat:1*", "chat:2"], "a digit picks its tab");

    const left = await evaluate(`document.querySelector('[data-workspace-tab="chat:3"]').getBoundingClientRect().left`);
    const right = await evaluate(`document.querySelector('[data-workspace-tab="chat:2"]').getBoundingClientRect().right`);
    const shifted = (id) => `new DOMMatrix(getComputedStyle(document.querySelector('[data-workspace-tab="${id}"]')).transform).m41`;
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown", left + 8);
    await pointer("window", "pointermove", left + 30);
    await pointer("window", "pointermove", right + 20);
    await waitFor(`${shifted("chat:3")} > 20 && document.querySelector('[data-workspace-tab="chat:1"]').style.transform.includes("-")`);
    assert.deepEqual(
      await tabs(),
      ["chat:3*", "chat:1", "chat:2"],
      "a drag stores no order until the tab lands; the tab follows the pointer and the tabs it passes slide aside",
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.documentElement.hasAttribute("data-chat-drag") && !document.querySelector('[data-workspace-tab="chat:3"]').style.transform`);
    await pointer("window", "pointerup", right + 20);
    await expectTabs(["chat:3*", "chat:1", "chat:2"], "Escape puts a dragged tab back where it was");
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown", left + 8);
    await pointer("window", "pointermove", left + 30);
    await pointer("window", "pointermove", right + 20);
    await pointer("window", "pointerup", right + 20);
    await expectTabs(["chat:1", "chat:2", "chat:3*"], "a dragged tab drops where it is let go");
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-workspace-tab]")].some((tab) => tab.style.transform)`),
      false,
      "a landed tab leaves no slide behind",
    );
    await evaluate(`window.show(1)`);

    await pointer('[data-workspace-tab="chat:2"]', "pointerdown", undefined, 1);
    await expectTabs(["chat:1*", "chat:3"], "a middle click closes a tab and leaves the open one in front");

    await evaluate(
      `document.querySelector('[data-workspace-tab="chat:1"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
    );
    await waitFor(`!!document.querySelector("[data-chat-close]")`);
    assert.match(await evaluate(`document.querySelector("[data-chat-close]").textContent`), /Close the main Chat\?/);
    await screenshot("main-chat-close");
    await evaluate(`[...document.querySelectorAll("[data-chat-close] button")].find((button) => button.textContent === "Cancel").click()`);
    await waitFor(`!document.querySelector("[data-chat-close]")`);
    await expectTabs(["chat:1*", "chat:3"], "Cancel keeps the main Chat's tab");
    await evaluate(
      `document.querySelector('[data-workspace-tab="chat:1"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
    );
    await waitFor(`!!document.querySelector("[data-chat-close]")`);
    await evaluate(`[...document.querySelectorAll("[data-chat-close] button")].find((button) => button.textContent === "Close tab").click()`);
    await expectTabs(["chat:3*"], "closing the tab in front brings its neighbour forward");
    assert.equal(await evaluate(`window.opened.at(-1)`), 3);

    await evaluate(`window.openDesigns()`);
    await expectTabs(["chat:3", "designs:3:canvas*"], "opening a Chat's designs brings their tab forward");
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown");
    await pointer("window", "pointerup", 0);
    await expectTabs(["chat:3*", "designs:3:canvas"], "the Chat's tab comes back in front");
    await evaluate(`window.showDesignsChat(false)`);
    const commits = await evaluate(`window.designsCommits`);
    await evaluate(`window.showDesignsChat(true)`);
    await waitFor(`window.designsCommits > ${commits}`);
    assert.equal(await evaluate(`window.activeTab()`), "chat:3", "a Chat shown again keeps the tab the user left in front, not its designs");
    await evaluate(`window.closeDesigns()`);
    await evaluate(
      `document.querySelector('[data-workspace-tab="designs:3:canvas"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
    );
    await expectTabs(["chat:3*"], "closing the designs tab leaves the Chat");
    await evaluate(`window.openDesigns()`);
    await expectTabs(["chat:3", "designs:3:canvas*"], "opening the designs again brings their tab back");
    await evaluate(
      `document.querySelector('[data-workspace-tab="designs:3:canvas"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
    );
    await expectTabs(["chat:3*"], "and closing it again leaves the Chat");

    await evaluate(`window.openDesigns()`);
    await expectTabs(["chat:3", "designs:3:canvas*"], "the designs tab is in front before picking another page");
    await evaluate(`window.choosePage("library:iphone")`);
    await expectTabs(["chat:3", "designs:3:canvas", "designs:3:library:iphone*"], "picking a library page in the panel brings its tab forward");
    const settled = await evaluate(`window.designsCommits`);
    await delay(300);
    assert.ok((await evaluate(`window.designsCommits`)) - settled < 3, "and the panel and the strip settle instead of trading the page back and forth");
    await evaluate(`window.choosePage("canvas")`);
    await expectTabs(["chat:3", "designs:3:canvas*", "designs:3:library:iphone"], "picking Paradise again brings its tab back");
    for (const id of ["designs:3:library:iphone", "designs:3:canvas"]) {
      await evaluate(
        `document.querySelector('[data-workspace-tab="${id}"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
      );
    }
    await evaluate(`window.closeDesigns()`);
    await expectTabs(["chat:3*"], "closing both designs tabs leaves the Chat");

    await evaluate(`window.openPage(3, "https://example.com/agent", true)`);
    await waitFor(`[...document.querySelectorAll("[data-workspace-tab]")].some((tab) => tab.dataset.workspaceTab.startsWith("browser:3:"))`);
    const agentTab = await evaluate(`document.querySelector('[data-workspace-tab^="browser:3:"]').dataset.workspaceTab`);
    assert.equal(
      await evaluate(`!!document.querySelector('[data-workspace-tab="${agentTab}"] [aria-label="Unread"]')`),
      true,
      "a page the agent opens lands unread",
    );
    assert.equal(await evaluate(`document.querySelector("[data-stage]").dataset.stage`), "", "the Chat stays in front");
    await pointer(`[data-workspace-tab="${agentTab}"]`, "pointerdown");
    await pointer("window", "pointerup", 0);
    await waitFor(`document.querySelector("[data-stage]").dataset.stage === "browser:/p#3"`);
    const userTab = `browser:3:${await evaluate(`window.openPage(3, "https://example.com/mine", false)`)}`;
    await expectTabs(["chat:3", agentTab, `${userTab}*`], "a page the user opens comes forward");
    const closeButton = (id) =>
      evaluate(
        `document.querySelector('[data-workspace-tab="${id}"] button[aria-label^="Close"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
      );
    await closeButton(agentTab);
    await expectTabs(["chat:3", `${userTab}*`], "closing a background Browser page leaves the selected page in front");
    await screenshot("page-tabs");
    await waitFor(`!!document.querySelector('[data-slot="browser-dock"]')`);
    await closeButton(userTab);
    await expectTabs(["chat:3*"], "closing the selected Browser page returns to the Chat on its left without opening another page");
    await waitFor(`!document.querySelector('[data-slot="browser-dock"]')`);

    await evaluate(`window.addChat(6)`);
    await expectTabs(["chat:3*", "chat:6"], "another Chat of the Worktree sits between the Chat and its next page");
    const closedOutside = `browser:3:${await evaluate(`window.openPage(3, "https://example.com/outside", false)`)}`;
    await expectTabs(["chat:3", "chat:6", `${closedOutside}*`], "the page comes forward right of the other Chat");
    await evaluate(`window.closePage(3, "${closedOutside.split(":").at(-1)}")`);
    await expectTabs(["chat:3", "chat:6*"], "a selected page closed in the page itself (⌘W there, or the agent) brings the tab on its left forward");
    await waitFor(`window.opened.at(-1) === 6 && document.querySelector("[data-stage]").dataset.stage === ""`);
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown");
    await pointer("window", "pointerup", 0);
    await waitFor(`window.opened.at(-1) === 3`);
    const closedByKey = `browser:3:${await evaluate(`window.openPage(3, "about:blank", false)`)}`;
    await expectTabs(["chat:3", "chat:6", `${closedByKey}*`], "a New page comes forward");
    await press("w");
    await expectTabs(["chat:3", "chat:6*"], "⌘W closes the selected page and brings the tab on its left forward");
    await waitFor(`window.opened.at(-1) === 6 && document.querySelector("[data-stage]").dataset.stage === ""`);
    await press("w");
    await expectTabs(["chat:3", "chat:6*"], "⌘W over a Chat closes nothing");
    await evaluate(`window.archive(6)`);
    await pointer('[data-workspace-tab="chat:3"]', "pointerdown");
    await pointer("window", "pointerup", 0);
    await expectTabs(["chat:3*"], "back to the one Chat");

    await pointer('[data-workspace-tab="chat:3"]', "pointerdown");
    await pointer("window", "pointerup", 0);
    await evaluate(`window.addChat(5)`);
    await waitFor(`!!document.querySelector('[data-workspace-tab="chat:5"]')`);
    assert.equal((await tabs()).at(-1), "chat:5", "a Chat that lives only as a tab gets one, behind the one in front");
    await closeButton("chat:5");
    await waitFor(`window.patched.some(([id, patch]) => id === 5 && patch.done === true)`);
    assert.equal(await evaluate(`!!document.querySelector("[data-chat-close]")`), false, "closing an idle Chat's tab asks nothing");
    await evaluate(`window.patch(5, { done_at: 1 })`);
    await waitFor(`!document.querySelector('[data-workspace-tab="chat:5"]')`);
    await evaluate(`window.patch(5, { done_at: undefined })`);
    await waitFor(`!!document.querySelector('[data-workspace-tab="chat:5"]')`);
    await evaluate(`window.addChat(6, { mark: "running" })`);
    await waitFor(`!!document.querySelector('[data-workspace-tab="chat:6"]')`);
    await closeButton("chat:6");
    await waitFor(`!!document.querySelector("[data-chat-close]")`);
    assert.match(await evaluate(`document.querySelector("[data-chat-close]").textContent`), /Close a running Chat\?/);
    await evaluate(`[...document.querySelectorAll("[data-chat-close] button")].find((button) => button.textContent === "Close tab").click()`);
    await waitFor(`window.patched.some(([id, patch]) => id === 6 && patch.done === true)`);
    assert.deepEqual(await evaluate(`window.stopped`), ["/p#6"], "closing a running Chat's tab stops it first");
    await evaluate(`window.archive(5); window.archive(6)`);
    await waitFor(`!document.querySelector('[data-workspace-tab="chat:5"]') && !document.querySelector('[data-workspace-tab="chat:6"]')`);

    await evaluate(`document.querySelector("[data-workspace-tab-add]").click()`);
    await waitFor(`!!document.querySelector("[data-new-tab-page]")`);
    assert.match((await tabs()).find((tab) => tab.endsWith("*")) ?? "", /^new:/, "+ opens a New tab in front");
    assert.equal(await evaluate(`document.querySelector("[data-stage]").dataset.stage`), "new:null", "the New tab fills the workspace");
    assert.deepEqual(
      await evaluate(`[...document.querySelectorAll("[data-new-tab-launch]")].map((row) => row.dataset.newTabLaunch)`),
      ["chat", "browser", "diff", "canvas"],
      "the New tab lists a New Chat, then the strip's entries and the Chat's designs",
    );
    assert.equal(await evaluate(`document.activeElement?.dataset.newTabLaunch`), "chat", "the first row takes the keyboard");
    await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))`);
    assert.equal(await evaluate(`document.activeElement?.dataset.newTabLaunch`), "browser", "the arrow keys move between rows");
    await screenshot("new-tab");
    await evaluate(`window.patch(3, { title: "Chat three" })`);
    await delay(100);
    assert.match((await tabs()).find((tab) => tab.endsWith("*")) ?? "", /^new:/, "a Chat changing doesn't pull the New tab out of front");
    const blankAt = (await tabs()).findIndex((tab) => tab.startsWith("new:"));
    await evaluate(`document.querySelector('[data-new-tab-launch="diff"]').click()`);
    await waitFor(`!document.querySelector("[data-new-tab-page]")`);
    assert.equal((await tabs())[blankAt], "diff*", "a pick takes the New tab's place");
    await closeButton("diff");
    await evaluate(`document.querySelector("[data-workspace-tab-add]").click()`);
    await waitFor(`!!document.querySelector('[data-new-tab-launch="canvas"]')`);
    assert.match(await evaluate(`document.querySelector('[data-new-tab-launch="canvas"]').textContent`), /Paradise.*2 designs/);
    const canvasAt = (await tabs()).findIndex((tab) => tab.startsWith("new:"));
    await evaluate(`document.querySelector('[data-new-tab-launch="canvas"]').click()`);
    await waitFor(`document.querySelector("[data-stage]").dataset.stage === "designs:/p#3"`);
    assert.equal((await tabs())[canvasAt], "designs:3:canvas*", "Paradise takes the New tab's place and opens the canvas");
    await closeButton("designs:3:canvas");
    await evaluate(`document.querySelector("[data-workspace-tab-add]").click()`);
    await waitFor(`!!document.querySelector('[data-new-tab-launch="chat"]')`);
    const drafts = await evaluate(`window.newChats`);
    await evaluate(`document.querySelector('[data-new-tab-launch="chat"]').click()`);
    await waitFor(`window.newChats === ${drafts + 1}`);
    assert.equal(
      await evaluate(`[...document.querySelectorAll("[data-workspace-tab]")].some((tab) => tab.dataset.workspaceTab.startsWith("new:"))`),
      false,
      "New Chat replaces the New tab with a draft",
    );
    await evaluate(`window.show(null)`);
    assert.equal((await tabs()).at(-1), "draft*", "drafting a new Chat beside open tabs shows a New Chat tab");
    await screenshot("draft");
    await evaluate(`window.show(3)`);
    const behindDraft = await evaluate(`window.openPage(3, "https://example.com/behind-draft", false)`);
    await waitFor(`window.activeTab() === "browser:3:${behindDraft}"`);
    await evaluate(`window.show(null)`);
    await waitFor(`!!document.querySelector('[data-workspace-tab="draft"][data-active]')`);
    const openedBeforeClose = await evaluate(`window.opened.length`);
    await evaluate(`window.closePage(3, "${behindDraft}")`);
    await waitFor(`!document.querySelector('[data-workspace-tab="browser:3:${behindDraft}"]')`);
    assert.equal((await tabs()).at(-1), "draft*", "a page the agent closes behind a New Chat draft leaves the draft in front");
    assert.equal(await evaluate(`window.opened.length`), openedBeforeClose, "and opens no Chat over it");
    await evaluate(`window.show(3)`);
    await evaluate(`window.archive(3)`);
    await expectTabs([], "an archived Chat's tab closes, with its pages");
    await evaluate(`window.show(null)`);
    await waitFor(`!document.querySelector("[data-workspace-tabs]")`);
    assert.equal(await evaluate(`document.querySelector("[data-workspace-tabs]") === null`), true, "a new Chat with no tab open shows no tabs");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: Chat and Subchat tabs open, switch by click and digit, reorder by drag, close by middle click, ask before the main Chat, move a tab-only Chat to Done on close (asking and stopping it while it runs) and give it back its tab when reopened, open a New tab launcher that lists the Chat's designs and whose pick takes its place, drop archived Chats and show a New Chat draft, keep every button clear of the window drag area, give every tab menu row an icon and paint it over the strip; Browser pages become tabs, unread when the agent opened them, and stage the page in front; a Chat shown again keeps its tab in front instead of its designs, and a page picked in the designs panel brings its tab forward without a render loop",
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
    name: "workspace-tabs-fixture",
    module: "/__workspace-tabs.tsx",
    route: "/__workspace-tabs",
    fixture,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"), cacheDir: path.resolve(__dirname, "../node_modules/.vite-workspace-tabs") },
  });
}
runCheck(browserChecks, main, { exitApp: true });
