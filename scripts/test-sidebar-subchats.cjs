const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import SidebarNav from "/src/components/SidebarNav";
import { updateSettings } from "/src/lib/settings";
import "/src/styles.css";
window.milagre = {
 listRecentProjects: async () => [{ path: "/p", name: "P" }], listProjects: async () => [],
 listNamedLinks: async () => [], getProjectImage: async () => null, listEditors: async () => [],
 onProjectState: () => () => {}, onLinkState: () => () => {},
};
const recents = [
 { id: "2", label: "Child", parent: "1" },
 { id: "3", label: "Other" },
 { id: "1", label: "Parent" },
 { id: "4", label: "Pinned", pinned: true, pinOrder: 1 },
 { id: "5", label: "Done", doneAt: 1 },
];
window.detached = [];
window.setMode = (chatList) => updateSettings({ chatList });
window.setMode("list");
createRoot(document.getElementById("root")).render(
 <SidebarNav fill workspaceName="P" workspaceImage="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" projectPath="/p" recents={recents} activeId="1"
   chatActions={{ onDetach: (id) => window.detached.push(id) }}
   onJumpChatsChange={(ids) => { window.jumpIds = ids; }} />
);
`;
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
  const hints = async () => {
    // The hints follow the platform's shortcut modifier: ⌘ on a Mac, Ctrl on the Linux and Windows runners.
    const held = process.platform === "darwin" ? `{ key: "Meta", metaKey: true }` : `{ key: "Control", ctrlKey: true }`;
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", ${held}))`);
    await waitFor(`!!document.querySelector('[data-chat-id="1"] [data-shortcut-hint]')`);
    return evaluate(`[...document.querySelectorAll('[data-chat-id]')].flatMap(row => {
      const hint = row.querySelector('[data-shortcut-hint]');
      return hint ? [[row.dataset.chatId, Number(hint.getAttribute('aria-label').match(/[1-9]$/)[0])]] : [];
    }).sort((a,b) => a[1]-b[1]).map(([id]) => id)`);
  };
  const check = async (expected) => {
    assert.deepEqual(await hints(), expected, "hints follow the visible mode's order");
    assert.deepEqual(await evaluate(`window.jumpIds`), expected, "App keyboard targets match every displayed hint");
  };
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector('[data-chat-id="1"]')`);
    await check(["4", "1", "3"]);
    await evaluate(`window.setMode("grouped")`);
    await delay(150);
    await check(["4", "1", "3"]);
    assert.equal(await evaluate(`document.querySelector('[data-subchat-badge]').textContent.trim()`), "1", "By Project folds from the icon's count");
    assert.ok(
      await evaluate(`!!document.querySelector('[data-chat-id="1"] [data-chat-project-icon] img')`),
      "By Project keeps the Project image under the count",
    );
    await evaluate(`document.querySelector('[data-subchat-badge]').click()`);
    await delay(150);
    await check(["4", "1", "2", "3"]);
    await evaluate(`window.setMode("list")`);
    await delay(150);
    await check(["4", "1", "3"]);
    assert.equal(await evaluate(`!!document.querySelector('[data-subchat-badge]')`), false, "List keeps Subchats folded, with no count to open them");
    await evaluate(`window.setMode("grouped")`);
    await delay(150);
    await evaluate(`document.querySelector('button[aria-label="Hide 1 subchat of Parent"]').click()`);
    await delay(150);
    await check(["4", "1", "3"]);
    for (const mode of ["grouped", "list"]) {
      await evaluate(`window.setMode(${JSON.stringify(mode)})`);
      await delay(150);
      await evaluate(`document.querySelector('button[aria-label="Collapse sidebar"]').click()`);
      await delay(150);
      await check(["4", "3", "1"]);
      assert.equal(await evaluate(`!!document.querySelector('[data-rail-scope$="#2"]')`), false, "The collapsed rail folds the Subchat into its parent's icon");
      await evaluate(`document.querySelector('button[aria-label="Expand sidebar"]').click()`);
      await delay(150);
      await check(["4", "1", "3"]);
    }
    await evaluate(`window.setMode("grouped")`);
    await delay(150);
    const menuLabels = async (id) => {
      await evaluate(
        `document.querySelector('[data-chat-id="${id}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }))`,
      );
      await waitFor(`!!document.querySelector('[data-menu-row]')`);
      const labels = await evaluate(`[...document.querySelectorAll('[data-menu-row]')].map(row => row.textContent.trim())`);
      return labels;
    };
    assert.ok(!(await menuLabels("1")).includes("Detach from parent"), "a top-level Chat has no parent to leave");
    await evaluate(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
    await waitFor(`!document.querySelector('[data-menu-row]')`);
    await evaluate(`document.querySelector('[data-subchat-badge]').click()`);
    await waitFor(`!!document.querySelector('[data-chat-id="2"]')`);
    assert.ok((await menuLabels("2")).includes("Detach from parent"));
    await screenshot("detach-menu");
    await evaluate(`[...document.querySelectorAll('[data-menu-row]')].find(row => row.textContent.trim() === "Detach from parent").click()`);
    assert.deepEqual(await evaluate(`window.detached`), ["2"]);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: By Project, List (Subchats always folded) and rail hints match keyboard targets with nested (folded at first), pinned and Done Chats; a subchat's menu detaches it",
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
    name: "sidebar-subchats-fixture",
    module: "/__sidebar-subchats.tsx",
    route: "/__sidebar-subchats",
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-sidebar-subchats"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
