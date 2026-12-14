// Run with node scripts/test-terminal.cjs. Drives the Terminal panel in Electron against real shells: ⌘J opens the
// first Terminal in the Chat's Worktree, typing runs commands, + adds a tab, ⌘W asks before ending a busy Terminal
// and ends an idle one, and `exit` closes the last tab and the panel.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateWithSource, fixtureCheck } = require("./electron-check.cjs");

const CHAT = "/fixture#1";
// ⌘ on macOS, Ctrl elsewhere: the main process only takes the close key with the platform's own modifier.
const COMMAND = process.platform === "darwin" ? "meta" : "control";

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatComposer } from "/src/components/ChatComposer";
import { MODEL_CATALOG, capabilityFor } from "/src/model";
import { TerminalPanel } from "/src/components/terminal/TerminalPanel";
import { PanelToggles } from "/src/components/agents/PanelToggles";
import { updateSettings } from "/src/lib/settings";
import { hostTabs, setStage } from "/src/lib/workspace-stage";
import { applyTerminalList, chatTerminals, useTerminalOwner } from "/src/lib/terminal-store";
import { newTerminal, openTerminal, useTerminalSync } from "/src/lib/terminal-actions";
import { terminalHasFocus } from "/src/lib/terminal-registry";
import "/src/styles.css";
import { Terminal } from "@xterm/xterm";
import { createDraftStore } from "/src/lib/draft-store";
const draftStore = createDraftStore();
window.notices = [];
window.terminalHasFocus = terminalHasFocus;
// The shown Terminal draws on a WebGL canvas, so its text is read from xterm's buffer, not the DOM.
const opened = [];
const open = Terminal.prototype.open;
Terminal.prototype.open = function (element) {
  opened.push(this);
  return open.call(this, element);
};
window.terminalText = () => {
  const term = opened.find((candidate) => candidate.element?.isConnected && candidate.element.closest("[data-terminal-body]"));
  if (!term) return "";
  const lines = [];
  for (let row = 0; row < term.buffer.active.length; row++) lines.push(term.buffer.active.getLine(row)?.translateToString(true) ?? "");
  return lines.join("\\n");
};
window.terminalGpu = () => !!document.querySelector("[data-terminal-body] .xterm canvas");
window.setDark = (dark) => document.documentElement.classList.toggle("dark", dark);
const noop = () => {};
const messages = [
  { id: 1, session_id: 1, context: null, role: "user", body: "Start the dev server and check the logs." },
  { id: 2, session_id: 1, context: null, role: "assistant", body: "Open a Terminal with ⌘T and run npm run dev; the output stays there." },
];
function Fixture() {
  const [selected, select] = useState(1);
  window.selectChat = select;
  const sessions = { 1: { id: 1, worktree_id: 1 }, 2: { id: 2, worktree_id: 1 }, 3: { id: 3, worktree_id: 2 }, 4: { id: 4, worktree_id: 1, done_at: 1 }, 5: { id: 5, worktree_id: 1 } };
  const chat = sessions[selected];
  const [places, setPlaces] = useState();
  const { terminalChatId, newTerminalChatId } = useTerminalOwner("/fixture", sessions, chat, places ? "link" : { id: chat.worktree_id, path: "/wt" }, true);
  useTerminalSync(terminalChatId);
  window.newTerminalChatId = newTerminalChatId;
  window.owner = terminalChatId;
  window.runFromSecond = () => openTerminal("/fixture#2", undefined, "echo second-$((7+8))");
  window.runFromDone = async () => {
    const first = chatTerminals("/fixture#1").terminals;
    await openTerminal("/fixture#4", undefined, "echo done-$((2+3))");
    applyTerminalList("/fixture#1", first);
  };
  window.tabsOn = () => {
    updateSettings({ workspaceTabs: true });
    const stop = hostTabs();
    window.tabsOff = () => { stop(); updateSettings({ workspaceTabs: false }); };
  };
  window.page = (show) => setStage(show ? { chatKey: "/fixture#1", tab: { kind: "browser", chatId: 1, pageId: "page" }, beside: false } : null);
  const [model] = useState(MODEL_CATALOG[0]);
  window.setPlaces = setPlaces;
  window.pickNew = () => newTerminal(newTerminalChatId, places, (message) => window.notices.push(message));
  // The chat pane as App lays it out: the Chat, then its Terminals, in one column.
  return <div data-chat-pane data-selected-chat={selected} style={{ display: "flex", flexDirection: "column", height: "100vh", padding: 12, paddingTop: 48, boxSizing: "border-box", overflow: "hidden" }}>
    <ChatComposer messages={messages}
      imageDraft={{ images: [], files: [], attachFiles: noop, attachPath: noop, removeFile: noop, loading: false, error: "", onPaste: noop, clear: noop, remove: noop }}
      projectPath="/fixture" store={draftStore} onSend={noop} isSending={false} sendBlocked={false} subagents={[]}
      models={MODEL_CATALOG} cliStatus={null} onModelPickerOpen={noop} selectedModel={model} onModelChange={noop}
      capability={capabilityFor(model, null)} onEffortChange={noop} ultracode={false} onUltracodeChange={noop}
      fastMode={false} onFastModeChange={noop} permissionMode="auto" onPermissionModeChange={noop}
      onRecommendationSelect={noop} worktrees={[]} onWorktreeChange={noop}
      isolation="local" onIsolationChange={noop} branches={[]} baseBranch="main" onBaseBranchChange={noop} newChatError={null} />
    <TerminalPanel chatId={terminalChatId} selectedChatId={newTerminalChatId} places={places} notify={(message) => window.notices.push(message)} />
    <PanelToggles right={12} />
  </div>;
}
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")).render(<Fixture />);
`;

const preload = `
const { contextBridge, ipcRenderer } = require("electron");
const call = (method) => (request) => ipcRenderer.invoke(method, request);
contextBridge.exposeInMainWorld("milagre", {
  terminals: { profiles: call("terminal:profiles"), setShell: call("terminal:setShell"), list: call("terminal:list"), open: call("terminal:open"), read: call("terminal:read"), input: call("terminal:input"), resize: call("terminal:resize"), close: call("terminal:close") },
  onTerminalsChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("terminal:changed", listener);
    return () => ipcRenderer.removeListener("terminal:changed", listener);
  },
  setTerminalFocused: (focused) => ipcRenderer.send("app:terminal-focused", focused === true),
  onCloseFocusedTerminal: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("app:close-focused-terminal", listener);
    return () => ipcRenderer.removeListener("app:close-focused-terminal", listener);
  },
});
`;

async function electronChecks() {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const { createTerminals, terminalEnvironment, terminalShell } = require("../packages/core/src/terminals.cjs");
  const { forwardAppShortcuts } = require("../apps/desktop/electron/app-shortcuts.cjs");
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-terminal-ui-")));
  const worktree = path.join(scratch, "dev-server");
  fs.mkdirSync(worktree);
  app.setPath("userData", path.join(scratch, "profile"));
  const preloadFile = path.join(scratch, "preload.cjs");
  fs.writeFileSync(preloadFile, preload);
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1000,
    height: 620,
    useContentSize: true,
    show: false,
    webPreferences: { preload: preloadFile, backgroundThrottling: false, sandbox: false },
  });
  const selectedShell = process.platform === "linux" ? terminalShell() : { file: "/bin/sh", args: [] };
  // The disposable home has no profile yet; skip zsh's first-run configuration wizard.
  fs.writeFileSync(path.join(scratch, ".zshrc"), "# Terminal fixture\n");
  const terminals = createTerminals({
    resolveChat: async (chatId) => {
      if (![CHAT, "/fixture#2", "/fixture#4", "/fixture#5"].includes(chatId)) throw new Error("Unknown Chat");
      return [
        { path: worktree, label: "dev-server" },
        { path: scratch, label: "website" },
      ];
    },
    shell: () => selectedShell,
    settingsFile: path.join(scratch, "terminal-settings.json"),
    environment: () => terminalEnvironment({ PATH: "/usr/bin:/bin", HOME: scratch, PS1: "$ ", LANG: "en_US.UTF-8" }),
    onChange: (chatId) => !window.isDestroyed() && window.webContents.send("terminal:changed", { chatId }),
  });
  let resizes = [];
  const initialList = Promise.withResolvers();
  const releaseList = Promise.withResolvers();
  let holdSelected = false;
  let listing = false;
  const releaseSelected = Promise.withResolvers();
  let firstList = true;
  for (const method of ["profiles", "setShell", "list", "open", "read", "input", "resize", "close"])
    ipcMain.handle(`terminal:${method}`, (_event, request) => {
      if (method === "list" && firstList) {
        firstList = false;
        initialList.resolve(terminals.list(request));
        return releaseList.promise;
      }
      if (method === "list" && holdSelected && request.chatId === "/fixture#5") {
        listing = true;
        return releaseSelected.promise.then(() => terminals.list(request));
      }
      if (method === "resize") resizes.push(`${request.cols}x${request.rows}`);
      return terminals[method](request);
    });
  forwardAppShortcuts(window.webContents);
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") console.error(details.message);
  });
  const evaluate = evaluateWithSource(window);
  const screenshotDir = process.env.MILAGRE_SCREENSHOT_DIR;
  async function screenshot(name) {
    if (!screenshotDir) return;
    await delay(300);
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  // A frame as it is now, mid-animation, without the settling delay.
  async function frame(name) {
    if (!screenshotDir) return;
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  async function waitFor(source, what = source) {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (typeof source === "function" ? source() : await evaluate(source)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${what}`);
  }
  const shown = "window.terminalText()";
  const tabs = '[...document.querySelectorAll("[data-terminal-tab]")].map((tab) => tab.textContent)';
  function press(key, modifiers = []) {
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: key, modifiers });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: key, modifiers });
  }
  async function type(text) {
    for (const char of text) {
      if (char === "\r") press("Return");
      else {
        // As a real key press: xterm reads printable keys from the keypress that follows their keydown.
        window.webContents.sendInputEvent({ type: "keyDown", keyCode: char });
        window.webContents.sendInputEvent({ type: "char", keyCode: char });
        window.webContents.sendInputEvent({ type: "keyUp", keyCode: char });
      }
      await delay(5);
    }
  }
  try {
    await window.loadURL(process.argv[2]);
    if (screenshotDir) window.showInactive();
    await waitFor('!!document.querySelector("[data-panel-toggle=terminal]")', "the Terminals corner button");
    assert.equal(await evaluate('!!document.querySelector("[data-terminal-panel]")'), false, "The panel starts hidden");
    window.webContents.focus();
    const emptyList = await initialList.promise;

    // ⌘J with no Terminal opens the first one, focused, in the Chat's Worktree.
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-panel] .xterm")', "the first Terminal");
    await waitFor('document.activeElement?.classList.contains("xterm-helper-textarea")', "focus in the Terminal");
    // The panel rises as it opens; once it has, the Chat has made room: its prompt sits above the panel, not under it.
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding])")', "the panel to finish opening");
    releaseList.resolve(emptyList);
    const layout = await evaluate(
      '(() => { const prompt = document.querySelector("[data-prompt-editor]").getBoundingClientRect(); const panel = document.querySelector("[data-terminal-panel]").getBoundingClientRect(); return { promptBottom: prompt.bottom, panelTop: panel.top, panelBottom: panel.bottom, height: innerHeight }; })()',
    );
    assert.ok(layout.promptBottom <= layout.panelTop && layout.panelBottom <= layout.height, `The prompt is under the Terminals: ${JSON.stringify(layout)}`);
    // WebGL where the GPU offers WebGL2; where it doesn't (CI's Linux blocklists it), the DOM renderer draws instead.
    const webgl2 = await evaluate('!!document.createElement("canvas").getContext("webgl2")');
    assert.equal(await evaluate("window.terminalGpu()"), webgl2, webgl2 ? "The shown Terminal draws with WebGL" : "The Terminal fell back to the DOM renderer");
    await type("echo milagre-$((40+2)); pwd\r");
    await waitFor(`${shown}.includes("milagre-42") && ${shown}.includes(${JSON.stringify(worktree)})`, "the command's output and the Worktree folder");
    if (path.basename(selectedShell.file) === "zsh") {
      await type("echo shell-name:$0\r");
      await waitFor(`/shell-name:[^\\s]*zsh/.test(${shown})`, "the selected shell is running zsh");
    }
    assert.equal(await evaluate('document.querySelector("[data-panel-toggle=terminal]").getAttribute("aria-pressed")'), "true");
    await type("printf '\\033[32mgreen\\033[0m \\033[1;34mblue\\033[0m\\n'\r");
    await waitFor(`${shown}.includes("green blue")`);
    await screenshot("terminal-dark");
    await evaluate("window.setDark(false)");
    await screenshot("terminal-light");
    await evaluate("window.setDark(true)");

    const terminalId = await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab');
    await evaluate("window.tabsOn(); window.page(true)");
    await evaluate("window.selectChat(2)");
    await waitFor(
      `!!document.querySelector('[data-selected-chat="2"] [data-terminal-slot]:not([data-sliding]) .xterm')`,
      "the shared drawer below the second Chat",
    );
    assert.equal(await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab'), terminalId);
    assert.ok(await evaluate(`${shown}.includes("milagre-42")`), "the second Chat displays the original shell output");
    await evaluate("window.page(false); window.selectChat(1)");
    await waitFor(`!!document.querySelector('[data-selected-chat="1"]')`, "return to the first Chat");
    assert.equal(await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab'), terminalId);
    assert.ok(await evaluate(`${shown}.includes("milagre-42")`), "the same shell output survives switching tabs");
    await evaluate("window.selectChat(4); window.runFromDone()");
    await waitFor(`${shown}.includes("done-5")`, "a late list refresh leaves the selected Done Chat's new shell visible");
    await evaluate("window.selectChat(2)");
    await waitFor(`${shown}.includes("milagre-42")`, "a live Chat keeps its shell separate from the Done Chat");
    press("J", ["meta"]);
    await waitFor('!document.querySelector("[data-terminal-panel]")', "hide before reopening from a Chat without shells");
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding]) .xterm")', "fallback after an empty list");
    assert.equal(await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab'), terminalId);
    await evaluate("window.runFromSecond()");
    await waitFor(`${shown}.includes("second-15")`, "a command opens in the second Chat's shell");
    await evaluate('window.setPlaces([{path: "/one", label: "One"}, {path: "/two", label: "Two"}])');
    await waitFor(`!!document.querySelector('[aria-label="New Terminal"][aria-expanded]')`, "the Link folder menu");
    await evaluate("window.pickNew()");
    await waitFor('document.activeElement?.hasAttribute("data-picker-row")', "the picker above a live shell");
    await evaluate("window.selectChat(1)");
    await waitFor('window.newTerminalChatId === "/fixture#1" && !document.querySelector("[data-picker-panel]")', "switching Chats dismisses the picker");
    assert.ok(await evaluate(`${shown}.includes("second-15")`));
    press("J", ["meta"]);
    await waitFor('!document.querySelector("[data-terminal-panel]")', "hide the shared drawer");
    assert.equal(await evaluate("window.newTerminalChatId"), CHAT, "New Terminal targets the selected Chat even with another Chat's drawer hidden");
    await evaluate("window.selectChat(5)");
    await waitFor('window.newTerminalChatId === "/fixture#5"', "the Chat with no shells");
    await evaluate("window.pickNew()");
    await waitFor('document.activeElement?.hasAttribute("data-picker-row")', "the selected Chat's empty picker");
    press("Escape");
    await waitFor('window.owner === "/fixture#2" && !document.querySelector("[data-terminal-panel]")', "canceling restores the previous drawer owner");
    await evaluate("window.pickNew()");
    await waitFor('document.activeElement?.hasAttribute("data-picker-row")', "focus in the reopened Link picker");
    await evaluate("window.selectChat(1)");
    await waitFor('window.newTerminalChatId === "/fixture#1"', "switch Link Chats without an outside click");
    assert.equal(await evaluate("window.owner"), "/fixture#2", "a pending folder choice cannot own another Chat's drawer");
    await waitFor('!document.querySelector("[data-picker-panel]")', "the previous Chat's folder choices to close");
    assert.equal((await terminals.list({ chatId: "/fixture#5" })).terminals.length, 0);
    await evaluate("window.selectChat(5); window.setPlaces(undefined)");
    await waitFor('window.newTerminalChatId === "/fixture#5"', "return to the Chat without a pending picker");
    holdSelected = true;
    const existing = await terminals.open({ chatId: "/fixture#5" });
    press("J", ["meta"]);
    await waitFor(() => listing, "the selected Chat’s list request");
    assert.equal(await evaluate('!!document.querySelector("[data-terminal-panel]")'), false);
    releaseSelected.resolve();
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding]) .xterm")', "the host shell after a delayed list");
    assert.equal(await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab'), existing.id);
    press("J", ["meta"]);
    await waitFor('!document.querySelector("[data-terminal-panel]")', "hide the host shell");
    await evaluate("window.selectChat(1)");
    await waitFor('window.newTerminalChatId === "/fixture#1"', "the first Chat");
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding]) .xterm")', "reopen from the first Chat");
    assert.equal(await evaluate('document.querySelector("[data-terminal-tab]").dataset.terminalTab'), terminalId);
    assert.ok(await evaluate(`${shown}.includes("milagre-42")`));
    assert.equal((await terminals.list({ chatId: "/fixture#2" })).terminals.length, 1);
    await evaluate("window.selectChat(3)");
    await waitFor('!document.querySelector("[data-terminal-panel]")', "another Worktree has its own drawer");
    await evaluate("window.selectChat(1); window.tabsOff()");
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding]) .xterm")', "return to the original Worktree");
    await evaluate('document.querySelector("[data-terminal-tab]").click()');
    await waitFor('document.activeElement?.classList.contains("xterm-helper-textarea")', "refocus the original shell");

    // A flood is read only as fast as xterm parses it, and the Terminal answers again once it is over.
    await type("seq 1 300000; echo flood-$((1+1))\r");
    await waitFor(`${shown}.includes("flood-2")`, "the end of a 2 MB flood");
    await type("echo after-$((2+2))\r");
    await waitFor(`${shown}.includes("after-4")`, "output after the flood");

    // The PTY takes the panel's size.
    const [{ cols, rows }] = (await terminals.list({ chatId: CHAT })).terminals;
    assert.ok(cols > 80 && rows >= 8, `The PTY was not fitted to the panel: ${cols}x${rows}`);

    // ⌘J hides the panel without ending the shell; ⌘J again brings it back with its output.
    // It falls as it hides and rises as it shows, showing its output all the way: the card keeps its size while the slot
    // moves, so the Terminal isn't refitted, nor the shell resized, on every frame.
    resizes = [];
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-slot][data-sliding]")', "the panel to start falling");
    await delay(60);
    await frame("terminal-closing");
    await waitFor('!document.querySelector("[data-terminal-panel]")', "the panel hidden");
    assert.equal((await terminals.list({ chatId: CHAT })).terminals.length, 1, "Hiding keeps the Terminal");
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-slot][data-sliding]")', "the panel to start rising");
    await delay(60);
    await frame("terminal-opening");
    assert.ok(await evaluate(`${shown}.includes("after-4")`), "The output shows while the panel rises");
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding])")', "the panel to finish opening");
    await waitFor(`${shown}.includes("after-4")`, "the same output after showing it again");
    assert.deepEqual(new Set(resizes), new Set([`${cols}x${rows}`]), `The PTY took other sizes as the panel moved: ${resizes}`);

    // Dragging the divider refits the Terminal as it goes, but the PTY learns only the size it was dropped at.
    resizes = [];
    await evaluate(`(() => {
      const handle = document.querySelector("[aria-label='Resize Terminals']").getBoundingClientRect();
      const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
      document.querySelector("[aria-label='Resize Terminals']").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      window.milagreDrag = { x, y };
    })()`);
    for (let step = 1; step <= 12; step++) {
      await evaluate(`window.dispatchEvent(new PointerEvent("pointermove", { clientX: milagreDrag.x, clientY: milagreDrag.y - ${step * 8} }))`);
      await delay(16);
    }
    await evaluate(`window.dispatchEvent(new PointerEvent("pointerup", { clientX: milagreDrag.x, clientY: milagreDrag.y - 96 }))`);
    await waitFor('document.querySelector("[data-terminal-panel]").getBoundingClientRect().height > 300', "the panel taller after the drag");
    const grown = async () => (await terminals.list({ chatId: CHAT })).terminals[0].rows > rows;
    for (let attempt = 0; attempt < 200 && !(await grown()); attempt++) await delay(25);
    // Long enough for any resize still on its way to arrive and be counted.
    await delay(300);
    const dropped = (await terminals.list({ chatId: CHAT })).terminals[0];
    const panelHeight = await evaluate('document.querySelector("[data-terminal-panel]").getBoundingClientRect().height');
    assert.ok(dropped.rows > rows, `The drag didn't grow the PTY: ${rows} -> ${dropped.rows} rows, panel ${panelHeight}px, sent ${resizes}`);
    assert.deepEqual(resizes, [`${dropped.cols}x${dropped.rows}`], "The PTY was resized once, at the drop");
    assert.equal((await evaluate('localStorage.getItem("milagre.terminal.height")')) !== null, true, "The dropped height is kept");

    // Choosing bash leaves the existing Terminal alone and applies to the next tab.
    const bash = (await terminals.profiles()).shells.find((item) => item.label === "bash");
    if (bash) {
      const existingId = (await terminals.list({ chatId: CHAT })).terminals[0].id;
      await waitFor('!!document.querySelector("[aria-label=\\"Shell for new Terminals\\"]")', "the shell selector");
      await evaluate('document.querySelector("[aria-label=\\"Shell for new Terminals\\"]").click()');
      await waitFor('!!document.querySelector("[role=listbox]")', "available shells");
      await screenshot("terminal-shell-options");
      await evaluate('[...document.querySelectorAll("[role=option]")].find((row) => row.textContent.startsWith("bash")).click()');
      await waitFor('document.querySelector("[aria-label=\\"Shell for new Terminals\\"]").textContent.includes("bash")', "saved bash selection");
      assert.equal((await terminals.profiles()).selectedShell, bash.file);
      assert.equal((await terminals.list({ chatId: CHAT })).terminals[0].id, existingId, "Choosing a shell keeps the existing Terminal");
    }
    // + adds a second tab; a running command makes it busy, and ⌘W asks before ending it.
    await evaluate("document.querySelector(\"[aria-label='New Terminal']\").click()");
    await waitFor(`${tabs}.length === 2`, "a second tab");
    await waitFor(
      `window.terminalHasFocus(document.querySelectorAll("[data-terminal-tab]")[1].dataset.terminalTab) && ${shown}.trim().length > 0`,
      "the second shell to have focus and a prompt",
    );
    if (bash) {
      await type("echo shell-name:$0\r");
      await waitFor(`/shell-name:[^\\s]*bash/.test(${shown})`, "the selected bash shell runs in the new Terminal");
      await screenshot("terminal-selected-bash");
    }
    await type("sleep 30\r");
    await waitFor(`${tabs}[1].includes("sleep")`, "the tab named after its command");
    press("W", [COMMAND]);
    await waitFor(`[...document.querySelectorAll("button")].some((button) => button.textContent === "End sleep")`, "the confirmation");
    assert.equal((await terminals.list({ chatId: CHAT })).terminals.length, 2, "⌘W asks first");
    await screenshot("terminal-confirm-dark");
    // A second ⌘W confirms: focus stayed in the Terminal.
    assert.equal(await evaluate('document.activeElement?.classList.contains("xterm-helper-textarea")'), true);
    press("W", [COMMAND]);
    await waitFor(`${tabs}.length === 1`, "the busy Terminal ended");
    assert.equal((await terminals.list({ chatId: CHAT })).terminals.length, 1);

    // exit ends the last Terminal: its tab and the panel go.
    await evaluate('document.querySelector("[data-terminal-tab]").click()');
    await waitFor('document.activeElement?.classList.contains("xterm-helper-textarea")');
    await type("exit\r");
    await waitFor('!document.querySelector("[data-terminal-panel]")', "the panel closed after exit");
    assert.deepEqual((await terminals.list({ chatId: CHAT })).terminals, []);
    // A linked Chat must keep its Worktree picker open while the empty panel rises.
    await evaluate(
      `window.setPlaces(${JSON.stringify([
        { path: worktree, label: "dev-server" },
        { path: scratch, label: "website" },
      ])})`,
    );
    await delay(300);
    press("J", ["meta"]);
    await waitFor('!!document.querySelector("[data-terminal-slot]:not([data-sliding])")', "the linked Chat picker to finish opening");
    await waitFor('document.querySelectorAll("[data-picker-row]").length === 2', "the linked Worktree choices");
    press("Return");
    await waitFor('!!document.querySelector("[data-terminal-panel] .xterm")', "a Terminal in the chosen linked Worktree");
    await type("pwd\r");
    await waitFor(`${shown}.includes(${JSON.stringify(worktree)})`, "the chosen linked Worktree folder");
    await evaluate('document.querySelector("[aria-label=\\"New Terminal\\"]").click()');
    await waitFor('document.querySelectorAll("[data-picker-row]").length === 2', "the next Terminal's Worktree choices");
    await evaluate('document.querySelectorAll("[data-picker-row]")[1].click()');
    await waitFor(`${tabs}.length === 2`, "a Terminal in the second linked Worktree");
    assert.equal((await terminals.list({ chatId: CHAT })).terminals[1].cwd, scratch);
    await evaluate('document.querySelector("[aria-label=\\"New Terminal\\"]").click()');
    await waitFor('!!document.querySelector("[data-picker-panel]")', "the Worktree picker again");
    await waitFor('document.activeElement?.hasAttribute("data-picker-row")', "keyboard focus in the picker");
    press("Escape");
    await waitFor('!document.querySelector("[data-picker-panel]")', "Escape to dismiss the picker");
    assert.equal((await terminals.list({ chatId: CHAT })).terminals.length, 2);
    await evaluate("window.tabsOn(); window.selectChat(null)");
    await waitFor('window.newTerminalChatId === null && window.owner === "/fixture#1"', "a New Chat draft above the shared shell");
    assert.equal(await evaluate(`document.querySelector('[aria-label="New Terminal"]').disabled`), true, "a draft cannot create a shell for the previous Chat");
    assert.equal(await evaluate(`${tabs}.length`), 2);
    await evaluate("window.selectChat(5)");
    await waitFor('window.newTerminalChatId === "/fixture#5"', "a different Chat above the Link drawer");
    await evaluate(`document.querySelector('[aria-label="New Terminal"]').click()`);
    await waitFor('document.activeElement?.hasAttribute("data-picker-row")', "the foreground Chat's folder choices");
    assert.equal(await evaluate("window.owner"), "/fixture#5", "the drawer plus targets the same Chat as the shortcut");
    await evaluate('document.querySelectorAll("[data-picker-row]")[1].click()');
    await waitFor(`${tabs}.length === 2 && !document.querySelector("[data-picker-panel]")`, "the new shell in the foreground Chat");
    assert.equal((await terminals.list({ chatId: "/fixture#5" })).terminals.at(-1).cwd, scratch);
    assert.equal((await terminals.list({ chatId: CHAT })).terminals.length, 2);
    assert.deepEqual(await evaluate("window.notices"), []);
    console.log("PASS: Terminal commands, sizing, tabs and closing. Escape and Chat switches dismiss Link folder choices and preserve live shell output.");
    window.destroy();
    await terminals.dispose();
    app.exit(0);
  } catch (error) {
    console.error(error);
    window.destroy();
    await terminals.dispose();
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "terminal-fixture",
    module: "/__terminal_fixture.tsx",
    route: "/__terminal__",
    fixture,
  });
}

(process.versions.electron ? electronChecks() : main()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
