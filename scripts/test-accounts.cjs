const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, tempProfile, waitForIn } = require("./electron-check.cjs");
const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { SettingsPanel, SettingsNav } from '/src/components/Settings';
import '/src/styles.css';
let snapshot = { providers: ['claude', 'codex', 'antigravity'].map(provider => ({ provider, selectedId: 'default', accounts: [
  { id: 'default', provider, label: 'Connected CLI account', email: 'personal@example.test', plan: provider === 'claude' ? 'team' : 'pro', state: 'ready' },
  { id: 'work', provider, label: 'Work', email: 'work@example.test', plan: 'team', state: 'ready' },
  { id: 'business', provider, label: 'Business', email: 'business@example.test', plan: provider === 'claude' ? 'self_serve_business_polite' : 'business', state: 'ready' },
] })) };
window.calls = [];
window.reads = [];
window.setClaudeDefault = (id) => {
  snapshot.providers[0].selectedId = id;
  window.dispatchEvent(new Event('focus'));
};
window.terminalPlan = 'pro';
window.scopes = [
  { key: '/alpha', name: 'alpha', cleanupWarnings: {}, kind: 'project', projects: [{ id: 'a', path: '/alpha', name: 'alpha' }], accounts: { claude: 'default', codex: 'default', antigravity: 'default' } },
  { key: 'milagre-link:1', name: 'Phone relay', kind: 'link', projects: [], accounts: { claude: 'business', codex: 'default', antigravity: 'default' } },
];
window.cli = { state: 'missing' };
window.progressListener = null;
window.milagre = {
  fleetSetting: async () => false,
  onFleetSetting: () => () => {},
 getCliStatus: async () => ({ antigravity: window.cli }),
 onCliProgress: (callback) => { window.progressListener = callback; return () => {}; },
 updateCli: async (provider) => {
   window.calls.push({action:'install', provider});
   await new Promise(resolve => { window.finishInstall = resolve; });
   window.cli = { state: 'ready' };
   return { ok: true, version: '1.3.0' };
 },
 listAccounts: async (refresh) => {
   window.reads.push(refresh);
   if (refresh === false && window.holdSaved) await new Promise((_resolve, reject) => { window.failSaved = reject; });
   if (refresh === 'terminal') snapshot.providers[0].accounts[0].plan = window.terminalPlan;
   const read = { providers: snapshot.providers.map(group => ({ ...structuredClone(group), installed: group.provider !== 'antigravity' || window.cli.state !== 'missing' })) };
   if (refresh === 'terminal' && window.holdTerminal) await new Promise(resolve => { window.releaseTerminal = resolve; });
   return read;
 },
 listRecentProjects: async () => [],
 onAccountsChanged: () => () => {},
 listAccountScopes: async () => {
   if (window.disconnected) throw new Error('Computer offline');
   return structuredClone(window.scopes);
 },
 assignProjectAccount: async (scope, provider, id) => {
   window.calls.push({action:'assign', provider, value: scope + '=' + id});
   const entry = window.scopes.find(s => s.key === scope);
   entry.accounts[provider] = id ?? snapshot.providers.find(p => p.provider === provider).selectedId;
   window.disconnected = scope === '/alpha';
   const cleanupWarning = scope === '/alpha' && id ? 'Check the affected Chats.' : undefined;
   entry.cleanupWarnings = cleanupWarning ? { [provider]: cleanupWarning } : {};
   return { scopeKey: scope, providers: [{ provider, effectiveId: entry.accounts[provider] }], cleanupWarning, cleanupWarnings: entry.cleanupWarnings };
 },
 readAccountUsage: async () => ({ providers: [] }),
 getCachedAccountUsage: async () => ({ providers: [] }),
 readLimitAutoSwitch: async () => ({ autoSwitch: false }),
 readLimitResumeAtReset: async () => ({ resumeAtReset: true }),
 accountAction: async (action, provider, value) => {
   window.calls.push({action, provider, value});
   const group = snapshot.providers.find(p => p.provider === provider);
   if (action === 'select') group.selectedId = value;
   if (action === 'add') group.accounts.push({id:'new', provider, label:value, state:'signing-in', message:'Finish signing in in the browser on your computer.'});
   if (action === 'cancel') group.accounts.find(a => a.id === value).state = 'signed-out';
   if (action === 'login') group.accounts.find(a => a.id === value).state = 'signing-in';
   if (action === 'remove') { group.accounts = group.accounts.filter(a => a.id !== value); if(group.selectedId === value) group.selectedId = 'default'; }
   return structuredClone(snapshot);
 }
};
document.documentElement.classList.add('dark');
createRoot(document.getElementById('root')).render(<div style={{display:'flex',height:'100vh',padding:16,gap:16}}><SettingsNav section="accounts" onSelect={()=>{}} onBack={()=>{}} /><main style={{flex:1}}><SettingsPanel section="accounts" models={[]} /></main></div>);
`;
async function checkRename(evaluate, waitFor) {
  const name = "document.querySelector('[data-account-name]')";
  const field = "document.querySelector('input[aria-label=\"Account name\"]')";
  await evaluate(`${name}.click()`);
  await waitFor(`!!${field}`);
  await evaluate(`${field}.value = 'Draft'; window.terminalPlan = 'pro'; window.dispatchEvent(new Event('focus'))`);
  await waitFor(`document.querySelector('[data-account-detail]').textContent.includes('CLI login · Pro')`);
  assert.equal(await evaluate(`${field}?.value`), "Draft", "an account refresh preserves a draft");
  await evaluate(`${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))`);
  assert.equal(await evaluate(`${field}?.value`), "Draft", "confirming a composition keeps the name open");
  await evaluate("window.setClaudeDefault('work')");
  await waitFor(`!!document.querySelector('[data-account-detail="claude:work"]')`);
  assert.equal(await evaluate(`${name}?.textContent`), "Work", "another account never inherits the draft");
  await evaluate(`${name}.click()`);
  await waitFor(`!!${field}`);
  await evaluate(`${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await waitFor(`!!${name} && document.activeElement === ${name}`);
  await evaluate("window.setClaudeDefault('default')");
  await waitFor(`!!document.querySelector('[data-account-detail="claude:default"]')`);
}
async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-accounts-ui-");
  await app.whenReady();
  const win = new BrowserWindow({ width: 1120, height: 850, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(win);
  const waitFor = waitForIn(evaluate, { attempts: 160, delayMs: 50 });
  const click = (label) => evaluate(`([...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)})).click()`);
  const shot = async (name) => {
    const dir = process.env.MILAGRE_SCREENSHOT_DIR;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      await delay(250);
      fs.writeFileSync(path.join(dir, name + ".png"), (await win.webContents.capturePage()).toPNG());
    }
  };
  try {
    await win.loadURL(process.argv[2]);
    const row = (key) => `document.querySelector('[data-account-row="${key}"]')`;
    await waitFor(`!!${row("claude:default")}`);
    // Claude signed in to another plan in a terminal: opening Accounts rechecks it on the computer after the saved list.
    await waitFor(`${row("claude:default")}.textContent === "Claude · Terminal, DefaultCLI login · Pro"`);
    assert.ok(await evaluate(`!!${row("claude:default")}.querySelector("[data-default-badge]")`), "the default account wears the badge on its logo");
    await shot("accounts");
    assert.deepEqual(await evaluate("window.reads"), [false, "terminal"]);
    await evaluate("window.terminalPlan = 'max'; window.dispatchEvent(new Event('focus'))");
    await waitFor(`${row("claude:default")}.textContent === "Claude · Terminal, DefaultCLI login · Max"`);
    assert.deepEqual(await evaluate("window.reads"), [false, "terminal", false, "terminal"]);
    // An earlier opening that answers last can't replace what a later one showed.
    await evaluate("window.holdTerminal = true; window.dispatchEvent(new Event('focus'))");
    await waitFor("!!window.releaseTerminal");
    await evaluate(
      "window.releaseEarlier = window.releaseTerminal; window.holdTerminal = false; window.terminalPlan = 'ultra'; window.dispatchEvent(new Event('focus'))",
    );
    await waitFor(`${row("claude:default")}.textContent === "Claude · Terminal, DefaultCLI login · Ultra"`);
    await evaluate("window.releaseEarlier(); window.releaseTerminal = null; new Promise(resolve => setTimeout(resolve))");
    assert.equal(await evaluate(`${row("claude:default")}.textContent`), "Claude · Terminal, DefaultCLI login · Ultra", "an earlier opening put Max back");
    // Nor can an earlier opening that fails last show an error over a later one's list.
    await evaluate("window.holdSaved = true; window.dispatchEvent(new Event('focus'))");
    await waitFor("!!window.failSaved");
    const before = await evaluate("window.reads.length");
    await evaluate("window.holdSaved = false; window.dispatchEvent(new Event('focus'))");
    await waitFor(`window.reads.length === ${before + 2}`);
    await evaluate("window.failSaved(new Error('offline')); new Promise(resolve => setTimeout(resolve))");
    assert.ok(!(await evaluate("document.body.textContent.includes('Could not load accounts')")), "an earlier opening's failure showed an error");
    assert.equal(await evaluate(`${row("claude:work")}.textContent`), "Claude · WorkSigned in · Team");
    assert.match(await evaluate("document.querySelector('[data-account-detail]').textContent"), /claude auth login/, "the CLI login says how to switch it");
    assert.doesNotMatch(await evaluate("document.querySelector('[data-account-detail]').textContent"), /Remove/, "the CLI login can't be removed");
    await checkRename(evaluate, waitFor);
    // Antigravity is not installed, so it stays out of the list; Add account installs it, with the download's progress.
    assert.equal(await evaluate(`!!${row("antigravity:default")}`), false, "a provider that is not installed is listed");
    await click("Add account");
    await waitFor("!!document.querySelector('[data-add-account]')");
    await evaluate("document.querySelector('[data-add-provider=antigravity]').click()");
    await waitFor(
      `!!document.querySelector('[data-antigravity-row]') && document.querySelector('[data-antigravity-row]').textContent.includes('Not installed')`,
    );
    await click("Install");
    await waitFor("window.calls.some(c=>c.action==='install')");
    await evaluate(`window.progressListener({provider:'antigravity',phase:'download',received:46137344,total:111456962})`);
    await waitFor(`document.querySelector('[data-antigravity-row]').textContent.includes('Downloading 44 of 106 MB')`);
    assert.equal(await evaluate(`document.querySelector('[data-antigravity-row] [role=progressbar]').getAttribute('aria-valuenow')`), "41");
    await evaluate(`window.finishInstall()`);
    await waitFor(`!document.querySelector('[data-antigravity-row]') && !!${row("antigravity:default")}`);
    await click("Cancel");
    await waitFor("!document.querySelector('[data-add-account]')");
    // A second account: make it the default, re-authenticate, cancel, then tick a Project onto it.
    await evaluate(`${row("codex:work")}.click()`);
    await waitFor(`!!document.querySelector('[data-account-detail="codex:work"]')`);
    // A recheck still running when Make default lands can't put the old default back.
    await evaluate("window.holdTerminal = true; window.dispatchEvent(new Event('focus'))");
    await waitFor("!!window.releaseTerminal");
    await click("Make default");
    await waitFor(`${row("codex:work")}.textContent.includes('Default')`);
    await evaluate("window.holdTerminal = false; window.releaseTerminal(); new Promise(resolve => setTimeout(resolve))");
    assert.ok(await evaluate(`${row("codex:work")}.textContent.includes('Default')`), "a stale recheck put the old default back");
    await click("Re-authenticate");
    await waitFor(`${row("codex:work")}.textContent.includes('Signing in')`);
    await click("Cancel");
    await waitFor(`${row("codex:work")}.textContent.includes('Not signed in')`);
    await evaluate(`${row("claude:work")}.click()`);
    await waitFor(`!!document.querySelector('[data-account-project="/alpha"]')`);
    assert.match(await evaluate("document.querySelector('[data-account-detail]').textContent"), /0 of 2 run Claude on this account/);
    assert.equal(await evaluate(`document.querySelector('[data-account-project="milagre-link:1"] [data-picker-meta]').textContent`), "Claude · Business");
    assert.equal(await evaluate(`document.querySelector('[data-account-project="/alpha"] [data-picker-meta]').textContent`), "CLI login");
    await evaluate(`document.querySelector('[data-account-project="/alpha"]').click()`);
    await waitFor(`document.querySelector('[data-account-detail]').textContent.includes('1 of 2 run Claude')`);
    assert.equal(
      await evaluate("document.querySelector('[data-account-project]').getAttribute('data-account-project')"),
      "/alpha",
      "ticked Projects come first",
    );
    const warning = `document.querySelector('[data-account-detail]').textContent.includes('alpha · Check the affected Chats.')`;
    await waitFor(warning);
    await evaluate(`document.querySelector('[data-account-project="milagre-link:1"]').click()`);
    await waitFor(`document.querySelector('[data-account-detail]').textContent.includes('2 of 2 run Claude')`);
    assert.equal(await evaluate(warning), true);
    await evaluate(`document.querySelector('[data-account-project="/alpha"]').click()`);
    await waitFor(`!${warning}`);
    await click("Remove");
    await waitFor(`!${row("claude:work")}`);
    // Add: name first, then a provider; a terminal-only provider shows its command instead.
    await click("Add account");
    await waitFor("!!document.querySelector('[data-add-account]')");
    await evaluate(
      `(()=>{const input=document.querySelector('[data-add-account] input[required]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Second account');input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    await evaluate("document.querySelector('[data-add-provider=claude]').click()");
    await click("Continue to sign in");
    await waitFor(`!document.querySelector('[data-add-account]') && !!document.querySelector('[data-account-detail="claude:new"]')`);
    await click("Cancel");
    assert.deepEqual(await evaluate("window.calls.map(c=>c.action)"), [
      "install",
      "select",
      "login",
      "cancel",
      "assign",
      "assign",
      "assign",
      "remove",
      "add",
      "cancel",
    ]);
    console.log("PASS: the list shows the CLI login and accounts; details install, set the default, re-authenticate, assign Projects, remove and add.");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}
async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "accounts-fixture",
    module: "/__accounts.tsx",
    route: "/__accounts__",
    fixture,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts") },
    args: ["-ApplePersistenceIgnoreState", "YES"],
  });
}
runCheck(browserChecks, main);
