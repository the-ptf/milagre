const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PromptComposer } from '/src/components/PromptComposer';
import { Select } from '/src/components/primitives/Select';
import { MODEL_CATALOG, capabilityFor } from '/src/model';
import '/src/styles.css';
const noop = () => {};
const accounts = { scopeKey: '/fixture', providers: ['codex', 'claude', 'antigravity'].map(provider => ({
  provider, accountId: null, effectiveId: 'personal', defaultId: 'personal', accounts: [
    { id: 'personal', provider, label: 'Personal', email: 'personal@example.test', state: 'ready' },
    { id: 'work', provider, label: 'Work', email: 'work@example.test', state: 'ready' },
    { id: 'out', provider, label: 'Signed out', state: 'signed-out' },
  ],
})) };
window.accountWrites = [];
window.milagre = {
  listSkills: async () => ({ skills: [], warnings: [] }),
  getProjectAccounts: async () => structuredClone(accounts),
  assignProjectAccount: async (scope, provider, id) => {
    if (window.accountFailure) throw Error('Could not save account');
    window.accountWrites.push({ scope, provider, id });
    const group = accounts.providers.find(group => group.provider === provider);
    group.accountId = id;
    group.effectiveId = id ?? group.defaultId;
    return structuredClone(accounts);
  },
};
function Fixture() {
  const [draft, setDraft] = useState('');
  const [theme, setTheme] = useState('light');
  const [cliStatus, setCliStatus] = useState({ codex: { state: 'outdated', message: 'Milagre needs Codex 0.99. Run codex update.' } });
  window.setCliStatus = setCliStatus;
  const model = MODEL_CATALOG[0];
  return <div style={{ width: '100%', maxWidth: 720, margin: '0 auto', paddingTop: 20 }}>
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <div data-testid="stopper" onPointerDown={event => event.stopPropagation()} style={{ width: 160, height: 40, background: '#eee' }}>stops propagation</div>
      <div style={{ marginLeft: 'auto' }}><Select label="Theme" value={theme} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={setTheme} /></div>
    </div>
    <div data-testid="transcript" style={{ height: 380 }} />
    <PromptComposer projectPath="/fixture" draft={draft} onDraftChange={setDraft}
      imageDraft={{ images: [], files: [], loading: false, error: '', onPaste: noop, remove: noop, removeFile: noop }}
      onSend={noop} sendBlocked={false} running
      models={MODEL_CATALOG} cliStatus={cliStatus} onModelPickerOpen={noop} selectedModel={model} onModelChange={noop}
      capability={capabilityFor(model, null)} onEffortChange={noop} ultracode={false} onUltracodeChange={noop}
      fastMode={false} onFastModeChange={noop} permissionMode="auto" onPermissionModeChange={noop} />
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-popover-dismiss-");
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1000,
    height: 640,
    show: false,
    webPreferences: { backgroundThrottling: false },
  });
  const evaluate = evaluateIn(window);
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const waitFor = waitForIn(evaluate);
  const screenshot = screenshotOf(window, { invalidate: true, warm: true });
  const click = async (selector, { inset, fromRight = false } = {}) => {
    const point = await evaluate(
      `(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(${inset === undefined ? "rect.x + rect.width / 2" : fromRight ? `rect.right - ${Number(inset)}` : `rect.x + ${Number(inset)}`}), y: Math.round(rect.y + rect.height / 2) }; })()`,
    );
    if (inset !== undefined)
      assert.equal(
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).contains(document.elementFromPoint(${point.x}, ${point.y}))`),
        true,
        "The click lands on the intended outside surface",
      );
    window.webContents.sendInputEvent({
      type: "mouseDown",
      button: "left",
      clickCount: 1,
      ...point,
    });
    window.webContents.sendInputEvent({
      type: "mouseUp",
      button: "left",
      clickCount: 1,
      ...point,
    });
    await delay(150);
  };
  const panels = () => evaluate(`document.querySelectorAll('[data-picker-panel]').length`);
  const model = "[data-promptbar] button[aria-expanded]:not([aria-label])";
  try {
    await window.loadURL(process.argv[2]);
    await waitFor(`!!document.querySelector('[data-prompt-editor]')`);

    await click(model);
    await waitFor(`!!document.querySelector('[data-picker-panel] input')`);
    const account = '[data-model-account] button[aria-haspopup="listbox"]';
    const menu = '[role="listbox"][aria-label="Codex account"]';
    await waitFor(`document.querySelector('${account}')?.textContent.includes('personal@example.test')`);
    await click(account);
    await waitFor(`!!document.querySelector('${menu}')`);
    assert.equal(
      await evaluate(`(() => {
      const menu = document.querySelector('${menu}').getBoundingClientRect();
      const trigger = document.querySelector('${account}').getBoundingClientRect();
      return Math.min(Math.abs(menu.top - trigger.bottom), Math.abs(menu.bottom - trigger.top)) < 12;
    })()`),
      true,
      "The account menu anchors beside its trigger",
    );
    assert.equal(await evaluate(`[...document.querySelectorAll('${menu} [role="option"]')].at(-1).disabled`), true, "Signed-out accounts cannot be chosen");
    await click(`${menu} [role="option"]:nth-child(3)`);
    await waitFor(`document.querySelector('${account}')?.textContent.includes('work@example.test')`);
    assert.deepEqual(await evaluate("window.accountWrites"), [{ scope: "/fixture", provider: "codex", id: "work" }]);
    assert.equal(await evaluate(`!!document.querySelector('[data-model-picker]')`), true, "Picking an account keeps the model picker open");
    await click(account);
    await evaluate(`document.querySelector('${menu} [role="option"]').click()`);
    await waitFor(`document.querySelector('${account}')?.textContent.includes('personal@example.test')`);
    assert.equal(await evaluate("window.accountWrites.at(-1).id"), null, "Computer-default inheritance can be restored");
    await screenshot("model-account-default");
    await click(account);
    await screenshot("model-account-options");
    await click(account);
    await evaluate("window.accountFailure = true");
    await click(account);
    await evaluate(`document.querySelectorAll('${menu} [role="option"]')[2].click()`);
    await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('Could not save account')`);
    await evaluate("window.accountFailure = false");
    await evaluate(`document.querySelector('[role="alert"] button').click()`);
    await waitFor(`!!document.querySelector('${account}')`);
    await screenshot("model-picker-open");
    assert.equal(
      await evaluate(`[...document.querySelectorAll('[data-picker-panel] [data-provider-tabs] > button')].map((tab) => tab.disabled).join()`),
      "false,false,false,false,false,false",
      "A provider tab stays clickable while its CLI needs an update",
    );
    // Each provider's models, with its logo in color and each model's context window (Kiro: its credit multiplier) beside its name.
    // Antigravity last: its tab stays open for the missing-CLI check below.
    for (const index of [0, 1, 3, 2]) {
      await click(`[data-picker-panel] [data-provider-tabs] > button:nth-child(${index + 1})`);
      assert.match(
        await evaluate(`document.querySelector('[data-picker-panel] [data-picker-row] [data-picker-meta]')?.textContent ?? ""`),
        /^(\d+(k|M)|[\d.]+×)$/,
        "A model row shows its context window or credit multiplier beside the name",
      );
      await screenshot(`model-picker-tab-${index + 1}`);
    }
    const tabs = `[...document.querySelectorAll('[data-picker-panel] [data-provider-tabs] > button:not([data-add-provider])')].map((tab) => tab.getAttribute('aria-label')).join()`;
    await evaluate(`window.setCliStatus((current) => ({ ...current, antigravity: { state: 'missing', message: 'Antigravity is not installed.' } }))`);
    await waitFor(`${tabs} === "Codex,Claude,Antigravity,Kiro,Grok,OpenCode"`);
    await click(model);
    await click(model);
    await waitFor(`${tabs} === "Codex,Claude,Kiro,Grok,OpenCode"`);
    await screenshot("model-picker-missing-hidden");
    await evaluate(`window.setCliStatus((current) => ({ ...current, antigravity: { state: 'ready' } }))`);
    await waitFor(`${tabs} === "Codex,Claude,Antigravity,Kiro,Grok,OpenCode"`);
    // Pi is opt-in: no tab while its status is unknown or missing; a missing Pi is offered behind "+" instead.
    assert.equal(await evaluate(`!!document.querySelector('[data-add-provider]')`), false, "Nothing is offered while Pi's status is unknown");
    await evaluate(`window.setCliStatus((current) => ({ ...current, pi: { state: 'missing', message: 'Pi is not installed.' } }))`);
    await click(model);
    await click(model);
    await click("[data-add-provider]");
    await waitFor(`document.querySelector('[data-install-offer="pi"]')?.textContent.includes("npm install -g @earendil-works/pi-coding-agent")`);
    assert.equal(await evaluate(`${tabs}`), "Codex,Claude,Antigravity,Kiro,Grok,OpenCode", "A missing Pi gets no provider tab");
    await screenshot("model-picker-install-pi");
    await click("[data-picker-panel] [data-provider-tabs] > button:nth-child(1)");
    await evaluate(`window.setCliStatus((current) => ({ ...current, pi: { state: 'ready' } }))`);
    await click(model);
    await click(model);
    await waitFor(`${tabs} === "Codex,Claude,Antigravity,Kiro,Grok,OpenCode,Pi" && !document.querySelector('[data-add-provider]')`);
    await click("[data-picker-panel] input");
    assert.equal(await panels(), 1, "Pressing inside the picker keeps it open");
    await click("[data-prompt-editor]", { inset: 24 });
    assert.equal(await panels(), 0, "Pressing the prompt field closes the model picker");
    assert.equal(await evaluate(`document.activeElement?.hasAttribute("data-prompt-editor")`), true, "The press still lands in the prompt field");
    await screenshot("model-picker-closed");

    await click(model);
    assert.equal(await panels(), 1);
    await click(model);
    assert.equal(await panels(), 0, "The trigger still toggles the picker closed");

    await click(model);
    assert.equal(await panels(), 1);
    await click('[data-testid="stopper"]');
    assert.equal(await panels(), 0, "A surface that stops propagation still closes the picker");

    await click(model);
    await click('[data-testid="transcript"]', { inset: 24, fromRight: true });
    assert.equal(await panels(), 0, "Pressing the transcript closes the picker");

    await click('button[aria-label="Theme"]');
    assert.equal(await panels(), 1);
    await click("[data-prompt-editor]");
    assert.equal(await panels(), 0, "Pressing elsewhere closes Select");
    await click('button[aria-label="Theme"]');
    await click('[data-testid="stopper"]');
    assert.equal(await panels(), 0, "Select closes over a surface that stops propagation");
    await click('button[aria-label="Theme"]');
    await click('[role="option"]:last-child');
    assert.equal(await panels(), 0);
    assert.equal(await evaluate(`document.querySelector('button[aria-label="Theme"]').textContent`), "Dark", "Choosing an option still works");

    await click(model);
    await waitFor(`!!document.querySelector('[data-picker-panel] input')`);
    assert.equal(
      await evaluate(`document.documentElement.hasAttribute('data-popover-open')`),
      true,
      "The title bar releases its drag region while a picker is open",
    );
    await evaluate(`document.querySelector('[data-testid="transcript"]').dispatchEvent(new Event('scroll', { bubbles: false }))`);
    await delay(50);
    assert.equal(await panels(), 1, "Scrolling outside keeps the picker open");
    await window.setSize(980, 640);
    await delay(200);
    assert.equal(await panels(), 1, "Resizing keeps the picker open");
    await click("[data-prompt-editor]", { inset: 24 });
    assert.equal(await panels(), 0);
    assert.equal(await evaluate(`document.documentElement.hasAttribute('data-popover-open')`), false, "The drag region returns when nothing is open");

    await click('button[aria-label="Theme"]');
    const before = await evaluate(`document.querySelector('[role="listbox"]').getBoundingClientRect().left`);
    await window.setSize(900, 640);
    await delay(200);
    assert.equal(await panels(), 1, "Select survives a resize");
    assert.notEqual(
      await evaluate(`document.querySelector('[role="listbox"]').getBoundingClientRect().left`),
      before,
      "Select follows its trigger after a resize",
    );
    await click("[data-prompt-editor]");
    assert.equal(await panels(), 0);

    assert.deepEqual(errors, []);
    console.log(
      "PASS: composer pickers and Select close on any outside press, follow their trigger through scroll and resize, release the title-bar drag region, and still toggle and choose",
    );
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
    name: "popover-dismiss-fixture",
    module: "/__popover-dismiss.tsx",
    route: "/__popover-dismiss",
    fixture,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"), cacheDir: path.resolve(__dirname, "../node_modules/.vite-popover-dismiss") },
  });
}
runCheck(browserChecks, main, { exitApp: true });
