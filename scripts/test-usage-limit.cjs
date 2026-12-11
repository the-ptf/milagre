// Run with node scripts/test-usage-limit.cjs. Checks the usage-limit card under a reply the plan's limit stopped, which replaces the provider's own limit message (a failure that isn't a limit keeps its message):
// its headline shows on its own while a turn runs or the reply isn't the Chat's last message; with the Chat idle it
// lists the Project's other accounts (signed-out ones greyed), a failed switch says why and re-enables, a good one calls
// the bridge and replaces the buttons with the result; no other account offers Add account, and only limited ones also
// offer Manage accounts. The message that continued the Chat on the new account shows as a line, not a bubble. Also checks the Experimental switch reads and saves through the bridge.
// Set MILAGRE_SCREENSHOT_DIR to keep screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
// A switch continues the Chat.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatComposer } from "/src/components/ChatComposer";
import { SettingsPanel } from "/src/components/Settings";
import { BridgeContext, ScopeContext } from "/src/lib/computer-bridge";
import { MODEL_CATALOG, capabilityFor } from "/src/model";
import "/src/styles.css";
import { createDraftStore } from "/src/lib/draft-store";
const draftStore = createDraftStore();
const noop = () => {};
const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") || "running";
const future = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
const account = (id, extra = {}) => ({ id, provider: "claude", label: id, state: "ready", ...extra });
const accountSets = {
  running: [account("default"), account("work", { email: "work@example.com", plan: "team" })],
  choices: [
    account("default"),
    account("work", { email: "work@example.com", plan: "team" }),
    account("flaky", { email: "flaky@example.com", plan: "max" }),
    account("old", { email: "old@example.com", state: "signed-out" }),
  ],
  none: [account("default")],
  limited: [account("default"), account("work", { email: "work@example.com", limitedUntil: future })],
};
window.switchCalls = [];
window.accountsOpened = 0;
window.autoSaves = [];
window.resumeSaves = [];
window.resumeCalls = [];
window.failResume = false;
window.milagre = Object.freeze({
  listEditors: async () => [],
  listAccounts: async () => ({ providers: [{ provider: "claude", selectedId: "default", accounts: [account("default")] }] }),
  accountAction: async () => ({ providers: [] }),
  readLimitResumeAtReset: async () => {
    if (!["settings", "resume", "reset", "queued", "unknown-reset", "remote-resume"].includes(scenario)) throw new Error("Older host");
    return { resumeAtReset: true };
  },
  saveLimitResumeAtReset: async (value) => (window.resumeSaves.push(value), { resumeAtReset: value }),
  readLimitAutoSwitch: async () => ({ autoSwitch: false }),
  saveLimitAutoSwitch: async (value) => (window.autoSaves.push(value), { autoSwitch: value }),
  listRecentProjects: async () => [],
  listProjects: async () => [],
  listAccountScopes: async () => [],
  readAccountUsage: async () => ({ providers: [] }),
  getCachedAccountUsage: async () => ({ providers: [] }),
});
const bridge = {
  ...window.milagre,
  scheduleLimitResume: async (...args) => {
    window.resumeCalls.push(["schedule", ...args]);
    if (window.failResume) throw new Error("Could not schedule this continuation");
    window.setPending({ at: future, sourceMessageId: 2, sendId: "schedule-2" });
    return true;
  },
  cancelLimitResume: async (...args) => { window.resumeCalls.push(["cancel", ...args]); window.setPending(undefined); return true; },
  getProjectAccounts: async (scopeKey) => ({
    scopeKey,
    providers: [{ provider: "claude", accountId: null, effectiveId: "default", defaultId: "default", accounts: accountSets[scenario] ?? accountSets.running }],
  }),
  switchAccountAfterLimit: async (projectPath, sessionId, provider, accountId) => {
    window.switchCalls.push([projectPath, sessionId, provider, accountId]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (accountId === "flaky") throw new Error("Could not reach flaky@example.com");
    return { continued: true, label: "work@example.com" };
  },
};
const notice = "You've hit your session limit · resets 12:10pm";
const limited = {
  id: 2,
  session_id: 7,
  role: "assistant",
  body: scenario === "partial" ? "Half the export is wired.\\n\\n" + notice : notice,
  outcome: "failed",
  context: { kind: "limit", provider: "claude", accountId: "default", resetsAt: scenario === "unknown-reset" ? undefined : future, ...(scenario === "partial" ? { notice } : {}) },
};
function Fixture() {
  const [pending, setPending] = useState(undefined);
  window.setPending = setPending;
  const messages = [
    { id: 1, session_id: 7, context: null, role: "user", body: "Wire up the invoices export" },
    limited,
    ...(scenario === "older" ? [{ id: 3, session_id: 7, context: null, role: "user", body: "Try again" }] : []),
    ...(scenario === "other-failure" ? [
      { id: 3, session_id: 7, context: null, role: "user", body: "Try another model" },
      { id: 4, session_id: 7, role: "assistant", body: "Agent error: The model gpt-x is not supported.", outcome: "failed", context: null },
    ] : []),
    ...(scenario === "reset" ? [
      { id: 3, session_id: 7, role: "user", body: "Continued after the usage limit reset", context: { kind: "limit-reset" } },
      { id: 4, session_id: 7, role: "assistant", body: "The export is finished", outcome: "completed", context: null },
    ] : []),
    ...(scenario === "continued"
      ? [
          { id: 3, session_id: 7, role: "user", body: "Switched to work@example.com after the usage limit", context: { kind: "account-switch", provider: "claude", label: "work@example.com" } },
          { id: 4, session_id: 7, role: "assistant", body: "Picking up the invoices export where it stopped.", outcome: "completed", context: null },
        ]
      : []),
  ];
  return <div style={{ height: "100%", padding: 12 }}>
    <BridgeContext.Provider value={bridge}><ScopeContext.Provider value={scenario === "remote-resume" ? "peer|/fixture" : "/fixture"}>
      <ChatComposer messages={messages}
        session={{
          id: 7,
          limitTurn: ["resume", "queued", "unknown-reset", "remote-resume"].includes(scenario) ? { sourceMessageId: 2 } : undefined,
          limitResume: pending,
          queued: scenario === "queued" ? [{}] : undefined,
        }}
        imageDraft={{ images: [], files: [], attachFiles: noop, attachPath: noop, removeFile: noop, loading: false, error: "", onPaste: noop, clear: noop, remove: noop }}
        projectPath="/fixture" store={draftStore} onSend={noop} isSending={scenario === "running"} sendBlocked={false}
        onOpenAccounts={() => { window.accountsOpened++; }}
        onSettle={noop}
        models={MODEL_CATALOG} cliStatus={null} onModelPickerOpen={noop} selectedModel={MODEL_CATALOG[0]} onModelChange={noop}
        capability={capabilityFor(MODEL_CATALOG[0], null)} onEffortChange={noop} ultracode={false} onUltracodeChange={noop}
        fastMode={false} onFastModeChange={noop} permissionMode="auto" onPermissionModeChange={noop}
        onRecommendationSelect={noop} worktrees={[]} onWorktreeChange={noop}
        isolation="local" onIsolationChange={noop} branches={[]} baseBranch="main" onBaseBranchChange={noop} newChatError={null} />
    </ScopeContext.Provider></BridgeContext.Provider>
  </div>;
}
function Settings() {
  return <div style={{ padding: 12, height: "100%" }}><SettingsPanel section="accounts" models={[]} update={null} /></div>;
}
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")).render(scenario === "settings" ? <Settings /> : <Fixture />);
`;

async function browserChecks(base) {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-usage-limit-");
  await app.whenReady();
  const window = new BrowserWindow({ width: 800, height: 600, useContentSize: true, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const evaluate = evaluateIn(window);
  const waitFor = waitForIn(evaluate);
  async function screenshot(name) {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    await delay(500);
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  const card = 'document.querySelector("[data-slot=usage-limit]")';
  const open = async (scenario) => {
    await window.loadURL(`${base}?scenario=${scenario}`);
    await waitFor(`!!${card}`);
  };
  const buttons = `[...${card}.querySelectorAll("button")]`;
  try {
    // A running turn, or a reply that isn't the last message: the headline only.
    await open("running");
    const text = await evaluate(`${card}.textContent`);
    assert.match(text, /Claude hit its usage limit/, "the headline names the provider");
    assert.match(text, /It resets at/, "and says when it resets");
    await delay(200);
    assert.equal(await evaluate(`${buttons}.length`), 0, "no buttons while a turn runs");
    const transcript = 'document.querySelector("[data-slot=message][data-from=assistant]").textContent';
    assert.doesNotMatch(await evaluate(transcript), /You've hit your session limit/, "the card replaces the provider's limit message");
    const limitedReply = 'document.querySelector("[data-slot=message][data-from=assistant]")';
    assert.equal(
      await evaluate(`!!${limitedReply}.querySelector("[data-fork-message], [aria-label='Copy message']")`),
      false,
      "nothing but the card: no Copy or Fork",
    );
    await screenshot("static");
    await open("partial");
    assert.match(await evaluate(transcript), /Half the export is wired\./, "what the agent wrote before the limit stays");
    assert.doesNotMatch(await evaluate(transcript), /You've hit your session limit/, "but not the provider's limit message");
    await screenshot("partial");
    await open("older");
    await delay(200);
    assert.equal(await evaluate(`${buttons}.length`), 0, "no buttons once the Chat moved on");
    await open("other-failure");
    const replies = '[...document.querySelectorAll("[data-slot=message][data-from=assistant]")].map((reply) => reply.textContent)';
    assert.match((await evaluate(replies))[1], /Agent error: The model gpt-x is not supported\./, "a failure that isn't a limit keeps its message");
    await screenshot("other-failure");

    // Idle: the other accounts, the signed-out one greyed.
    await open("choices");
    await waitFor(`${buttons}.length === 3`);
    assert.equal(await evaluate(`!!${limitedReply}.querySelector("[data-message-done]")`), true, "an idle Chat's limit-only reply keeps Mark Done");
    assert.equal(await evaluate(`!!${limitedReply}.querySelector("[data-fork-message]")`), false, "but no Fork");
    assert.deepEqual(await evaluate(`${buttons}.map((button) => button.dataset.account)`), ["work", "flaky", "old"]);
    assert.deepEqual(await evaluate(`${buttons}.map((button) => button.disabled)`), [false, false, true], "a signed-out account can't be picked");
    assert.match(await evaluate(`${buttons}[0].textContent`), /Switch to work@example\.com/);
    assert.match(await evaluate(`${buttons}[0].textContent`), /Team/);
    assert.match(await evaluate(`${buttons}[2].textContent`), /Not signed in/);
    assert.equal(await evaluate(`!!${card}.querySelector("[data-usage-limit-add], [data-usage-limit-manage]")`), false, "no way out while some account works");
    await screenshot("choices");

    // A failed switch says why and leaves every account pickable.
    await evaluate(`${buttons}[1].click()`);
    await waitFor(`!!${card}.querySelector("[data-usage-limit-error]")`);
    assert.match(await evaluate(`${card}.querySelector("[data-usage-limit-error]").textContent`), /Could not reach flaky@example\.com/);
    assert.deepEqual(await evaluate(`${buttons}.map((button) => button.disabled)`), [false, false, true]);
    await screenshot("error");

    // A good one calls the bridge for this Chat and shows the result instead of the buttons.
    await evaluate(`${buttons}[0].click()`);
    await waitFor(`!!${card}.querySelector("[data-usage-limit-result]")`);
    assert.equal(await evaluate(`${card}.querySelector("[data-usage-limit-result]").textContent`), "Switched to work@example.com. Continuing…");
    assert.equal(await evaluate(`${buttons}.length`), 0, "the buttons are gone");
    assert.equal(await evaluate(`!!${card}.querySelector("[data-usage-limit-error]")`), false, "and the earlier error with them");
    assert.deepEqual(await evaluate("window.switchCalls"), [
      ["/fixture", 7, "claude", "flaky"],
      ["/fixture", 7, "claude", "work"],
    ]);
    await screenshot("switched");

    // The message that continued the Chat is a line between the card and the reply, not a bubble the user typed.
    await open("continued");
    const divider = 'document.querySelector("[data-account-switch-divider]")';
    await waitFor(`!!${divider}`);
    assert.equal(await evaluate(`${divider}.textContent`), "Switched towork@example.com");
    assert.equal(await evaluate(`${divider}.getAttribute("aria-label")`), "Switched to work@example.com after the usage limit");
    assert.equal(
      await evaluate('[...document.querySelectorAll("[data-slot=message]")].some((item) => item.textContent.includes("after the usage limit"))'),
      false,
    );
    await screenshot("continued");

    // No other account: Add account opens Settings > Accounts.
    await open("none");
    await waitFor(`!!${card}.querySelector("[data-usage-limit-add]")`);
    assert.equal(await evaluate(`${buttons}.length`), 1);
    await evaluate(`${card}.querySelector("[data-usage-limit-add]").click()`);
    assert.equal(await evaluate("window.accountsOpened"), 1);
    await screenshot("add-account");

    // Every other account limited too: greyed with when they're back, and Manage accounts.
    await open("limited");
    await waitFor(`!!${card}.querySelector("[data-usage-limit-manage]")`);
    assert.equal(await evaluate(`${buttons}[0].disabled`), true);
    assert.match(await evaluate(`${buttons}[0].textContent`), /Limited until/);
    await evaluate(`${card}.querySelector("[data-usage-limit-manage]").click()`);
    assert.equal(await evaluate("window.accountsOpened"), 1, "a new page, a new count");
    await screenshot("all-limited");

    // Schedule and cancel use the exact source and schedule identity; a failed action stays retryable.
    await open("resume");
    const resume = `${card}.querySelector("[data-limit-resume-action]")`;
    await waitFor(`!!${resume}`);
    assert.match(await evaluate(`${resume}.textContent`), /Continue at/);
    await evaluate("window.failResume = true");
    await evaluate(`${resume}.click()`);
    await waitFor(`${card}.textContent.includes("Could not schedule this continuation")`);
    await evaluate("window.failResume = false");
    await evaluate(`${resume}.click()`);
    await waitFor(`${resume}.textContent === "Cancel"`);
    assert.match(await evaluate(`${card}.textContent`), /Continues at/);
    await screenshot("reset-scheduled");
    await evaluate(`${resume}.click()`);
    await waitFor(`${resume}.textContent.startsWith("Continue at")`);
    assert.deepEqual(await evaluate("window.resumeCalls"), [
      ["schedule", "/fixture", 7, 2],
      ["schedule", "/fixture", 7, 2],
      ["cancel", "/fixture", 7, "schedule-2"],
    ]);
    await open("remote-resume");
    await waitFor(`!!${resume}`);
    await evaluate(`${resume}.click()`);
    await waitFor(`${resume}.textContent === "Cancel"`);
    assert.deepEqual(await evaluate("window.resumeCalls[0]"), ["schedule", "peer|/fixture", 7, 2]);
    for (const scenario of ["queued", "unknown-reset"]) {
      await open(scenario);
      assert.equal(await evaluate(`!!${resume}`), false);
    }
    assert.match(await evaluate(`${card}.textContent`), /resets 12:10pm/, "without a known reset, the card shows the provider's own reset time");
    await open("reset");
    assert.equal(await evaluate('document.querySelector("[data-limit-reset-divider]").textContent'), "Continued after the usage limit reset");

    // Accounts > Usage limits: the Mac-owned checkbox reads off and turns on only after the ban risk is accepted.
    await window.loadURL(`${base}?scenario=settings`);
    await waitFor("!!document.querySelector('[data-limits-row]')");
    await evaluate("document.querySelector('[data-limits-row]').click()");
    const toggle =
      'document.querySelector(\'[role="checkbox"][aria-label="Switch accounts at usage limits"], button[aria-label="Switch accounts at usage limits"]\')';
    await waitFor(`!!${toggle}`);
    assert.match(await evaluate("document.body.textContent"), /Providers may suspend accounts that do this/);
    await evaluate(`${toggle}.click()`);
    await waitFor("!!document.querySelector('[data-ban-risk]')");
    const turnOn = "[...document.querySelectorAll('[data-ban-risk] button')].find((b) => b.textContent === 'Turn on anyway')";
    assert.equal(await evaluate(`${turnOn}.disabled`), true, "Turn on anyway waits for the risk to be accepted");
    assert.deepEqual(await evaluate("window.autoSaves"), []);
    await evaluate("document.querySelector('[data-ban-risk] input[type=checkbox]').click()");
    await waitFor(`!${turnOn}.disabled`);
    await evaluate(`${turnOn}.click()`);
    await waitFor("JSON.stringify(window.autoSaves) === '[true]'");
    await waitFor(`${toggle}.getAttribute("aria-checked") === "true"`);
    await screenshot("setting-on");
    const resumeToggle = 'document.querySelector(\'[role="checkbox"][aria-label="Continue when the limit resets"]\')';
    await waitFor(`!!${resumeToggle}`);
    assert.equal(await evaluate(`${resumeToggle}.getAttribute("aria-checked")`), "true");
    await evaluate(`${resumeToggle}.click()`);
    await waitFor("JSON.stringify(window.resumeSaves) === '[false]'");
    await waitFor(`${resumeToggle}.getAttribute("aria-checked") === "false"`);
    await evaluate(`${resumeToggle}.click()`);
    await waitFor("JSON.stringify(window.resumeSaves) === '[false,true]'");
    await waitFor(`${resumeToggle}.getAttribute("aria-checked") === "true"`);

    assert.deepEqual(errors, []);
    console.log(
      "PASS: the limit card shows its headline alone while a turn runs or after the Chat moved on; idle, it lists the other accounts with signed-out ones greyed, reports a failed switch and re-enables, and shows the result of a good one; the continue message is a line; Add account and Manage accounts open Settings; the Accounts switch saves through the bridge",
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
    name: "usage-limit-fixture",
    module: "/__usage_limit_fixture.tsx",
    route: "/__usage_limit__",
    fixture,
    matchQuery: true,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"), cacheDir: path.resolve(__dirname, "../node_modules/.vite-usage-limit") },
  });
}
(process.versions.electron ? browserChecks(process.argv[2]) : main()).catch((error) => {
  console.error(error);
  if (process.versions.electron) require("electron").app.exit(1);
  else process.exitCode = 1;
});
