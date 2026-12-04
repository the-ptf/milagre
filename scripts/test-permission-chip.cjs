const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, tempProfile } = require("./electron-check.cjs");
const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles.css';
const state = { next_id: 8, projects: { 1: { id: 1, name: 'Milagre' } }, worktrees: { 1: { id: 1, name: 'main', path: '/fixture', project_id: 1 } }, sessions: { 3: { id: 3, worktree_id: 1, agent_name: 'Claude', provider: 'claude', status: 'Idle' }, 5: { id: 5, worktree_id: 1, agent_name: 'Other', provider: 'claude', status: 'Idle' } }, connections: {}, events: [], messages: [{ id: 4, session_id: 3, role: 'user', body: 'Review PR 10923', context: null, model: 'claude-opus-5-5' }, { id: 6, session_id: 5, role: 'user', body: 'Other chat', context: null }], approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] };
window.listeners = [];
window.emitAgent = event => {
  const ended = ['turn-completed', 'turn-failed', 'turn-cancelled'].includes(event.type);
  window.listeners.forEach(fn => fn({ chatId: '/fixture#3', event, ...(ended ? { state: { ...state } } : {}) }));
};
window.milagre = new Proxy({
  readContextSettings: async () => ({ buttonThreshold: 70, autoThreshold: 85, autoCompact: false }),
  simulators: { list: async () => ({ devices: [], supported: true }) },
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  getCurrentProject: async () => ({ path: '/fixture', name: 'Milagre', state }),
  listRecentProjects: async () => [], listBranches: async () => ['main'], listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }), readUsage: async () => ({ providers: [] }), getUpdateState: async () => ({ status: 'idle' }),
  setAgentPermissionMode: async (chatId, mode) => { window.modeSet = { chatId, mode }; },
  onAgentEvent: fn => { window.listeners.push(fn); return () => { window.listeners = window.listeners.filter(x => x !== fn); }; },
}, { get(target, key) { return target[key] ?? (String(key).startsWith('on') ? () => () => {} : async () => null); } });
// New Chats start in Full on this device.
localStorage.setItem('milagre-settings', JSON.stringify({ theme: 'dark', defaultPermissionMode: 'full' }));
const { default: App } = await import('/src/App');
createRoot(document.getElementById('root')).render(<App />);
`;
async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-permission-chip-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1000, height: 760, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = async (source, tries = 200) => {
    for (let n = 0; n < tries; n++) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw Error("Timed out: " + source);
  };
  const chip = () =>
    evaluate(`({ ask: "Ask", auto: "Auto", full: "Full" })[document.querySelector('[data-promptbar] [data-permission-mode]').dataset.permissionMode]`);
  const emit = (event) => evaluate(`window.emitAgent(${JSON.stringify(event)})`);
  const screenshot = screenshotOf(window, { delayMs: 900, invalidate: true });
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(String.raw`!!document.querySelector("[data-prompt-editor]")`, 800);
    await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '2', metaKey: true, bubbles: true, cancelable: true }))`);
    await waitFor(String.raw`document.querySelector("[aria-current=page]")?.textContent.includes("Review PR 10923")`);
    assert.equal(await chip(), "Full", "an idle Chat with no pick shows the default");

    await emit({ type: "message-sent", model: "claude-opus-5-5", permissionMode: "ask" });
    await emit({ type: "turn-started", turnId: "t-1" });
    await emit({
      type: "permission-request",
      requestId: "r-1",
      kind: "command",
      tool: "Bash",
      title: "Run this command?",
      description: "Fetch PR review comments and body",
      command: "gh pr view 10923 --json body -q .body",
      allowForChat: true,
    });
    await waitFor(String.raw`document.body.textContent.includes("Fetch PR review comments and body")`);
    await waitFor(String.raw`document.querySelector('[data-promptbar] [data-permission-mode]').dataset.permissionMode === "ask"`);
    await screenshot("running-in-ask");

    await emit({ type: "turn-completed", turnId: "t-1" });
    await waitFor(String.raw`document.querySelector('[data-promptbar] [data-permission-mode]').dataset.permissionMode === "full"`);

    await emit({ type: "message-sent", model: "claude-opus-5-5", permissionMode: "ask" });
    await waitFor(String.raw`document.querySelector('[data-promptbar] [data-permission-mode]').dataset.permissionMode === "ask"`);
    await evaluate(`document.querySelector('[data-promptbar] [data-permission-mode]').click()`);
    await waitFor(String.raw`!!document.querySelector('[data-permission-footer] button[aria-label="Agent permissions"]')`);
    await evaluate(`document.querySelector('[data-permission-footer] button[aria-label="Agent permissions"]').click()`);
    await waitFor(String.raw`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Auto mode"))`);
    await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Auto mode")).click()`);
    await waitFor(String.raw`document.querySelector('[data-promptbar] [data-permission-mode]').dataset.permissionMode === "auto"`);
    assert.deepEqual(await evaluate("window.modeSet"), { chatId: "/fixture#3", mode: "auto" });
    await screenshot("picked-auto");

    assert.deepEqual(errors, []);
    console.log("Permission chip checks passed.");
    app.exit(0);
  } catch (error) {
    console.error(error);
    await screenshot("failure").catch(() => {});
    app.exit(1);
  }
}
async function main() {
  await fixtureCheck({ entry: __filename, name: "permission-chip-fixture", module: "/__chip.tsx", route: "/__chip", fixture });
}
runCheck(browserChecks, main, { exitApp: true });
