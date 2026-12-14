const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, waitForIn } = require("./electron-check.cjs");
const { openRenderer } = require("./renderer-ready.cjs");
const { NEW_CHAT } = require("./sidebar-new-menu.cjs");
const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import "/src/styles.css";
const state = { next_id: 1, projects: { 1: { id: 1, name: "Fixture" } }, worktrees: {}, sessions: {}, connections: {}, events: [], messages: [], approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] };
state.worktrees = { 1: { id: 1, name: "main", path: "/fixture", project_id: 1 } };
state.sessions = {
  3: { id: 3, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle" },
  5: { id: 5, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle" },
};
state.messages = [
  { id: 4, session_id: 3, role: "user", body: "Alpha chat", context: null },
  { id: 6, session_id: 5, role: "user", body: "Beta chat", context: null },
  { id: 7, session_id: 3, role: "user", body: "Second alpha prompt", context: null },
  { id: 8, session_id: 3, role: "user", body: "Commit the changes", context: { kind: "git-action" } },
];
state.next_id = 9;
// A Link that already has a Chat: a new Chat picked for it from the heading must not open that one.
const link = { id: "f1713d69-569d-405b-a0b2-19bfdf565a76", name: "Shop + API", projectIds: ["p1", "p2"], createdAt: "" };
const linkState = { next_id: 9, messagesInChats: true, sessions: { 3: { id: 3, agent_name: "Claude", provider: "claude", status: "Idle", title: "Old link chat", workspacePath: "/w", worktrees: [], summary: { count: 1, firstId: 1, lastId: 1, titleLine: "Old link chat" } } }, messages: [], preparations: {} };
const handlers = new Set();
const snapshots = new Set();
let seq = 0;
window.recoverRuns = () => {
  seq = 0;
  const snapshot = { projects: [], ports: {}, runs: { seq, runs: {} }, eventSeq: seq };
  for (const handler of snapshots) handler(snapshot);
};
window.agentEvent = (chatId, event) => {
  const update = { chatId, seq: ++seq, event };
  for (const handler of handlers) handler(update);
};
const questions = ["Timing", "OTA host", "Keystore"].map(header => ({
  id: header, header, question: header + "?", options: [{ label: "First" }, { label: "Second" }], multiSelect: false, allowOther: true, secret: false,
}));
window.ask = (chatId) => {
  window.agentEvent(chatId, { type: "turn-started" });
  window.agentEvent(chatId, { type: "question-request", requestId: "batch", questions });
};
window.milagre = new Proxy({
  getRuns: () => new Promise(resolve => {
    const alpha = { model: "m", text: "", steps: [], approvals: [], questions: [{ requestId: "batch", questions }], answered: {} };
    window.finishInitialRead = () => resolve({ seq: 0, runs: { "/fixture#3": alpha } });
  }),
  onRuntimeSnapshot: handler => { snapshots.add(handler); return () => snapshots.delete(handler); },
  onAgentEvent: handler => { handlers.add(handler); return () => handlers.delete(handler); },
  answerQuestion: async (chatId, requestId, answers) => {
    if (answers !== null) return false;
    window.agentEvent(chatId, { type: "question-resolved", requestId, outcome: "dismissed" });
    return true;
  },
  listNamedLinks: async () => [link],
  readLink: async () => ({ state: linkState }),
  readChatMessages: async () => ({ messages: [{ id: 1, session_id: 3, role: "user", body: "Old link chat" }], hasMore: false, total: 1 }),
  openNamedLink: () => new Promise((resolve, reject) => {
    window.finishLinkSwitch = () => resolve({ link, projects: [{ id: "p1", path: "/fixture", name: "Fixture" }, { id: "p2", path: "/second", name: "Second" }], state: structuredClone(linkState), version: 1, epoch: "link-host" });
    window.failLinkSwitch = () => reject(new Error("Link unavailable"));
    if (!window.delayLinkSwitch) window.finishLinkSwitch();
  }),
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  getCurrentProject: async () => ({ path: "/fixture", name: "Fixture", state }),
  listRecentProjects: async () => [
    { path: "/fixture", name: "Fixture", openedAt: "" },
    { path: "/second", name: "Second", openedAt: "" },
    { path: "/third", name: "Third", openedAt: "" },
  ],
  readProject: () => new Promise(() => {}),
  switchProject: (path) => new Promise((resolve, reject) => {
    const third = path === "/third" && { sessions: { 9: { id: 9, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle" } }, messages: [{ id: 10, session_id: 9, role: "user", body: "Third chat", context: null }] };
    window.finishProjectSwitch = () => resolve({ path, name: third ? "Third" : "Second", state: { ...state, sessions: {}, messages: [], ...third, worktrees: { 1: { id: 1, name: "main", path, project_id: 1 } } } });
    window.failProjectSwitch = () => reject(new Error("Computer unavailable"));
  }),
  listBranches: async () => ["main"],
  listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }),
  readUsage: async () => ({ providers: [] }),
  getUpdateState: async () => ({ status: "idle" }),
}, { get(target, key) { return target[key] ?? (String(key).startsWith("on") ? () => () => {} : async () => null); } });
const { default: App } = await import("/src/App");
createRoot(document.getElementById("root")).render(<App />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1100, height: 800, show: false, webPreferences: { partition: "chat-drafts-test", backgroundThrottling: false } });
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") console.error(event.message);
  });
  const evaluate = evaluateIn(window);
  const waitFor = waitForIn(evaluate);
  const prompt = `document.querySelector('[data-prompt-editor]')`;
  const type = (text) =>
    evaluate(`(() => {
      const input = ${prompt};
      input.value = ${JSON.stringify(text)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  const promptIs = (text) => waitFor(`${prompt}?.value === ${JSON.stringify(text)}`);
  const press = (key) => evaluate(`${prompt}.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true }))`);
  const trigger = `document.querySelector('[data-promptbar] [data-permission-mode]')`;
  const modeIs = (mode) => `${trigger}?.dataset.permissionMode === ${JSON.stringify(mode.toLowerCase())}`;
  const setPermissionMode = async (mode) => {
    await evaluate(`${trigger}.click()`);
    const footer = `document.querySelector('[data-permission-footer] button[aria-label="Agent permissions"]')`;
    await waitFor(`!!${footer}`);
    await evaluate(`${footer}.click()`);
    const row = `[...document.querySelectorAll('button[data-picker-row]')].find(b => b.textContent.includes('${mode}'))`;
    await waitFor(`!!${row}`);
    await evaluate(`${row}.click()`);
    await waitFor(modeIs(mode));
    await evaluate(`${trigger}.click()`);
    await waitFor(`!document.querySelector('[data-model-picker]')`);
  };
  const expectPermissionMode = async (mode) => {
    await waitFor(modeIs(mode));
  };
  async function pickRow(title) {
    const row = `[...document.querySelectorAll('aside [data-row]')].find(row => row.textContent.includes(${JSON.stringify(title)}))`;
    await waitFor(`!!(${row})`);
    await evaluate(`{ const row = ${row}; row.focus(); row.click(); }`);
  }
  async function openChat(title) {
    await pickRow(title);
    await waitFor(`document.querySelector('[aria-label="Conversation"]')?.textContent.includes(${JSON.stringify(title)})`);
  }
  const newChat = async () => {
    await evaluate(NEW_CHAT);
    await waitFor(`!!document.querySelector('[data-new-chat-pickers]')`);
  };
  async function screenshot(name) {
    const dir = process.env.MILAGRE_SCREENSHOT_DIR;
    if (!dir) return;
    await delay(400);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  try {
    await openRenderer(window, process.argv[2], `!!document.querySelector('[data-sidebar-new]')`);
    await openChat("Alpha chat");
    await waitFor(`document.activeElement === ${prompt} && getSelection().isCollapsed && ${prompt}.contains(getSelection().anchorNode)`);
    await window.webContents.insertText("Draft for alpha");
    await promptIs("Draft for alpha");
    await screenshot("alpha-draft");
    await openChat("Beta chat");
    await promptIs("");
    await screenshot("beta-empty");
    await window.webContents.insertText("Draft for beta");
    await promptIs("Draft for beta");
    console.log("PASS: selecting a sidebar Chat places the caret in its composer and typing follows the next selection");
    await openChat("Alpha chat");
    await promptIs("Draft for alpha");
    await openChat("Alpha chat");
    await waitFor(`document.activeElement === ${prompt}`);
    await openChat("Beta chat");
    await promptIs("Draft for beta");
    console.log("PASS: a draft stays in the Chat it was typed in");
    await newChat();
    await promptIs("");
    await type("Draft for a new chat");
    await openChat("Alpha chat");
    await promptIs("Draft for alpha");
    await newChat();
    await promptIs("Draft for a new chat");
    await screenshot("new-chat-restored");
    console.log("PASS: the new-chat draft comes back after visiting another Chat");

    await openChat("Alpha chat");
    await promptIs("Draft for alpha");
    await press("ArrowUp");
    await promptIs("Second alpha prompt");
    await press("ArrowUp");
    await promptIs("Alpha chat");
    await press("ArrowUp");
    await promptIs("Alpha chat");
    await screenshot("history-oldest");
    await press("ArrowDown");
    await promptIs("Second alpha prompt");
    await press("ArrowDown");
    await promptIs("Draft for alpha");
    await press("ArrowDown");
    await promptIs("Draft for alpha");
    console.log("PASS: Up and Down step through the Chat's sent prompts and restore the draft");

    // A draft that wraps over several rows keeps Up and Down for moving the caret between them.
    const wrapped = "wrapped words ".repeat(60).trim();
    await type(wrapped);
    await promptIs(wrapped);
    await waitFor(`${prompt}.getBoundingClientRect().height > 60`);
    await press("ArrowUp");
    await delay(150);
    await promptIs(wrapped);
    await evaluate(`(() => {
      const range = document.createRange();
      range.setStart(${prompt}, 0);
      range.collapse(true);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    })()`);
    await press("ArrowUp");
    await promptIs("Second alpha prompt");
    await press("ArrowDown");
    await promptIs(wrapped);
    console.log("PASS: Up inside a wrapped draft moves the caret, and recalls history only from its top row");
    await type("Draft for alpha");
    await promptIs("Draft for alpha");

    await openChat("Alpha chat");
    await setPermissionMode("Auto");
    await openChat("Beta chat");
    await expectPermissionMode("Ask");
    await setPermissionMode("Full");
    await openChat("Alpha chat");
    await expectPermissionMode("Auto");
    await openChat("Beta chat");
    await expectPermissionMode("Full");
    await screenshot("beta-permission-full");
    console.log("PASS: permission mode is attached to each chat separately");

    const active = `document.querySelector('[data-composer-question] [role=tab][aria-selected=true]')?.textContent`;
    const first = `document.querySelector('[data-composer-question] [role=radio]')`;
    await evaluate('window.ask("/fixture#5")');
    await waitFor(`${active} === "Timing"`);
    await evaluate(`${first}.click()`);
    await waitFor(`${active} === "OTA host"`);
    await evaluate("window.finishInitialRead()");
    await openChat("Alpha chat");
    await waitFor(`!!${first} || ${prompt}?.value === "Draft for alpha"`);
    assert.equal(await evaluate(active), "Timing", "Alpha's pending question came only from the initial read");
    assert.equal(await evaluate(`${first}.getAttribute("aria-checked")`), "false");
    await evaluate(`document.querySelector('[data-composer-question] [data-tab="2"]').click()`);
    await waitFor(`${active} === "Keystore"`);
    await openChat("Beta chat");
    await waitFor(`!!${first} || ${prompt}?.value === "Draft for beta"`);
    assert.equal(await evaluate(active), "OTA host");
    await evaluate(`document.querySelector('[data-composer-question] [role=tab]').click()`);
    await waitFor(`${active} === "Timing" && ${first}.getAttribute("aria-checked") === "true"`);
    await press("Escape");
    await promptIs("Draft for beta");
    await evaluate('window.ask("/fixture#5")');
    await waitFor(`${active} === "Timing" && ${first}.getAttribute("aria-checked") === "false"`);
    await openChat("Alpha chat");
    await waitFor(`${active} === "Keystore" && ${first}.getAttribute("aria-checked") === "false"`);
    await evaluate(`${first}.click()`);
    await waitFor(`${first}.getAttribute("aria-checked") === "true"`);
    await evaluate(`window.agentEvent("/fixture#3", { type: "question-resolved", requestId: "batch", outcome: "cancelled" })`);
    await promptIs("Draft for alpha");
    await evaluate('window.ask("/fixture#3")');
    await waitFor(`${active} === "Timing"`);
    await evaluate(`document.querySelector('[data-composer-question] [data-tab="2"]').click()`);
    await waitFor(`${active} === "Keystore" && ${first}.getAttribute("aria-checked") === "false"`);
    await evaluate(`${first}.click()`);
    await waitFor(`${first}.getAttribute("aria-checked") === "true"`);
    await evaluate("window.recoverRuns()");
    await promptIs("Draft for alpha");
    await evaluate('window.ask("/fixture#3")');
    await waitFor(`!!${first}`);
    assert.equal(await evaluate(active), "Timing");
    await openChat("Beta chat");
    await evaluate(`for (const chatId of ["/fixture#3", "/fixture#5"]) window.agentEvent(chatId, { type: "turn-completed" })`);
    await promptIs("Draft for beta");
    console.log("PASS: the pending answer and active question stay with their Chat even when request IDs match");

    await newChat();
    await type("Keep this draft visible");
    await evaluate(`document.querySelector('[data-new-chat-project]').click()`);
    const second = `[...document.querySelectorAll('[data-new-chat-heading] [data-picker-row]')].find(row => row.querySelector('strong')?.textContent === 'Second')`;
    await waitFor(`!!(${second})`);
    await evaluate(`(${second}).click()`);
    await waitFor(`typeof window.finishProjectSwitch === 'function'`);
    await promptIs("Keep this draft visible");
    await type("Edited while connecting");
    await evaluate(`window.failProjectSwitch()`);
    await waitFor(`document.body.textContent.includes('Computer unavailable')`);
    await promptIs("Edited while connecting");
    await evaluate(`window.finishProjectSwitch = null; document.querySelector('[data-new-chat-project]').click()`);
    await waitFor(`!!(${second})`);
    await evaluate(`(${second}).click()`);
    await waitFor(`typeof window.finishProjectSwitch === 'function'`);
    await evaluate(`window.finishProjectSwitch()`);
    await waitFor(`document.querySelector('[data-new-chat-project]')?.textContent.includes('Second')`);
    await promptIs("Edited while connecting");
    console.log("PASS: a slow or failed Project switch keeps the draft visible and carries edits made during the wait");

    await type("Carry me to the Link");
    await evaluate(`document.querySelector('[data-new-chat-project]').click()`);
    const linkRow = `[...document.querySelectorAll('[data-new-chat-heading] [data-picker-row]')].find(row => row.querySelector('strong')?.textContent === 'Shop + API')`;
    await waitFor(`!!(${linkRow})`);
    await evaluate(`window.delayLinkSwitch = true`);
    await evaluate(`(${linkRow}).click()`);
    await waitFor(`typeof window.failLinkSwitch === 'function'`);
    await promptIs("Carry me to the Link");
    await type("Edited while Link opens");
    await evaluate(`window.failLinkSwitch()`);
    await waitFor(`document.body.textContent.includes('Link unavailable')`);
    await promptIs("Edited while Link opens");
    console.log("PASS: a rejected Link open keeps the latest draft in its source Project");

    const pickLink = async () => {
      await evaluate(`window.finishLinkSwitch = null; document.querySelector('[data-new-chat-project]').click()`);
      await waitFor(`!!(${linkRow})`);
      await evaluate(`(${linkRow}).click()`);
      await waitFor(`typeof window.finishLinkSwitch === 'function'`);
    };
    await pickLink();
    await newChat();
    await evaluate(`window.finishLinkSwitch()`);
    await delay(150);
    await waitFor(`document.querySelector('[data-new-chat-project]')?.textContent.includes('Second')`);
    await promptIs("Edited while Link opens");
    console.log("PASS: superseded Link opens do not adopt or consume the source draft");

    await pickLink();
    await promptIs("Edited while Link opens");
    await type("Latest Link draft");
    await evaluate(`window.finishLinkSwitch()`);
    await promptIs("Latest Link draft");
    await waitFor(`!document.querySelector('[aria-label="Conversation"]')?.textContent.includes('Old link chat')`);
    await screenshot("link-new-chat-draft");
    console.log("PASS: a slow Link open carries the latest draft to a new Chat, not its last Chat");

    await waitFor(`document.querySelector('[data-new-chat-project]')?.getAttribute('aria-label') === 'Link: Shop + API'`);
    await waitFor(`document.querySelector('[data-composer-tray] [data-new-chat-label]')?.textContent === 'Fixture, Second'`);
    console.log("PASS: a Link's new Chat keeps the heading and the tray a Project's new Chat has");

    await type("Edited in the Link");
    await newChat();
    await promptIs("");
    await pickLink();
    await promptIs("");
    await evaluate(`window.finishLinkSwitch()`);
    await promptIs("Edited in the Link");
    console.log("PASS: a cached Link keeps its destination draft on an empty handoff and never replays the previous transfer");

    const secondRow = `[...document.querySelectorAll('[data-new-chat-heading] [data-picker-row]')].find(row => row.querySelector('strong')?.textContent === 'Second')`;
    const pickSecond = async (outcome) => {
      await evaluate(`window.${outcome} = null; document.querySelector('[data-new-chat-project]').click()`);
      await waitFor(`!!(${secondRow})`);
      await evaluate(`(${secondRow}).click()`);
      await waitFor(`typeof window.${outcome} === 'function'`);
    };
    const linkHeading = `document.querySelector('[data-new-chat-project]')?.getAttribute('aria-label') === 'Link: Shop + API'`;
    await pickSecond("failProjectSwitch");
    await evaluate(`window.failProjectSwitch()`);
    await waitFor(
      `[...document.querySelectorAll('[role="status"]')].some(el => el.textContent.includes('Computer unavailable') && el.getClientRects().length)`,
    );
    await waitFor(linkHeading);
    await promptIs("Edited in the Link");
    console.log("PASS: a failed cached Project open shows the error on the Link and leaves its draft available for retry");

    await pickSecond("finishProjectSwitch");
    await promptIs("Edited in the Link");
    await type("Edited while Second opens");
    await evaluate(`window.finishProjectSwitch()`);
    await waitFor(`document.querySelector('[data-new-chat-project]')?.getAttribute('aria-label')?.startsWith('Project:')`);
    await promptIs("Edited while Second opens");
    console.log("PASS: a Project picked in a Link's new Chat heading takes the Link's draft when it shows and keeps edits made while it opens");

    await evaluate(`window.finishProjectSwitch = null`);
    await openChat("Alpha chat");
    await evaluate(`window.finishProjectSwitch?.()`);
    await newChat();
    await type("");
    await pickLink();
    await evaluate(`window.finishLinkSwitch()`);
    await waitFor(linkHeading);
    await promptIs("");
    await pickSecond("finishProjectSwitch");
    await evaluate(`window.finishProjectSwitch()`);
    await waitFor(`document.querySelector('[data-new-chat-project]')?.getAttribute('aria-label')?.startsWith('Project:')`);
    await promptIs("Edited while Second opens");
    console.log("PASS: the Link gives its draft up once the Project shows, and an empty handoff keeps the Project's own draft");

    await pickLink();
    await evaluate(`window.finishLinkSwitch()`);
    await waitFor(linkHeading);
    await type("Stay until Third opens");
    const pickThird = async () => {
      await evaluate(`window.finishProjectSwitch = null; document.querySelector('[data-new-chat-project]').click()`);
      const thirdRow = `[...document.querySelectorAll('[data-new-chat-heading] [data-picker-row]')].find(row => row.querySelector('strong')?.textContent === 'Third')`;
      await waitFor(`!!(${thirdRow})`);
      await evaluate(`(${thirdRow}).click()`);
      await waitFor(`typeof window.finishProjectSwitch === 'function'`);
    };
    await pickThird();
    await evaluate(`void (window.finishFirstThird = window.finishProjectSwitch)`);
    await waitFor(linkHeading);
    await promptIs("Stay until Third opens");
    await pickThird();
    await evaluate(`window.finishProjectSwitch()`);
    await waitFor(`document.querySelector('[data-new-chat-project]')?.getAttribute('aria-label')?.includes('Third')`);
    await promptIs("Stay until Third opens");
    await openChat("Third chat");
    await evaluate(`window.finishFirstThird()`);
    await delay(150);
    await waitFor(`document.querySelector('[aria-label="Conversation"]')?.textContent.includes('Third chat')`);
    await newChat();
    await promptIs("Stay until Third opens");
    console.log("PASS: a superseded Project opening from a Link's heading neither takes the draft nor restarts the Chat shown");
    await evaluate(`window.finishLinkSwitch = null`);
    await pickRow("Old link chat");
    await waitFor(`typeof window.finishLinkSwitch === 'function'`);
    await evaluate(`window.finishLinkSwitch()`);
    await waitFor(`document.querySelector('[aria-label="Conversation"]')?.textContent.includes('Old link chat')`);
    await window.webContents.insertText("Link draft");
    await promptIs("Link draft");
    console.log("PASS: sidebar focus follows a Chat in another workspace");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "chat-drafts-fixture",
    module: "/__chat_drafts_fixture.tsx",
    route: "/__chat_drafts__",
    fixture,
  });
}

runCheck(browserChecks, main);
