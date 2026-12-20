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
const scopes=[{key:'/alpha',name:'Alpha',kind:'project',projects:[{id:'a',path:'/alpha',name:'Alpha'}]},{key:'milagre-link:ab',name:'Alpha + Beta',kind:'link',projects:[{id:'a',path:'/alpha',name:'Alpha'},{id:'b',path:'/beta',name:'Beta'}]}];
const assigned={};
const snapshot=scopeKey=>({scopeKey,providers:['claude','codex'].map(provider=>({provider,accountId:assigned[scopeKey+provider]??null,effectiveId:assigned[scopeKey+provider]??'default',defaultId:'default',accounts:[{id:'default',provider,label:'Personal',email:'personal@example.test',plan:'pro',state:'ready'},{id:'work',provider,label:'Work',email:'work@example.test',plan:'team',state:'ready'},{id:'out',provider,label:'Signed out',email:'out@example.test',state:'signed-out'},...(assigned[scopeKey+provider]==='removed'?[{id:'removed',provider,label:'Removed account',state:'error',missing:true,message:'This assigned account was removed. Choose another account or use the computer default.'}]:[])]}))});
window.calls=[]; window.assigned=assigned; let changed=()=>{}; window.accountsChanged=()=>changed();
window.milagre={fleetSetting:async()=>false,onFleetSetting:()=>()=>{},validation:{read:async()=>({commands:[],afterTask:true})},listAccounts:async()=>({providers:[]}),listRecentProjects:async()=>[],listAccountScopes:async()=>scopes,getProjectAccounts:async key=>snapshot(key),assignProjectAccount:async(key,provider,id)=>{window.calls.push({key,provider,id});assigned[key+provider]=id;changed();return {...snapshot(key),cleanupWarning:id?'Check the affected Chats.':undefined}},accountAction:async(action,provider,id)=>{window.calls.push({action,provider,id});},onAccountsChanged:fn=>{changed=fn;return()=>{}},getProjectImage:async()=>'/logo-milagre-image.png',setProjectIcon:async()=>null,setProjectHidden:async()=>{},readFilesToCopy:()=>new Promise(()=>{}),previewFilesToCopy:()=>new Promise(()=>{}),readWorktreeSetup:()=>new Promise(()=>{})};
const section=new URLSearchParams(location.search).get('section')||'project';
document.documentElement.classList.add('dark');
createRoot(document.getElementById('root')).render(<div style={{display:'flex',height:'100vh',padding:16,gap:16}}><SettingsNav section={section} onSelect={()=>{}} onBack={()=>{}}/><main style={{flex:1}}><SettingsPanel section={section} project={{path:"/alpha",name:"Alpha"}} models={[]} /></main></div>);
`;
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
    const trigger = (provider) => `document.querySelector('[aria-label="${provider} account"]')?.textContent`;
    await waitFor(
      `document.querySelector('[data-project-accounts-group]') && ${trigger("Claude")}?.includes('personal@example.test') && ${trigger("Claude")}.includes('Default')`,
    );
    assert.equal(await evaluate(`!!document.querySelector('[aria-label="Project or Link"]')`), false);
    await shot("project-settings");
    await evaluate(`document.querySelector('[aria-label="Claude account"]').click()`);
    assert.equal(await evaluate(`document.querySelector('[role="option"][disabled]').textContent.includes('out@example.test')`), true);
    await evaluate(`([...document.querySelectorAll('[role=option]')].find(b=>b.textContent.includes('work@example.test'))).click()`);
    await waitFor(`window.calls.length===1`);
    assert.deepEqual(await evaluate("window.calls[0]"), { key: "/alpha", provider: "claude", id: "work" });
    await waitFor(`${trigger("Claude")}.includes('work@example.test')`);
    const warned = "document.querySelector('[data-project-accounts-group]').textContent.includes('Check the affected Chats.')";
    await waitFor(warned);
    await shot("project-override");
    await evaluate(`window.assigned['/alphaclaude']='out';window.accountsChanged()`);
    await waitFor(`${trigger("Claude")}.includes('out@example.test')`);
    assert.equal(await evaluate(warned), true, "A refresh preserves the cleanup warning");
    await shot("signed-out-assignment");
    await click("Re-authenticate");
    await waitFor(`window.calls.some(c=>c.action==='login' && c.id==='out')`);
    await evaluate(`window.assigned['/alphaclaude']='removed';window.accountsChanged()`);
    await waitFor(`document.body.textContent.includes('The assigned account is unavailable')`);
    assert.equal(await evaluate(`${trigger("Claude")}.includes('Default')`), false);
    assert.equal(await evaluate(`([...document.querySelectorAll('button')].some(b=>b.textContent==='Re-authenticate'))`), false);
    await shot("unavailable-assignment");
    await evaluate(`document.querySelector('[aria-label="Claude account"]').click()`);
    await evaluate(`([...document.querySelectorAll('[role=option]')].find(b=>b.textContent.includes('Use computer default'))).click()`);
    await waitFor(`window.calls.some(c=>c.key==='/alpha' && c.provider==='claude' && c.id===null)`);
    await waitFor(`${trigger("Claude")}.includes('Default') && !${warned}`);
    await evaluate(`document.querySelector('[aria-label="Codex account"]').click()`);
    await evaluate(`([...document.querySelectorAll('[role=option]')].find(b=>b.textContent.includes('work@example.test'))).click()`);
    await waitFor(`window.calls.some(c=>c.key==='/alpha' && c.provider==='codex' && c.id==='work')`);
    await waitFor(`${trigger("Codex")}.includes('work@example.test')`);
    await shot("project-settings-override");
    console.log("PASS: Project settings Accounts: overrides, disabled sign-ins, re-authentication, unavailable assignments and back to the computer default.");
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
    matchQuery: true,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts") },
    args: ["-ApplePersistenceIgnoreState", "YES"],
  });
}
runCheck(browserChecks, main);
