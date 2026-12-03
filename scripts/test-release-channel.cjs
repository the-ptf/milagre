// Browser check: Settings > About lets the user pick the Beta release channel and hands the choice to the main process.
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import { AboutSettings } from "/src/components/settings/AboutSettings";
import "/src/styles.css";
window.__channelCalls = [];
window.milagre = {
  getAppVersion: async () => "1.2.3",
  getReleaseChannel: async () => "stable",
  setReleaseChannel: async (channel) => { window.__channelCalls.push(channel); return channel; },
  getUpdateState: async () => ({ status: "idle", version: null, progress: 0 }),
  checkForUpdates: async () => ({ status: "up-to-date", version: null, progress: 0 }),
  readAutoUpdate: async () => ({ autoUpdate: false }),
  saveAutoUpdate: async (value) => ({ autoUpdate: value }),
  onAutoUpdate: () => () => {},
  installUpdate: async () => {},
  onUpdateState: () => () => {},
};
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")).render(
  <div style={{ maxWidth: 640, margin: "60px auto" }}><AboutSettings update={{ status: "up-to-date", version: null, progress: 0 }} /></div>,
);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const window = new BrowserWindow({
    width: 900,
    height: 520,
    show: false,
    webPreferences: { backgroundThrottling: false, partition: "release-channel-check" },
  });
  const evaluate = evaluateIn(window);
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { delayMs: 200 });
  const trigger = 'document.querySelector("button[aria-label=\\"Release channel\\"]")';
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!${trigger}`);
    await delay(300);
    assert.match(await evaluate(`${trigger}.textContent`), /Stable/);
    assert.match(await evaluate("document.body.innerText"), /Stable gets releases after they have run on Beta/);
    await evaluate(`${trigger}.click()`);
    await waitFor('!!document.querySelector("[role=listbox][aria-label=\\"Release channel\\"]")');
    await delay(300);
    await evaluate('[...document.querySelectorAll("[role=option]")].find(n => n.textContent.includes("Beta")).click()');
    await delay(400);
    assert.deepEqual(await evaluate("window.__channelCalls"), ["beta"]);
    assert.match(await evaluate("document.body.innerText"), /Beta gets a build most days main changes/);
    assert.match(await evaluate(`${trigger}.textContent`), /Beta/);
    await screenshot("settings-release-channel");
    console.log("PASS: Settings picks the Beta release channel and hands it to the main process");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "release-channel-fixture",
    module: "/__release_channel_fixture.tsx",
    route: "/__release_channel__",
    fixture,
  });
}
runCheck(browserChecks, main);
