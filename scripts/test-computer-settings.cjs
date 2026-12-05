// Run with npm test -- --only test-computer-settings. A computer's Settings in Electron against a stand-in for main: the
const assert = require("node:assert/strict");
const path = require("node:path");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");
const { thisComputer } = require("@milagre/shared/host-computer");

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { SettingsNav, SettingsPanel } from "/src/components/Settings";
import { updateSettings } from "/src/lib/settings";
import "/src/styles.css";
const HOUR = 3600000;
let computers = [
  { id: "c-atlas", name: "atlas", hostId: "a".repeat(22), relayHost: "relay.milagre.cloud", state: "online", route: "lan", lastSeen: Date.now(), addedAt: Date.parse("2026-10-08T10:00:00"), message: null, lan: true, lanRoutes: ["ws://192.168.0.24:8798"] },
  { id: "c-studio", name: "studio", hostId: "s".repeat(22), relayHost: "relay.milagre.cloud", state: "offline", route: null, lastSeen: Date.now() - 2 * HOUR, addedAt: Date.parse("2026-10-01T10:00:00"), message: null, lan: false, lanRoutes: [] },
];
let changed = () => {};
const snapshot = () => ({ thisMac: "victor-mbp", computers });
window.renames = [];
window.removed = [];
window.autoSaves = [];
const fallback = { get(target, key) { return target[key] ?? (String(key).startsWith("on") ? () => () => {} : async () => null); } };
// A paired computer's own calls: only Auto update and its memory and disk answer; the rest stay as an older computer that has nothing.
const GB = 1024 ** 3;
const remote = (id) => ({
  readComputerResources: async () => ({
    memory: {
      total: 32 * GB,
      available: 20 * GB,
      milagre: 2 * GB,
      parts: [
        { kind: "claude", bytes: 1.5 * GB, count: 2 },
        { kind: "app", bytes: 0.5 * GB, count: 0 },
      ],
    },
    disk: {
      total: 2e12,
      available: 1.5e12,
      milagre: 80e9,
      parts: [
        { kind: "worktrees", bytes: 75e9, count: 12 },
        { kind: "data", bytes: 5e9, count: 0 },
      ],
      measuredAt: Date.now(),
      measuring: false,
    },
  }),
  connectors: {
    list: async () => [
      { id: "slack", name: "Slack", kind: "url", url: "https://mcp.slack.com/mcp", clientId: "1.2", hasClientSecret: true, headers: [], off: [], state: "connected", tools: 30 },
      { id: "notion", name: "Notion", kind: "url", url: "https://mcp.notion.com/mcp", clientId: null, hasClientSecret: false, headers: [], off: [], state: "needs-sign-in" },
    ],
    movable: async () => [],
    moved: async () => [],
    setAccess: async (...args) => (window.accessChanges.push([id, ...args]), null),
    onChanged: () => () => {},
  },
  mcp: {
    accounts: async () => [{ provider: "claude", accountId: "default", label: "atlas@example.com" }],
    check: async (provider, accountId) => ({ provider, accountId, label: "atlas@example.com", problem: null, servers: [] }),
    onChanged: () => () => {},
  },
  readAutoUpdate: async () => ({ autoUpdate: false }),
  saveAutoUpdate: async (value) => (window.autoSaves.push([id, value]), { autoUpdate: value }),
  onAutoUpdate: () => () => {},
  // Its desktop app has downloaded a newer Milagre; installing restarts it there.
  readHostUpdate: async () => window.hostUpdate,
  checkHostUpdate: async () => window.hostUpdate,
  installHostUpdate: async () => (window.installs.push(id), (window.hostUpdate = { ...window.hostUpdate, status: "installing" })),
});
window.installs = [];
window.accessChanges = [];
window.hostUpdate = { status: "downloaded", version: "0.122.0", progress: 100, current: "0.121.0" };
window.milagre = new Proxy({
  on: remote,
  listRecentProjects: async () => [],
  listEditors: async () => [],
  onComputersChanged: (callback) => ((changed = callback), () => {}),
  computers: {
    list: async () => snapshot(),
    invoke: async (id, method) => (method === "daemon:status" ? { version: "0.121.0" } : method === "project:recent" ? [{ path: "/a/web", name: "atlas-web" }, { path: "/a/infra", name: "infra" }] : null),
    rename: async (id, name) => {
      window.renames.push([id, name]);
      computers = computers.map((item) => (item.id === id ? { ...item, name } : item));
      changed(snapshot());
      return snapshot();
    },
    remove: async (id) => {
      window.removed.push(id);
      computers = computers.filter((item) => item.id !== id);
      changed(snapshot());
      return snapshot();
    },
  },
}, fallback);
updateSettings({ otherComputers: true });
function Fixture() {
  const [section, setSection] = useState("appearance");
  const [computerId, setComputerId] = useState(undefined);
  return (
    <div style={{ display: "flex", gap: 12, height: "100vh", padding: 12 }}>
      <SettingsNav section={section} computerId={computerId} onSelect={setSection} onSelectComputer={(id) => { setComputerId(id); setSection("computer"); }} onSelectProject={() => {}} onBack={() => {}} showProjectSettings={false} />
      <main style={{ flex: 1, minWidth: 0 }}><SettingsPanel section={section} computerId={computerId} models={[]} update={null} onSectionChange={(next) => { window.sectionAfter = next; }} /></main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-computer-settings-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 960, height: 760, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { invalidate: true });
  try {
    await window.loadURL(process.argv[2]);
    const nav = (name) => `[...document.querySelectorAll('[data-settings-computers] button')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
    const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`);
    await waitFor(`!!document.querySelector('[data-settings-computers]')`);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-settings-computers] button')].map((b) => b.textContent.trim())`), [
      "Phone & sharing",
      // The nav names this computer as shortcut-hints' computerNoun does: "Mac" on macOS, "computer" elsewhere.
      `victor-mbp (this ${process.platform === "darwin" ? "Mac" : "computer"})`,
      "atlas",
      "studio",
    ]);
    await evaluate(`${nav("atlas")}.click()`);
    await waitFor(`document.querySelector('h1')?.textContent === 'atlas' && !!document.querySelector('[data-computer-settings]')`);
    await waitFor(`document.querySelector('[data-computer-status]')?.textContent.includes('Milagre 0.121.0')`);
    assert.match(await text("[data-computer-status]"), /^Connected · Milagre 0\.121\.0 · paired Oct 8$/);
    assert.equal(await text('[data-connection="lan"] [data-connection-state]'), "In use");
    assert.match(await text('[data-connection="lan"]'), /ws:\/\/192\.168\.0\.24:8798, end-to-end encrypted/);
    assert.equal(await text('[data-connection="relay"] [data-connection-state]'), "Ready");
    await waitFor(`document.querySelectorAll('[data-remote-connectors] [data-connector-row]').length === 2`);
    assert.match(await text('[data-connector-row="notion"]'), /on atlas/, "signing in to another computer's connector happens there");
    await evaluate(`document.querySelector('[data-connector-row="slack"] button[aria-expanded]').click()`);
    await waitFor(`!!document.querySelector('[data-connector-access="slack:claude:default"]')`);
    assert.equal(await evaluate(`!!document.querySelector('[data-connector-edit], [data-connector-sign-in-again], [data-connector-add]')`), false);
    await evaluate(`document.querySelector('[data-connector-access="slack:claude:default"] [role="checkbox"]').click()`);
    await waitFor(`window.accessChanges.length === 1`);
    assert.deepEqual(await evaluate(`window.accessChanges[0]`), ["c-atlas", "slack", "claude", "default", false]);
    await evaluate(`document.querySelector('[data-connector-drawer="slack"] button[aria-label="Close"]').click()`);
    await waitFor(`!document.querySelector('[data-connector-drawer]')`);
    await waitFor(`document.querySelector('[data-computer-projects]')?.textContent.includes('2 Projects')`);
    assert.match(await text("[data-computer-projects]"), /atlas-web, infra\. Accounts and simulators stay on atlas\./);
    await waitFor(`!!document.querySelector('[data-computer-settings] [data-resource-meter=disk]')`);
    assert.equal(await text("[data-computer-settings] [data-resource-meter=memory]"), "20 GBfree of 32 GB");
    assert.equal(await text("[data-computer-settings] [data-resource-meter=disk]"), "1.5 TBfree of 2 TB");
    assert.match(
      await evaluate(`document.querySelector('[data-computer-settings] [data-resource-bar=memory]').getAttribute('aria-label')`),
      /Milagre 2 GB · Other apps 10 GB/,
    );
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-computer-settings] [data-resource-parts] li')].map((item) => item.textContent)`), [
      "Claude · 2 agents1.5 GB",
      "Milagre app512 MB",
      "Worktrees · 1275 GB",
      "Other app data5 GB",
    ]);
    assert.equal(await text("[data-computer-settings] [data-resource-cleanup]"), "Clean up worktrees…");
    await waitFor(`document.querySelector('[data-computer-auto-update] [role=checkbox]')?.getAttribute('aria-checked') === 'false'`);
    await evaluate(`document.querySelector('[data-computer-auto-update] [role=checkbox]').click()`);
    await waitFor(
      `window.autoSaves.length === 1 && document.querySelector('[data-computer-auto-update] [role=checkbox]').getAttribute('aria-checked') === 'true'`,
    );
    assert.deepEqual(await evaluate("window.autoSaves"), [["c-atlas", true]]);
    await waitFor(`document.querySelector('[data-computer-update]')?.dataset.computerUpdate === 'downloaded'`);
    assert.match(
      await text("[data-computer-update]"),
      /^Update available: v0\.122\.0atlas runs Milagre 0\.121\.0\. Milagre 0\.122\.0 is ready to install\. Running Chats are saved and resume after the restart\./,
    );
    await evaluate(`document.querySelector('[data-computer-update-install]').click()`);
    await waitFor(`window.installs.length === 1 && document.querySelector('[data-computer-update]')?.dataset.computerUpdate === 'installing'`);
    assert.match(await text("[data-computer-update]"), /Restarting…$/);
    await screenshot("computer-settings");
    console.log("PASS: a computer's settings show its connection routes, which is in use, what lives there, its memory and disk and its app update");

    window.webContents.focus();
    await evaluate(`(() => {
      const input = document.querySelector('[data-computer-settings] input[aria-label="Name"]');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "lab");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.blur();
    })()`);
    await waitFor(`window.renames.length === 1 && document.querySelector('h1')?.textContent === 'lab'`);
    assert.deepEqual(await evaluate(`window.renames`), [["c-atlas", "lab"]]);
    console.log("PASS: the name is a label on this Mac, saved when the field is left");

    await evaluate(`${nav("studio")}.click()`);
    await waitFor(`document.querySelector('h1')?.textContent === 'studio'`);
    assert.match(await text("[data-computer-projects]"), /^studio is offline/);
    assert.match(await text("[data-computer-status]"), /^Offline, seen 2h ago/);
    assert.equal(await text('[data-connection="lan"] [data-connection-state]'), "Not available");
    await evaluate(`document.querySelector('[data-computer-remove]').click()`);
    await waitFor(`!!document.querySelector('[data-computer-remove-confirm]')`);
    assert.match(
      await text("[data-computer-settings]"),
      new RegExp(`Its Chats leave this sidebar and ${thisComputer} forgets its keys\\. Nothing changes on studio; pair again with a new link\\.`),
    );
    await screenshot("computer-settings-remove");
    await evaluate(`document.querySelector('[data-computer-remove-confirm]').click()`);
    await waitFor(`window.removed.length === 1 && window.sectionAfter === 'devices'`);
    assert.deepEqual(await evaluate(`window.removed`), ["c-studio"]);
    assert.deepEqual(errors, []);
    console.log("PASS: Remove asks once more, removes the computer and goes to Settings › Devices");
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
    name: "computer-settings-fixture",
    module: "/__computer-settings.tsx",
    route: "/__computer-settings",
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-computer-settings"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
