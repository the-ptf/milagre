// Run with npm test -- --only test-allow-computer. The Allow prompt in the real App against a real daemon (its own
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateWithSource, fixtureCheck, runCheck, tempProfile, waitForIn } = require("./electron-check.cjs");
const { thisComputer } = require("@milagre/shared/host-computer");
const { openRenderer } = require("./renderer-ready.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import "/src/styles.css";
// The window talks to the host through the main process, as the real preload does (see electron/preload.cjs).
const { ipcRenderer } = window.require("electron");
const fleet = { enabled: false, listeners: new Set(), commands: [], devices: [], unpaired: [], state: { fleet: null, snapshot: null, checked: 0, excluded: [], migrated: [] } };
fleet.set = (next) => { fleet.state = next; };
fleet.enable = (next) => { fleet.state = next; fleet.enabled = true; for (const listener of fleet.listeners) listener(true); };
window.__fleet = fleet;
const state = { next_id: 3, projects: { 1: { id: 1, name: "shop" } }, worktrees: { 1: { id: 1, name: "main", path: "/fixture", project_id: 1 } }, sessions: { 2: { id: 2, worktree_id: 1, agent_name: "Claude", provider: "claude", status: "Idle" } }, connections: {}, events: [], messages: [], approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] };
window.milagre = new Proxy({
  // Fleet's Devices page lists Baguette and Simlock only for a bridge that has them; this one has only Computer use.
  simlock: undefined,
  baguette: undefined,
  computerUse: {
    status: async () => ({ enabled: false, supported: false, cursor: false, blockedApps: [], version: "0" }),
    onSettings: () => () => {},
    save: async () => null,
    guide: async () => null,
  },
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getCurrentProject: async () => ({ path: "/fixture", name: "shop", state }),
  listBranches: async () => ["main"],
  listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }),
  readUsage: async () => ({ providers: [] }),
  getUpdateState: async () => ({ status: "idle" }),
  getAppVersion: async () => "0.0.0",
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  fleetSetting: async () => fleet.enabled,
  onFleetSetting: (callback) => {
    fleet.listeners.add(callback);
    return () => fleet.listeners.delete(callback);
  },
  fleetCommand: async (command) => {
    fleet.commands.push(command);
    const snapshot = fleet.state.snapshot;
    const request = snapshot?.requests?.find((item) => item.member.id === command.id);
    if ((command.op === "allow" || command.op === "deny") && request) {
      snapshot.requests = snapshot.requests.filter((item) => item !== request);
      if (command.op === "allow") snapshot.members = [...snapshot.members, { ...request.member, role: command.role, access: command.access, scope: command.scope }];
      snapshot.revision++;
    }
    return structuredClone(fleet.state);
  },
  listDevices: async () => structuredClone(fleet.devices),
  removeDevice: async (key) => {
    fleet.unpaired.push(key);
    fleet.devices = fleet.devices.filter((device) => device.key !== key);
    return structuredClone(fleet.devices);
  },
  listProjects: async () => [],
  listPendingDevices: () => ipcRenderer.invoke("devices:pending"),
  allowDevice: (key) => ipcRenderer.invoke("devices:allow", key),
  denyDevice: (key) => ipcRenderer.invoke("devices:deny", key),
  onDevicesPending: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("devices:pending", listener);
    return () => ipcRenderer.removeListener("devices:pending", listener);
  },
}, { get(target, key) { return key in target ? target[key] : String(key).startsWith("on") ? () => () => {} : async () => null; } });
localStorage.setItem("milagre-settings", JSON.stringify({ defaultModelId: "claude-opus-5-5", defaultPermissionMode: "ask" }));
const { default: App } = await import("/src/App");
createRoot(document.getElementById("root")).render(<App />);
`;

async function browserChecks() {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const { startDaemon } = require("../apps/daemon/src/server.cjs");
  const { connect } = require("../apps/daemon/src/client.cjs");
  tempProfile(app, "milagre-allow-ui-");
  const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-allow-host-")));
  await app.whenReady();
  const relays = [];
  const startRelay = (options) => {
    relays.push(options);
    setTimeout(() => options.onStatus?.("online"), 20);
    return { close: async () => {}, status: () => "online" };
  };
  const daemon = await startDaemon({
    dataDir,
    version: "test",
    phoneOptions: { localPort: 0, lanPort: null, startRelay },
    runtimeOptions: {
      cwd: dataDir,
      environmentReady: Promise.resolve(),
      titleModels: {},
      agentCli: Object.assign(async () => ({ command: null }), { invalidate() {} }),
    },
  });
  const host = await connect({ dataDir });
  const window = new BrowserWindow({
    width: 1100,
    height: 760,
    useContentSize: true,
    show: false,
    webPreferences: { partition: "allow-test", backgroundThrottling: false, nodeIntegration: true, contextIsolation: false },
  });
  for (const method of ["devices:pending", "devices:allow", "devices:deny"]) ipcMain.handle(method, (_event, ...args) => host.call(method, args));
  host.on("event", ({ channel, payload }) => {
    if (channel === "devices:pending" && !window.isDestroyed()) window.webContents.send(channel, payload);
  });
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") console.error(event.message);
  });
  const evaluate = evaluateWithSource(window);
  const waitFor = waitForIn(evaluate);
  const prompt = `document.querySelector('dialog[data-computer-allow]')`;
  const asking = (name) => `!!${prompt}?.open && ${prompt}.textContent.includes(${JSON.stringify(`${name} wants to drive ${thisComputer}'s chats`)})`;
  async function press(text) {
    const button = `[...${prompt}.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`;
    await waitFor(`!!(${button}) && !(${button}).disabled`);
    await evaluate(`(${button}).click()`);
  }
  const clickNow = (text) =>
    evaluate(
      `(() => { const button = [...${prompt}.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)}); button?.click(); return !!button && !button.disabled; })()`,
    );
  const screenshotDir = process.env.MILAGRE_SCREENSHOT_DIR;
  async function screenshot(name) {
    if (!screenshotDir) return;
    await delay(400);
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.writeFileSync(path.join(screenshotDir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  function ask(key, name) {
    const abort = new AbortController();
    const verdict = relays.at(-1).awaitAllow({ key, name, signal: abort.signal, waiting() {} });
    return { verdict, abort };
  }

  try {
    await openRenderer(window, process.argv[2], `!!document.querySelector('[aria-label="Settings"]')`);
    await host.call("phone:set-enabled", [true]);
    for (let n = 0; n < 200 && !relays.length; n++) await delay(25);
    assert.equal(relays.length, 1, "phone access started its relay host");
    assert.equal(await evaluate(`!!${prompt}?.open`), false, "nothing asks before a computer does");

    const studio = ask("s".repeat(43), "studio");
    await waitFor(asking("studio"));
    assert.match(await evaluate(`${prompt}.textContent`), /except pair and remove devices/);
    await screenshot("allow-prompt");
    await press("Allow");
    assert.equal(await studio.verdict, "allowed");
    await waitFor(`!${prompt}?.open`);
    console.log("PASS: with Fleet off, a computer pairing for the first time asks in the old prompt, and Allow lets it in");

    const nameless = ask("n".repeat(43), null);
    await waitFor(asking("A computer"));
    await press("Deny");
    assert.equal(await nameless.verdict, "denied");
    const escaped = ask("e".repeat(43), "lab");
    await waitFor(asking("lab"));
    await evaluate(`${prompt}.dispatchEvent(new Event('cancel', { cancelable: true }))`);
    assert.equal(await escaped.verdict, "denied");
    await waitFor(`!${prompt}?.open`);
    console.log("PASS: Deny and Escape turn a computer away; one without a name is called a computer");

    const gone = ask("g".repeat(43), "gone");
    await waitFor(asking("gone"));
    gone.abort.abort();
    assert.equal(await gone.verdict, "dropped");
    await waitFor(`!${prompt}?.open`);
    console.log("PASS: a computer that gives up takes its prompt with it");

    const alpha = ask("a".repeat(43), "alpha");
    const beta = ask("b".repeat(43), "beta");
    await waitFor(asking("alpha"));
    await screenshot("allow-two-waiting");
    await press("Deny");
    await waitFor(asking("beta"));
    await press("Allow");
    assert.deepEqual(await Promise.all([alpha.verdict, beta.verdict]), ["denied", "allowed"]);
    await waitFor(`!${prompt}?.open`);
    assert.deepEqual(await host.call("devices:pending"), []);
    console.log("PASS: two computers at once are asked one after the other, oldest first");

    const gamma = ask("c".repeat(43), "gamma");
    const delta = ask("d".repeat(43), "delta");
    await waitFor(asking("gamma"));
    await press("Allow");
    assert.equal(await gamma.verdict, "allowed");
    await waitFor(asking("delta"));
    const landed = await clickNow("Allow");
    assert.equal(landed, false, "the next request's Allow is not armed the moment it appears");
    await clickNow("Deny");
    const early = await Promise.race([delta.verdict, delay(300).then(() => "waiting")]);
    assert.equal(early, "waiting", "a click right after the request changed answers nothing");
    assert.equal((await host.call("devices:pending")).length, 1);
    await press("Allow");
    assert.equal(await delta.verdict, "allowed");
    await waitFor(`!${prompt}?.open`);
    console.log("PASS: the click that follows a request change is ignored, and Allow works once it is armed");

    await fleetChecks({ evaluate, waitFor, prompt, screenshot });

    host.close();
    await daemon.close();
    app.exit(0);
  } catch (error) {
    console.error(error);
    if (error.code !== "ERR_RENDERER_READINESS") await screenshot("failure").catch(() => {});
    host.close();
    // The daemon is in this Electron process; exit also bounds cleanup if its close stalls after a renderer failure.
    const exitTimer = error.code === "ERR_RENDERER_READINESS" ? setTimeout(() => app.exit(1), Math.max(0, error.failureDeadline - performance.now())) : null;
    await daemon.close().catch(() => {});
    clearTimeout(exitTimer);
    app.exit(1);
  }
}

const computer = (id, name, extra = {}) => ({
  id,
  name,
  key: `key-${id}`,
  kind: "computer",
  host: { url: "https://relay.example", hostId: `host-${id}`, key: `relay-${id}` },
  role: "member",
  access: "full",
  scope: "all",
  ...extra,
});
const joining = (id, name, kind, until) => ({ member: { id, name, key: `key-${id}`, kind, host: null }, code: "482913", until });

async function fleetChecks({ evaluate, waitFor, prompt, screenshot }) {
  const slowWait = waitForIn(evaluate, { attempts: 400 });
  const now = Date.now();
  const members = [computer("me", "Studio", { role: "admin" }), computer("mbp", "MacBook Pro"), computer("mini", "Mac mini")];
  const fleetState = (requests, extra = []) => ({
    fleet: "fleet-1",
    checked: now,
    excluded: [],
    migrated: [],
    snapshot: { me: "me", revision: 1, members: [...members, ...extra], requests },
  });
  const card = `document.querySelector('[data-fleet-requests] [data-fleet-request]')`;
  const inCard = (selector) => `${card}?.querySelector(${JSON.stringify(selector)})`;
  const computersPicked = `${inCard("[data-fleet-computers]")}?.dataset.fleetComputers`;
  const pick = async (id) => {
    await evaluate(`document.querySelector('[data-fleet-computer="${id}"]').click()`);
  };

  await evaluate(`window.__fleet.enable(${JSON.stringify(fleetState([joining("pixel", "Ana's Pixel", "phone", now + 5 * 60_000)]))})`);
  await waitFor(`!!${card} && ${card}.textContent.includes("Ana's Pixel wants to join your fleet")`);
  assert.equal(await evaluate(`!!${prompt}?.open`), false, "the old prompt is not used under Fleet");
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), false, "the request shows over the Chat, Settings closed");
  const place = await evaluate(
    `(() => { const r = document.querySelector("[data-fleet-requests]").getBoundingClientRect(); return { top: r.top, right: innerWidth - r.right, width: Math.round(r.width) }; })()`,
  );
  assert.ok(place.top >= 44 && place.top <= 72, `below the top bar: ${place.top}`);
  assert.ok(place.right >= 12 && place.right <= 20, `16 px from the right edge: ${place.right}`);
  assert.equal(place.width, 340);
  assert.match(await evaluate(`${inCard("[data-fleet-countdown]")}.textContent`), /^[45]:\d\d left$/);
  assert.equal(await evaluate(`${inCard("[data-fleet-code]")}.dataset.fleetCode`), "482913");
  assert.equal(await evaluate(`${card}.textContent.includes("Allow only if the device shows this code.")`), true);
  assert.equal(await evaluate(`${card}.textContent.includes("can answer")`), false, "no line about other admins");
  assert.equal(await evaluate(`${inCard("[data-fleet-allow]")}.disabled`), true, "Allow waits before it arms");
  await waitFor(`!${inCard("[data-fleet-allow]")}.disabled`);
  await screenshot("fleet-request");
  console.log("PASS: with Fleet on, a join request floats over the Chat, top right, with its code and a countdown");

  await evaluate(`${inCard('button[aria-label="Access"]')}.click()`);
  await waitFor(`!!document.querySelector('[role="listbox"][aria-label="Access"]')`);
  await evaluate(
    `[...document.querySelectorAll('[role="listbox"][aria-label="Access"] [role="option"]')].find((el) => el.textContent.includes("Full control")).click()`,
  );
  await waitFor(`${inCard('button[aria-label="Access"]')}.textContent.includes("Full control")`);
  assert.equal(await evaluate(computersPicked), "all", "a request reaches every computer by default");
  await evaluate(`${inCard("[data-fleet-computers]")}.click()`);
  await waitFor(`!!document.querySelector('[data-fleet-computer="all"]')`);
  await pick("mbp");
  await waitFor(`${computersPicked} === "me,mini"`);
  assert.equal(await evaluate(`${inCard("[data-fleet-computers]")}.textContent.trim()`), "2 computers");
  await pick("all");
  await waitFor(`${computersPicked} === "all"`);
  await pick("all");
  await waitFor(`${computersPicked} === ""`);
  assert.equal(await evaluate(`${inCard("[data-fleet-allow]")}.disabled`), true, "Allow is off with no computer");
  await pick("mini");
  await waitFor(`${computersPicked} === "mini"`);
  assert.equal(await evaluate(`${inCard("[data-fleet-computers]")}.textContent.trim()`), "Mac mini");
  await evaluate(`document.querySelector('[data-fleet-computer="mini"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await waitFor(`!document.querySelector('[data-fleet-computer="all"]')`);
  await evaluate(`${inCard("[data-fleet-allow]")}.click()`);
  await waitFor(`window.__fleet.commands.some((command) => command.op === "allow")`);
  assert.deepEqual(await evaluate(`window.__fleet.commands.find((command) => command.op === "allow")`), {
    op: "allow",
    id: "pixel",
    code: "482913",
    access: "full",
    scope: ["mini"],
    role: "member",
  });
  await waitFor(`!${card}`);
  console.log("PASS: Access and Computers become the allow payload; All computers unticks to none and Allow waits for one");

  await evaluate(`window.__fleet.set(${JSON.stringify(fleetState([joining("ipad", "Studio iPad", "phone", now + 40_000)]))})`);
  await slowWait(`!!${card} && ${card}.textContent.includes("Studio iPad wants to join your fleet")`);
  assert.equal(await evaluate(`${inCard("[data-fleet-countdown]")}.className.includes("text-orange-ink")`), true, "under a minute the countdown turns orange");
  await evaluate(`document.querySelector('[aria-label="Settings"]').click()`);
  await slowWait(`document.querySelector('[data-settings-nav-count]')?.textContent === "1"`);
  await evaluate(`[...document.querySelectorAll('[data-settings-nav-label]')].find((el) => el.textContent === "Devices").closest("button").click()`);
  await slowWait(`!!document.querySelector('[data-computer-map="fleet"] [data-map-state="waiting"][data-map-machine="request:ipad"]')`);
  assert.equal(
    await evaluate(`[...document.querySelectorAll('[data-settings-nav-label]')].some((el) => el.textContent === "Phone & sharing")`),
    false,
    "Fleet's Devices page replaces Phone & sharing",
  );
  await screenshot("fleet-devices-page");
  console.log("PASS: Settings shows a count on Devices, and the map holds the request as a Waiting node");

  const two = [joining("ipad", "Studio iPad", "phone", now + 40_000), joining("watch", "Ana's Watch", "phone", now + 40_000)];
  await evaluate(`window.__fleet.set(${JSON.stringify(fleetState(two))})`);
  await slowWait(`!!document.querySelector('[data-map-machine="request:watch"]') && !!${inCard("[data-fleet-request-position]")}`);
  assert.equal(await evaluate(`${card}.textContent.includes("Studio iPad")`), true, "the oldest request is on top");
  await evaluate(`document.querySelector('[data-map-machine="request:watch"]').click()`);
  await slowWait(`!!document.querySelector('[data-device-popover="request:watch"] [data-device-show-request]')`);
  await evaluate(`document.querySelector('[data-device-popover="request:watch"] [data-device-show-request]').click()`);
  await slowWait(`${card}?.textContent.includes("Ana's Watch wants to join your fleet")`);
  console.log("PASS: Show request on the map brings that request to the top card");

  const popover = `document.querySelector('[data-device-popover="member:mbp"]')`;
  await evaluate(`document.querySelector('[data-map-machine="member:mbp"]').click()`);
  await slowWait(`!!${popover}`);
  assert.equal(await evaluate(`!!${popover}.querySelector("[data-device-connect]")`), true, "a fleet computer not driven yet offers Connect");
  assert.equal(await evaluate(`!!${popover}.querySelector("[data-device-change-access]")`), true, "Change access stays next to Connect");
  await evaluate(`${popover}.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await slowWait(`!${popover}`);
  console.log("PASS: with Drive other computers off, an admin can still change a fleet computer's access");

  await evaluate(`document.querySelector("[data-computer-use-row]").click()`);
  await slowWait(`!!document.querySelector('[data-slot="computer-use-setting"]')`);
  const searchField = `document.querySelector('[data-settings-search]')`;
  await evaluate(`${searchField}.focus()`);
  await evaluate(
    `(() => { const input = ${searchField}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, "Published pages"); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await slowWait(`document.querySelector('[data-settings-result]')?.textContent.includes("Published pages")`);
  await evaluate(`${searchField}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  await slowWait(`document.querySelector('main [data-settings-found]')?.textContent.includes("Published pages")`);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="computer-use-setting"]')`), false, "the search left Computer use for the Devices page");
  console.log("PASS: a search result opened from Computer use goes back to the Devices page and lights the row");

  const ipad = { ...joining("ipad", "Studio iPad", "phone", now + 40_000).member, role: "member", access: "chats", scope: "all" };
  await evaluate(`window.__fleet.set(${JSON.stringify(fleetState([], [ipad]))})`);
  await slowWait(`document.querySelector('[data-fleet-answered]')?.textContent.includes("Allowed on another computer")`);
  assert.equal(await evaluate(`document.querySelector('[data-fleet-answered]').textContent.includes("Studio iPad · Chats only")`), true);
  await slowWait(`!document.querySelector('[data-fleet-answered]')`);
  console.log("PASS: a request another admin answered says so, then slides away");

  const paired = (key, name, kind) => ({ key, kind, name, pairedAt: now, lastSeen: now, route: "lan" });
  await evaluate(`window.__fleet.devices = ${JSON.stringify([paired("key-mbp", "MacBook Pro", "computer"), paired("key-old", "Old Phone", "phone")])}`);
  const asMember = fleetState([]);
  asMember.snapshot.members = asMember.snapshot.members.map((member) => (member.id === "me" ? { ...member, role: "member" } : member));
  await evaluate(`window.__fleet.set(${JSON.stringify(asMember)})`);
  const nav = (label) =>
    `[...document.querySelectorAll('[data-settings-nav-label]')].find((el) => el.textContent === ${JSON.stringify(label)}).closest("button").click()`;
  await evaluate(
    `(() => { const input = document.querySelector('[data-settings-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ""); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await slowWait(`[...document.querySelectorAll('[data-settings-nav-label]')].some((el) => el.textContent === "Appearance")`);
  await evaluate(nav("Appearance"));
  await evaluate(nav("Devices"));
  const removeFrom = async (id) => {
    const open = `document.querySelector('[data-device-popover="${id}"]')`;
    await slowWait(`!!document.querySelector('[data-map-machine="${id}"]')`);
    await evaluate(`document.querySelector('[data-map-machine="${id}"]').click()`);
    await slowWait(`!!${open}?.querySelector("[data-device-remove]")`);
    await evaluate(`${open}.querySelector("[data-device-remove]").click()`);
    await slowWait(`!document.querySelector('[data-map-machine="${id}"]')`);
  };
  await removeFrom("member:mbp");
  await removeFrom("device:key-old");
  await slowWait(`window.__fleet.unpaired.length === 2`);
  assert.deepEqual(await evaluate(`window.__fleet.unpaired`), ["key-mbp", "key-old"]);
  await slowWait(`!!document.querySelector('[data-map-machine="member:mbp"]')`);
  assert.equal(await evaluate(`!!document.querySelector('[data-map-machine="device:key-old"]')`), false, "a device paired only directly stays gone");
  console.log("PASS: unpairing a fleet member keeps it on the map, and a device paired only directly goes");
}

async function main() {
  await fixtureCheck({ entry: __filename, name: "allow-fixture", module: "/__allow_fixture.tsx", route: "/__allow__", fixture });
}

runCheck(browserChecks, main);
