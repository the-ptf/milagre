// Run with npm test -- --only test-sidebar-hidden-workspace. The real App against a stand-in for main, with a Link and a
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { useAsyncMiddleware } = require("./async-middleware.cjs");
const { evaluateIn, runCheck, screenshotOf, tempProfile } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import { updateSettings } from "/src/lib/settings";
import { ORCHESTRATOR_DEFAULTS, normalizeOrchestratorMemory, normalizeOrchestratorMessages, normalizeOrchestratorTask } from "@milagre/shared/orchestrator";
import "/src/styles.css";
const local = { next_id: 3, projects: { 1: { id: 1, name: "milagre-ade" } }, worktrees: { 1: { id: 1, name: "main", path: "/work/milagre-ade", project_id: 1 } }, sessions: { 2: { id: 2, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle", title: "Local chat" } }, connections: {}, events: [], messages: [{ id: 2, session_id: 2, role: "user", body: "Local" }], approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] };
window.computerList = [
  { id: "c-atlas", name: "atlas", hostId: "a".repeat(22), relayHost: "relay.milagre.cloud", state: "online", route: "lan", lastSeen: Date.now(), addedAt: 1, message: null, lan: true, lanRoutes: [] },
];
const computerEvents = new Set();
const session = (id, title) => ({ id, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle", title, summary: { count: 2, firstId: id * 10, lastId: id * 10 + 1, titleLine: title, lastAt: Date.now() - id * 1000, firstAt: Date.now() - id * 2000 } });
const remoteState = (ids) => ({ next_id: 20, projects: { 1: { id: 1, name: "p" } }, worktrees: { 1: { id: 1, name: "main", path: "/remote", project_id: 1 } }, sessions: Object.fromEntries(ids.map((id) => [id, session(id, "Remote chat " + id)])), connections: {}, events: [], messages: [], messagesInChats: true, approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] });
const KEY = "c-atlas|/Users/a/atlas-web";
// atlas's Project, numbered as a host that sends patches numbers it; pushRemote is a new Chat arriving as a patch.
window.scopeDelay = 0;
const waitLists = async (value) => { await new Promise(resolve => setTimeout(resolve, window.scopeDelay)); return value; };
window.remote = { state: remoteState([4]), version: 1 };
window.pushRemote = (ids) => {
  window.remote.state = remoteState(ids);
  window.remote.version++;
  for (const callback of computerEvents) callback({ channel: "project:state", payload: { path: KEY, patch: { v: window.remote.state }, base: window.remote.version - 1, version: window.remote.version, epoch: "fixture-host" } });
};
// A Link on atlas too, as main qualifies its id.
const LINK_ID = "c-atlas|11111111-2222-4333-8444-555555555555";
const link = { id: LINK_ID, name: "RD Food", projectIds: ["p1"], createdAt: "" };
const linkState = { next_id: 9, messagesInChats: true, sessions: { 3: { id: 3, agent_name: "Claude", provider: "claude", status: "Idle", title: "Link chat", workspacePath: "/w", worktrees: [], summary: { count: 1, firstId: 1, lastId: 1, titleLine: "Link chat" } } }, messages: [], preparations: {} };
const remoteBridge = new Proxy({
  listRecentProjects: async () => waitLists([{ path: KEY, name: "atlas-web" }]),
  listNamedLinks: async () => waitLists([link]),
  openNamedLink: async () => ({ link, projects: [{ id: "p1", path: KEY, name: "atlas-web" }], state: structuredClone(linkState), version: 1, epoch: "link-host" }),
  readLink: async () => ({ link, state: structuredClone(linkState), version: 1, epoch: "link-host" }),
  readProject: async (key, options) => (options?.state === false ? { path: KEY, name: "atlas-web", git: true, version: window.remote.version, epoch: "fixture-host" } : { path: KEY, name: "atlas-web", git: true, state: structuredClone(window.remote.state), version: window.remote.version, epoch: "fixture-host" }),
  readChatMessages: async () => ({ messages: [], hasMore: false, total: 0 }),
  getRuns: async () => ({ runs: {}, seq: 0 }),
  listBranches: async () => ["main"],
  getCachedUsage: async () => ({ providers: [] }),
  readUsage: async () => ({ providers: [] }),
}, { get(target, key) { return target[key] ?? (String(key).startsWith("on") ? () => () => {} : async () => null); } });
const waitingTask = normalizeOrchestratorTask({ id: "t-asking", projectPath: "/work/milagre-ade", prompt: "Add a dark mode toggle", state: "needs-answer", createdAt: Date.now(), question: { text: "Settings or the top bar?", options: [{ label: "Settings" }, { label: "Top bar" }] } });
const placingTask = normalizeOrchestratorTask({ id: "t-placing", prompt: "Tidy the release notes", state: "needs-project", createdAt: Date.now() });
const angeloMessages = normalizeOrchestratorMessages([
  ...Array.from({ length: 14 }, (_, i) => ({ id: "m" + i, role: i % 2 ? "bot" : "user", at: Date.now() - (14 - i) * 60000, text: "Message " + i + ": " + "a line long enough to wrap in the thread. ".repeat(4) })),
  { id: "m14", role: "user", taskId: "t-asking", at: Date.now() - 30000, text: "Add a dark mode toggle" },
  { id: "m15", role: "bot", kind: "brief", taskId: "t-asking", at: Date.now() - 20000, text: "", brief: { title: "Add a dark mode toggle", summary: "Add a switch between light and dark appearance.", assumptions: ["It follows the system appearance until changed"], checks: [], prompt: "Add a dark mode toggle." } },
]);
const angeloEvents = new Set();
window.showWaitingTask = async (show) => {
  const snapshot = await window.milagre.readOrchestrator();
  for (const notify of angeloEvents) notify(show ? snapshot : { ...snapshot, tasks: [placingTask] });
};
window.milagre = new Proxy({
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getCurrentProject: async () => ({ path: "/work/milagre-ade", name: "milagre-ade", state: local }),
  listRecentProjects: async () => [{ path: "/work/milagre-ade", name: "milagre-ade" }],
  readProject: async () => ({ path: "/work/milagre-ade", name: "milagre-ade", state: local }),
  switchProject: async () => ({ path: "/work/milagre-ade", name: "milagre-ade", state: local }),
  listProjects: async () => [{ id: "p1", path: "/work/milagre-ade", name: "milagre-ade" }],
  readOrchestratorProjects: async () => [{ path: "/work/milagre-ade", name: "milagre-ade", included: true }],
  listNamedLinks: async () => [],
  readChatMessages: async () => ({ messages: [], hasMore: false, total: 0 }),
  listBranches: async () => ["main"],
  listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }),
  readUsage: async () => ({ providers: [] }),
  getUpdateState: async () => ({ status: "idle" }),
  getAppVersion: async () => "0.0.0",
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  getRuns: async () => ({ runs: {}, seq: 0 }),
  readOrchestrator: async () => ({ settings: { ...ORCHESTRATOR_DEFAULTS, enabled: true, tourDone: true }, tasks: [waitingTask, placingTask], memory: normalizeOrchestratorMemory(null), messages: angeloMessages, assistant: null }),
  onOrchestrator: (notify) => (angeloEvents.add(notify), () => angeloEvents.delete(notify)),
  on: (id) => remoteBridge,
  getPhoneStatus: async () => ({ enabled: false, state: "off", remote: "none" }),
  listDevices: async () => [],
  listPendingDevices: async () => [],
  onDevicesPending: () => () => {},
  onComputersChanged: () => () => {},
  onComputerEvent: (callback) => (computerEvents.add(callback), () => computerEvents.delete(callback)),
  computers: {
    list: async () => ({ thisMac: "victor-mbp", computers: window.computerList }),
    setEnabled: async () => {},
    invoke: async (id, method) => (method === "daemon:status" ? { version: "0.121.0" } : method === "project:recent" ? [] : null),
    note: async (id, line) => void (window.notes ??= []).push(line),
  },
}, { get(target, key) { return target[key] ?? (String(key).startsWith("on") ? () => () => {} : async () => null); } });
updateSettings({ defaultModelId: "claude-opus-5-5", defaultPermissionMode: "ask", otherComputers: true, chatList: "grouped" });
window.oneList = () => updateSettings({ chatList: "list" });
const { default: App } = await import("/src/App");
createRoot(document.getElementById("root")).render(<App />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-sidebar-hidden-workspace-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1280, height: 760, show: true, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = async (source, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${source}`);
  };
  const screenshot = screenshotOf(window, { invalidate: true });
  const KEY = "c-atlas|/Users/a/atlas-web";
  const LINK = "milagre-link:c-atlas|11111111-2222-4333-8444-555555555555";
  const rows = (scope) =>
    evaluate(`[...document.querySelectorAll('[data-sidebar-scope="${scope}"] [data-chat-id]')].map((row) => row.dataset.chatId).join(",")`);
  const current = () => evaluate(`document.querySelector('[data-sidebar-scope][data-current]')?.dataset.sidebarScope ?? null`);
  const open = async (scope, id) => {
    await evaluate(`document.querySelector('[data-sidebar-scope="${scope}"] [data-chat-id="${id}"] [data-row]').click()`);
    const seen = [];
    const deadline = Date.now() + 800;
    while (Date.now() < deadline) {
      const value = await rows(KEY);
      if (seen.at(-1) !== value) seen.push(value);
      await delay(15);
    }
    assert.equal(await current(), scope);
    return seen;
  };
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector('[data-sidebar-scope="${KEY}"] [data-chat-id]') && !document.querySelector('.startup-splash-screen')`, 20000);
    await evaluate("window.scopeDelay = 400");
    assert.deepEqual(await open(LINK, "3"), ["4"], "a new Link sidebar keeps the remote list while its own reads are pending");
    assert.equal(await evaluate(`document.querySelectorAll('aside [data-orchestrator-row]').length`), 1, "a Link's sidebar shows Angelo's row");
    assert.deepEqual(await open(KEY, "4"), ["4"]);
    await open(LINK, "3");
    await evaluate(`window.pushRemote([4, 5])`);
    await waitFor(`[...document.querySelectorAll('[data-sidebar-scope="${KEY}"] [data-chat-id]')].length === 2`);
    assert.deepEqual(await open(KEY, "5"), ["5,4"]);
    await evaluate(`window.pushRemote([4, 5, 6])`);
    await waitFor(`[...document.querySelectorAll('[data-sidebar-scope="${KEY}"] [data-chat-id]')].length === 3`);
    assert.deepEqual(await open(LINK, "3"), ["6,5,4"], "the Link's sidebar shows the Chat that came while the Project was on screen");
    await screenshot("link-after-remote-change");
    assert.deepEqual(await open(KEY, "6"), ["6,5,4"]);
    await evaluate("window.oneList(); window.pushRemote(Array.from({length: 25}, (_, i) => i + 4))");
    await waitFor('document.querySelectorAll("aside [data-chat-id]").length >= 27');
    await evaluate('document.querySelector(".sidebar-scroll").scrollTop = 300');
    await delay(50);
    const before = await evaluate('[...document.querySelectorAll("aside [data-chat-id]")].map(row => row.dataset.chatId).join(",")');
    await evaluate(`document.querySelector('aside [data-chat-id="3"] [data-row]').click()`);
    const frames = await evaluate(`new Promise(resolve => {
      const seen = [];
      const end = performance.now() + 700;
      const read = () => {
        seen.push({ rows: [...document.querySelectorAll('aside [data-chat-id]')].map(row => row.dataset.chatId).join(','), top: document.querySelector('.sidebar-scroll')?.scrollTop });
        if (performance.now() < end) requestAnimationFrame(read); else resolve(seen);
      };
      requestAnimationFrame(read);
    })`);
    assert.ok(frames.length > 2);
    assert.ok(
      frames.every((frame) => frame.rows === before),
      "every frame keeps all rows in order during a slow Link switch",
    );
    assert.ok(
      frames.every((frame) => frame.top === 300),
      "every frame keeps the sidebar's scroll offset: " + JSON.stringify([...new Set(frames.map((frame) => frame.top))]),
    );
    await screenshot("one-list-after-link-switch");
    const panelOpen = `!!document.querySelector('[data-orchestrator-waiting]')`;
    const move = (from, to) =>
      evaluate(
        `document.querySelector('${from}').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.querySelector('${to}') }))`,
      );
    await move("[data-prompt-editor]", "aside [data-orchestrator-row]");
    await waitFor(panelOpen);
    await move("aside [data-orchestrator-row]", "[data-orchestrator-waiting]");
    await evaluate("window.pushRemote(Array.from({length: 26}, (_, i) => i + 4))");
    await waitFor('document.querySelectorAll("aside [data-chat-id]").length >= 28');
    await evaluate('document.querySelector(".sidebar-scroll").scrollTop = 120');
    await delay(600);
    assert.ok(await evaluate(panelOpen), "Angelo's waiting panel stays open through a Chat update and a scroll elsewhere");
    await screenshot("angelo-waiting-after-update");
    await move("[data-orchestrator-waiting]", "[data-prompt-editor]");
    await waitFor(`!${panelOpen}`);
    const slot = () => evaluate(`document.querySelector('[data-workspace-slot]').dataset.workspaceSlot`);
    const angeloShown = `document.querySelector('[data-workspace-slot]').dataset.workspaceSlot === 'project' && document.querySelector('aside [data-orchestrator-row]')?.getAttribute('aria-current') === 'page'`;
    assert.equal(await slot(), "link");
    await evaluate(`document.querySelector('button[aria-label="Command palette"]').click()`);
    await waitFor(`[...document.querySelectorAll('dialog[aria-label="Command palette"] [role=option]')].some((option) => option.textContent === 'Angelo')`);
    await evaluate(
      `[...document.querySelectorAll('dialog[aria-label="Command palette"] [role=option]')].find((option) => option.textContent === 'Angelo').click()`,
    );
    await waitFor(angeloShown);
    await evaluate(`document.querySelector('aside [data-chat-id="3"]').scrollIntoView({ block: "nearest" })`);
    await waitFor(`!!document.querySelector('aside [data-chat-id="3"] [data-row]')`);
    await evaluate(`document.querySelector('aside [data-chat-id="3"] [data-row]').click()`);
    await waitFor(`document.querySelector('[data-workspace-slot]').dataset.workspaceSlot === 'link'`);
    await evaluate(`document.querySelector('aside [data-orchestrator-row]').click()`);
    await waitFor(angeloShown);
    await screenshot("angelo-from-link");
    const lastAboveComposer = `(() => {
      const composer = document.querySelector('[data-orchestrator-page] [data-composer-dock] > div')?.getBoundingClientRect();
      const last = [...document.querySelectorAll('[data-orchestrator-thread] [data-thread-message]')].at(-1)?.getBoundingClientRect();
      return Boolean(composer && last) && last.bottom <= composer.top;
    })()`;
    await waitFor(lastAboveComposer);
    const pickView = async (label) => {
      await evaluate(`document.querySelector('[data-angelo-pill]').click()`);
      await waitFor(`[...document.querySelectorAll('[data-angelo-menu] [role=menuitemradio]')].some((item) => item.textContent === '${label}')`);
      await evaluate(`[...document.querySelectorAll('[data-angelo-menu] [role=menuitemradio]')].find((item) => item.textContent === '${label}').click()`);
    };
    const returnFromWorktree = async () => {
      await evaluate(`document.querySelector('aside [data-chat-id="2"] [data-row]').click()`);
      await waitFor(`!document.querySelector('[data-orchestrator-page]') && !!document.querySelector('[data-prompt-editor]')`);
      await evaluate(`document.querySelector('aside [data-orchestrator-row]').click()`);
      await waitFor(`${angeloShown} && !!document.querySelector('[data-angelo-pill]')`);
    };
    const project = `document.querySelector('[data-orchestrator-board] button[aria-label="Project"]')`;
    await pickView("Board");
    await waitFor(`!!${project}`);
    const pickProject = async (name) => {
      await evaluate(`${project}.click()`);
      const option = `[...document.querySelectorAll('[role=listbox] [role=option]')].find(row => row.textContent === '${name}')`;
      await waitFor(`!!${option}`);
      await evaluate(`${option}.click()`);
      await waitFor(`${project}.textContent === '${name}'`);
    };
    await pickProject("milagre-ade");
    await returnFromWorktree();
    assert.equal(await evaluate(`${project}?.textContent`), "milagre-ade", "Angelo restores the same filtered Board");
    const taskCount = `document.querySelector('[data-orchestrator-board] h2 + span').textContent`;
    await evaluate("window.showWaitingTask(false)");
    await waitFor(`!document.querySelector('[data-orchestrator-board]').textContent.includes('Add a dark mode toggle')`);
    assert.equal(await evaluate(`${project}.textContent`), "milagre-ade", "the selected Project stays visible when its last task disappears");
    assert.equal(await evaluate(taskCount), "0");
    await pickProject("All Projects");
    await evaluate("window.showWaitingTask(true)");
    await waitFor(`${taskCount} === '2'`);
    assert.equal(await evaluate(`${project}.textContent`), "All Projects", "restoring a task respects the new filter");
    await pickView("Chat");
    await waitFor(`!!document.querySelector('[data-orchestrator-thread]')`);
    await returnFromWorktree();
    assert.ok(await evaluate(`!!document.querySelector('[data-orchestrator-thread]')`), "choosing Chat replaces the remembered Board");
    console.log("PASS: Angelo restores the filtered Board and then Chat after a Worktree switch");
    await pickView("Today");
    await waitFor(`!!document.querySelector('[data-orchestrator-today] h2')`);
    assert.equal(await evaluate(`document.querySelector('[data-orchestrator-today] h2').textContent`), "Today");
    assert.equal(await evaluate(`document.querySelector('[data-angelo-pill]').textContent.includes('Today')`), true, "the pill reads Angelo Today");
    await pickView("Chat");
    await waitFor(`!!document.querySelector('[data-orchestrator-thread]')`);
    await pickView("Routines");
    await waitFor(`!!document.querySelector('[data-orchestrator-routines]')`);
    await pickView("Chat");
    await waitFor(`!!document.querySelector('[data-orchestrator-thread]')`);
    await waitFor(lastAboveComposer).catch(async (error) => {
      const geometry = await evaluate(
        `JSON.stringify({ dock: document.querySelector('[data-orchestrator-page] [data-composer-dock]')?.parentElement.style.getPropertyValue('--composer-dock'), composer: document.querySelector('[data-orchestrator-page] [data-composer-dock] > div')?.getBoundingClientRect().top, last: [...document.querySelectorAll('[data-orchestrator-thread] [data-thread-message]')].at(-1)?.getBoundingClientRect().bottom })`,
      );
      throw new Error(`Angelo's last message sits under the composer after Routines › Chat: ${geometry} ${error.message.slice(0, 40)}`);
    });
    await screenshot("angelo-back-from-routines");
    const pillCentered = `(() => {
      const pill = document.querySelector('[data-angelo-pill]').getBoundingClientRect();
      const x = (pill.left + pill.right) / 2;
      return Math.abs(x - innerWidth / 2) < 1 && !!document.elementFromPoint(x, (pill.top + pill.bottom) / 2)?.closest('[data-angelo-pill]');
    })()`;
    await waitFor(pillCentered);
    assert.equal(
      await evaluate(
        `document.querySelectorAll('[data-orchestrator-page] [data-orchestrator-side-panel], [data-orchestrator-page] button[aria-label*="side panel"], [data-orchestrator-page] button[aria-label^="Open "][aria-label$="Chat"]').length`,
      ),
      0,
      "Angelo's header has no side panel toggle or Chat button, and no side panel: the board and the pill's menu cover both",
    );
    const inline = `document.querySelector('[data-orchestrator-thread] [data-thread-question="t-asking"]')`;
    await waitFor(`!!${inline}`);
    await evaluate(`${inline}.scrollIntoView({ block: "center" })`);
    assert.equal(
      await evaluate(
        `JSON.stringify({ heading: ${inline}.querySelector('h3')?.textContent, options: [...${inline}.querySelectorAll('[role=radio]')].map((option) => option.textContent), other: ${inline}.querySelector('input')?.placeholder ?? null, after: ${inline}.previousElementSibling?.getAttribute('data-thread-message'), composer: document.querySelector('[data-orchestrator-question]')?.textContent.includes('Settings or the top bar?') ?? false, more: [...document.querySelectorAll('[data-orchestrator-page] button')].some((button) => /More context/.test(button.textContent)) })`,
      ),
      JSON.stringify({ heading: "Settings or the top bar?", options: ["1Settings", "2Top bar"], other: "Other", after: "m15", composer: false, more: false }),
      "Angelo's question sits in the conversation under its brief with its options and a typed Other as the last one; the composer card and More context never show it",
    );
    await screenshot("angelo-question-inline");
    const question = `!!document.querySelector('[data-orchestrator-page] [data-orchestrator-question]')`;
    const hiddenRow = `document.querySelector('[data-orchestrator-page] [data-orchestrator-hidden-questions]')`;
    await waitFor(question);
    await evaluate(
      `[...document.querySelectorAll('[data-orchestrator-page] [data-orchestrator-question] button')].find((button) => button.textContent === 'Hide').click()`,
    );
    await waitFor(`!${question} && ${hiddenRow}?.textContent.includes('1 question waiting')`);
    await screenshot("angelo-question-hidden");
    await evaluate(`[...${hiddenRow}.querySelectorAll('button')].find((button) => button.textContent === 'Show').click()`);
    await waitFor(`${question} && !${hiddenRow}`);
    await screenshot("angelo-question-shown-again");
    assert.equal(await evaluate("window.notes ?? null"), null, "every open found its Chat in the Project's copy: nothing for daemon.log");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: switching between a Link and another computer's Project lists the remote Chats that came meanwhile, in both sidebars, both show Angelo, its waiting panel stays open through Chat updates, its last message stays above the composer after leaving Chat view and coming back, its pill sits centred with no side panel or header buttons beside it, and its own question is answered in the conversation instead of the composer, and a hidden question comes back with Show",
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors.slice(0, 10));
    await screenshot("failure").catch(() => {});
    console.error(await evaluate(`document.body.innerText.slice(0, 1500)`));
    app.exit(1);
  }
}

async function main() {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
    cacheDir: path.resolve(__dirname, "../node_modules/.vite-repro-link-remote"),
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "sidebar-hidden-workspace-fixture",
        resolveId(id) {
          if (id === "/__sidebar-hidden-workspace.tsx") return id;
        },
        load(id) {
          if (id === "/__sidebar-hidden-workspace.tsx") return fixture;
        },
        configureServer(server) {
          useAsyncMiddleware(server.middlewares, async (request, response, next) => {
            if (request.url.split("?")[0] !== "/__sidebar-hidden-workspace") return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              await server.transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/__sidebar-hidden-workspace.tsx"></script></body></html>',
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
    const unthrottled = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-features=CalculateNativeWinOcclusion"];
    const child = require("node:child_process").spawn(
      require("electron"),
      [path.resolve(__filename), `${server.resolvedUrls.local[0]}__sidebar-hidden-workspace`, ...unthrottled],
      {
        env,
        stdio: "inherit",
      },
    );
    process.exitCode = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await server.close();
  }
}
runCheck(browserChecks, main, { exitApp: true });
