const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, waitForIn } = require("./electron-check.cjs");
const capture = Boolean(process.env.MILAGRE_SCREENSHOT_DIR);
const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import { HandoffDivider } from "/src/components/Handover";
import "/src/styles.css";
const models = [
  { id: "opus-5.5", name: "Opus 5.5", provider: "claude" },
  { id: "gpt-6", name: "GPT-6", provider: "codex" },
];
const from = { provider: "claude", model: "opus-5.5" };
const to = { provider: "codex", model: "gpt-6" };
const brief = "# Goal\\n\\nFix the **login redirect**.";
const dividers = {
  preparing: { kind: "handoff", status: "preparing", from, to },
  done: { kind: "handoff", status: "done", from, to, brief },
  failed: { kind: "handoff", status: "failed", from, to },
  restored: { kind: "handoff", status: "done", from: to, to, brief },
};
function Fixture() {
  return <div style={{ width: 640, padding: "64px 16px 16px", display: "flex", flexDirection: "column", gap: 16 }}>
    {Object.entries(dividers).map(([name, context]) => (
      <section key={name} data-shot={name}><HandoffDivider context={context} models={models} /></section>
    ))}
  </div>;
}
document.documentElement.classList.add("dark");
document.body.style.cssText = "margin:0;background:#202123";
createRoot(document.getElementById("root")).render(<Fixture />);
`;

const divider = (name) => `document.querySelector('[data-shot="${name}"] [data-handoff-divider]')`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const win = new BrowserWindow({ width: 680, height: 420, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = evaluateIn(win);
  const waitFor = waitForIn(evaluate, { delayMs: 20 });
  async function shot(name) {
    if (!capture) return;
    await evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    await delay(250);
    const fs = require("node:fs/promises");
    await fs.mkdir(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    await fs.writeFile(path.join(process.env.MILAGRE_SCREENSHOT_DIR, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  }
  const text = (name) => evaluate(`${divider(name)}.textContent`);
  const press = (keyCode) => {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode });
  };
  try {
    await win.loadURL(process.argv[2]);
    await waitFor('document.querySelectorAll("[data-handoff-divider]").length === 4');
    for (const name of ["preparing", "done", "failed", "restored"]) {
      assert.equal(await evaluate(`${divider(name)}.dataset.status`), name === "restored" ? "done" : name);
      assert.equal(await evaluate(`${divider(name)}.getAttribute("role")`), "group");
      assert.ok(await evaluate(`${divider(name)}.getAttribute("aria-label")`));
      const box = await evaluate(
        `JSON.stringify([${divider(name)}.getBoundingClientRect().width, ...[...${divider(name)}.querySelectorAll("span.h-px")].map((line) => line.getBoundingClientRect().width)])`,
      ).then(JSON.parse);
      assert.equal(box[0], 608);
      assert.ok(box[1] > 20 && Math.abs(box[1] - box[2]) < 1, `hairlines flank the label: ${box}`);
    }
    assert.match(await text("preparing"), /^Context handoff.*Opus 5\.5.*→.*GPT-6$/);
    assert.match(await text("done"), /^Context handoff.*Opus 5\.5.*→.*GPT-6$/);
    assert.match(await text("failed"), /^Context handoff.*Opus 5\.5.*→.*GPT-6.*Handoff failed$/);
    assert.match(await text("restored"), /^Context restored.*GPT-6$/);
    assert.doesNotMatch(await text("restored"), /Opus/);
    for (const name of ["preparing", "done", "failed", "restored"]) await shot(name);

    for (const name of ["preparing", "failed"]) {
      assert.equal(await evaluate(`${divider(name)}.querySelector("button").disabled`), true);
      await evaluate(`${divider(name)}.querySelector("button").click()`);
      await delay(100);
      assert.equal(await evaluate('!!document.querySelector("[data-brief-dialog]")'), false);
    }
    await evaluate(`${divider("done")}.querySelector("button").click()`);
    await waitFor('!!document.querySelector("[data-brief-dialog]")');
    assert.equal(await evaluate('document.querySelector("[data-brief-preview] h1").textContent'), "Goal");
    assert.equal(await evaluate('document.querySelector("[data-brief-preview] strong").textContent'), "login redirect");
    await delay(600);
    await shot("brief");
    press("Escape");
    await waitFor('!document.querySelector("[data-brief-dialog]")');

    await evaluate(`${divider("restored")}.querySelector("button").click()`);
    await waitFor('!!document.querySelector("[data-brief-dialog]")');
    await evaluate('document.querySelector("[data-brief-close]").click()');
    await waitFor('!document.querySelector("[data-brief-dialog]")');
    console.log("Handoff divider checks passed.");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "handoff-fixture",
    module: "/__handoff_fixture.tsx",
    route: "/__handoff__",
    fixture,
  });
}
runCheck(browserChecks, main);
