const assert = require("node:assert/strict");
const path = require("node:path");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import SidebarNav from "/src/components/SidebarNav";
import { updateSettings } from "/src/lib/settings";
import "/src/styles.css";
window.milagre = {
  listRecentProjects: async () => [{ path: "/work/atlas", name: "atlas" }, { path: "/work/milagre-ade", name: "milagre-ade" }],
  readProject: async (path) => ({ path, name: path, state: { sessions: {}, worktrees: {}, messages: [] } }),
  listProjects: async () => [], listNamedLinks: async () => [], getProjectImage: async () => null,
};
updateSettings({ chatList: "grouped" });
function Fixture() {
  const [waiting, setWaiting] = useState(["/work/milagre-ade", "/work/shop"]);
  window.clearWaiting = () => setWaiting([]);
  return <div style={{ display: "flex", height: "100vh", padding: "60px 12px 12px" }}>
    <SidebarNav fill workspaceName="atlas" projectPath="/work/atlas" recents={[{ id: "1", label: "Fix the login flow" }]} activeId="1" attentionPaths={waiting} />
  </div>;
}
createRoot(document.getElementById("root")).render(<Fixture />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const window = new BrowserWindow({ width: 1280, height: 560, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { delayMs: 300 });

  const dots = (scope) => evaluate(`document.querySelectorAll(${JSON.stringify(scope + ' [aria-label="Needs attention"]')}).length`);
  try {
    await window.loadURL(process.argv[2]);
    const group = '[data-sidebar-scope="/work/milagre-ade"]';
    await waitFor(`!!document.querySelector('${group}')`);
    assert.equal(await dots(group), 1, "The waiting project's group shows a dot");
    assert.equal(await dots('[data-sidebar-scope="/work/atlas"]'), 0, "The open project's group does not");
    await screenshot("button");
    await evaluate("window.clearWaiting()");
    await waitFor(`document.querySelectorAll('${group} [aria-label="Needs attention"]').length === 0`);
    assert.equal(await dots(group), 0, "The dot goes once nothing waits");
    assert.deepEqual(errors, []);
    console.log("PASS: other projects' waiting chats dot their sidebar group, and the dot goes once nothing waits");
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
    name: "project-attention-fixture",
    module: "/__project-attention.tsx",
    route: "/__project-attention",
    fixture,
    vite: {
      configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
      cacheDir: path.resolve(__dirname, "../node_modules/.vite-project-attention"),
    },
  });
}
runCheck(browserChecks, main, { exitApp: true });
