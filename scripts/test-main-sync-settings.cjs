// Main branch sync settings in Electron: the global switch and the Project's choice save, and the status line follows main-sync:status.
const assert = require("node:assert/strict");
const path = require("node:path");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MainSyncDefaultSetting, MainSyncSetting } from '/src/components/settings/MainSyncSettings';
import '/src/styles.css';
const state = { defaultValue: false, override: null, last: { at: Date.now() - 3 * 60000, outcome: 'skipped', branch: 'main', message: 'The main checkout has uncommitted changes' } };
const listeners = [];
const view = () => ({ branch: 'main', override: state.override, defaultValue: state.defaultValue, enabled: state.override ?? state.defaultValue, last: state.last });
window.milagre = {
  readMainSyncDefault: async () => ({ syncMain: state.defaultValue }),
  saveMainSyncDefault: async (value) => { state.defaultValue = value; return { syncMain: value }; },
  readMainSync: async () => view(),
  saveMainSync: async (_path, override) => { state.override = override; return view(); },
  onMainSyncStatus: (callback) => { listeners.push(callback); return () => {}; },
};
window.__mainSync = { state, emit: (last) => listeners.forEach((callback) => callback({ projectPath: '/work/shop', last })) };
createRoot(document.getElementById('root')).render(
  <div style={{ padding: 12, width: 720 }}><MainSyncDefaultSetting /><MainSyncSetting projectPath="/work/shop" /></div>,
);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-main-sync-settings-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1100, height: 700, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { invalidate: true });
  try {
    await window.loadURL(process.argv[2]);
    const toggle = `document.querySelector('[role="checkbox"][aria-label="Sync source branch before new Worktrees"]')`;
    const row = `document.querySelector('[data-main-sync]')`;
    await waitFor(`!!${toggle} && ${row}?.textContent.includes('Skipped 3 min ago: The main checkout has uncommitted changes')`);
    assert.equal(await evaluate(`${toggle}.getAttribute('aria-checked')`), "false", "Off by default");
    await screenshot("default-off");
    await evaluate(`${toggle}.click()`);
    await waitFor(`window.__mainSync.state.defaultValue === true && ${toggle}.getAttribute('aria-checked') === 'true'`);
    await evaluate(`document.querySelector('[data-main-sync] button[aria-label="Sync source branch before new Worktrees"]').click()`);
    await waitFor(`[...document.querySelectorAll('[role="option"]')].some(o => o.textContent.trim() === 'Off')`);
    await evaluate(`[...document.querySelectorAll('[role="option"]')].find(o => o.textContent.trim() === 'Off').click()`);
    await waitFor(`window.__mainSync.state.override === false`);
    await evaluate(`window.__mainSync.emit({ at: Date.now(), outcome: 'updated', branch: 'main', commit: 'a1b2c3d' })`);
    await waitFor(`${row}.textContent.includes('Synced main just now (a1b2c3d)')`);
    await screenshot("project-synced");
    assert.deepEqual(errors, []);
    console.log("PASS: the global main sync switch and the Project's choice save, and the status line follows main-sync:status");
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors);
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "main-sync-settings-fixture",
    module: "/__main-sync-settings.tsx",
    route: "/__main-sync-settings",
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-main-sync-settings"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
