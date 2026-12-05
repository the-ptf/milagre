// Project Git settings in real Electron. Screenshots are test evidence only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles.css';
import { ProjectGitSettings } from '/src/components/ProjectGitSettings';
import { BRANCH_POLICY_DEFAULTS } from '@milagre/shared/branch-policy';
window.saved = { local: {}, repository: {}, effective: { ...BRANCH_POLICY_DEFAULTS } };
window.milagre = {
  readProjectGit: async () => window.saved,
  saveProjectGit: async (_path, local) => {
    window.saved = { local, repository: {}, effective: { ...BRANCH_POLICY_DEFAULTS, ...local } };
    return window.saved;
  }
};
createRoot(document.getElementById('root')).render(<div className="h-screen bg-page p-4"><ProjectGitSettings projectPath="/fixture" /></div>);
`;

async function checks() {
  const { app, BrowserWindow } = require("electron");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-project-git-"));
  app.setPath("userData", profile);
  await app.whenReady();
  const window = new BrowserWindow({ width: 900, height: 1050, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(window);
  const waitFor = waitForIn(evaluate);
  const fill = (selector, value) =>
    evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  async function screenshot(name) {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    await delay(250);
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, name + ".png"), (await window.webContents.capturePage()).toPNG());
  }
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector('#branch-template')`);
    await evaluate(`document.querySelector('[data-branch-token="username"]').click()`);
    await evaluate(`document.querySelector('[data-branch-token="slug"]').click()`);
    await waitFor(`document.querySelector('#branch-template').value === '{username}-{slug}'`);
    await fill("#branch-template", "{username}-{ticket?}-{slug}");
    await fill('input[aria-label="Username"]', "developer");
    await fill('input[aria-label="Base branch"]', "release/example-app/v2");
    await evaluate(`document.querySelector('[aria-label="Dashes only"]').click()`);
    await waitFor(`document.querySelector('[data-branch-preview]').textContent === 'developer-eng-123-fix-login'`);
    await waitFor(`window.saved.local.baseBranch === 'release/example-app/v2' && window.saved.local.username === 'developer'`);
    assert.equal(await evaluate(`window.saved.local.dashesOnly`), true);
    assert.equal(await evaluate(`window.saved.local.trackBase ?? false`), false);
    await screenshot("project-git-desktop");
    await fill("#branch-template", "milagre/{slug}");
    await waitFor(`!!document.querySelector('[role="alert"]')`);
    await delay(800);
    assert.equal(await evaluate(`window.saved.local.template`), "{username}-{ticket?}-{slug}", "an invalid template is never saved");
    await screenshot("project-git-invalid");
    await evaluate(`document.querySelector('[data-branch-reset]').click()`);
    await waitFor(`Object.keys(window.saved.local).length === 0`);
    await waitFor(`document.querySelector('[data-branch-preview]')?.textContent === 'milagre/fix-login-ab12'`);
    assert.equal(await evaluate(`!!document.querySelector('[data-branch-reset]')`), false);
    console.log("PASS Project Git settings: tokens, preview, autosave, validation and reset");
  } finally {
    window.destroy();
    app.quit();
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "project-git-fixture",
    module: "/__project_git_fixture.tsx",
    route: "/__project_git__",
    fixture,
    env: { MILAGRE_BACKGROUND: "1" },
  });
}
(process.versions.electron ? checks() : main()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
