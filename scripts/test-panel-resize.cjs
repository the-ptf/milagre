const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence } from "motion/react";
import { beginChatSwitch, commitChatSwitch, markChatSwitch } from "/src/lib/chat-switch-timing";
import { ChangesPanelSlot } from "/src/components/changes/ChangesPanelSlot";
import { ResizableDockSlide } from "/src/components/agents/DockSlide";
import { usePanelWidth } from "/src/components/agents/panel-width";
import { useChatPaneFrame } from "/src/components/orchestrator/chat-pane-frame";
import "/src/styles.css";
document.documentElement.classList.add("dark");
window.contentRenders = 0;
// Stands in for the dock's content (the design canvas, the simulator viewer): a drag must not render it again.
function Content() {
  window.contentRenders++;
  return <div data-dock-card className="h-full" />;
}
function Dock({ slot = "dock", instant = false }) {
  const width = usePanelWidth("simulator").width;
  return (
    <ResizableDockSlide
      panel="simulator"
      label="Resize simulator"
      width={width}
      reserve="--simulator-dock"
      instant={instant}
      data-slot={slot}
      style={{ top: 60, right: 344, bottom: 12 }}
      className="fixed z-[42]"
      panelClassName="rounded-[10px] border border-line bg-surface"
    >
      <Content />
    </ResizableDockSlide>
  );
}
// As the Browser panel: made anew for each Chat, its presence starting with the dock already in it when the Chat had it open.
function ChatDock({ open }) {
  return <AnimatePresence initial={false}>{open && <Dock key="dock" slot="chat-dock" />}</AnimatePresence>;
}
// A selector's width on every frame for a while after \`run\`: -1 while it isn't in the document.
window.framesOf = (selector, run, ms = 700) =>
  new Promise((done) => {
    const seen = [];
    const start = performance.now();
    run();
    const tick = () => {
      const element = document.querySelector(selector);
      seen.push(element ? Math.round(element.getBoundingClientRect().width) : -1);
      if (performance.now() - start < ms) requestAnimationFrame(tick);
      else done(seen);
    };
    requestAnimationFrame(tick);
  });
// As Angelo with a task's Chat open: the conversation and the task's Chat side by side in the workspace.
function TaskSplit() {
  const frame = useChatPaneFrame("orchestrator", true);
  return (
    <div data-routine-split className={\`flex h-full \${frame.row}\`}>
      <div data-angelo-thread className={frame.page} />
      <div data-run-chat-pane className={\`flex flex-col \${frame.className}\`} style={frame.style}>
        {frame.handle}
      </div>
    </div>
  );
}
window.chatSwitch = { begin: beginChatSwitch, commit: commitChatSwitch, mark: markChatSwitch };
function App() {
  const [dock, setDock] = React.useState(false);
  const [changes, setChanges] = React.useState(true);
  const [chat, setChat] = React.useState({ id: 0, dock: false });
  const [instant, setInstant] = React.useState(false);
  const [split, setSplit] = React.useState(false);
  window.setInstant = setInstant;
  window.showSplit = setSplit;
  window.openDock = () => setDock(true);
  window.setDock = setDock;
  window.setChanges = setChanges;
  window.showChat = (id, open) => setChat({ id, dock: open });
  return (
    <div style={{ display: "flex", gap: 12, height: "100vh" }}>
      <main data-workspace-main style={{ flex: 1, minWidth: 0 }} className="bg-surface">
        {split && <TaskSplit />}
      </main>
      <ChangesPanelSlot open={changes}>
        <aside data-changes-panel className="w-[var(--changes-panel-width,320px)] shrink-0 rounded-window bg-surface" />
      </ChangesPanelSlot>
      <AnimatePresence>{dock && <Dock key="dock" instant={instant} />}</AnimatePresence>
      {chat.id > 0 && <ChatDock key={chat.id} open={chat.dock} />}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const offscreen = process.platform === "darwin";
  const window = new BrowserWindow({ width: 1600, height: 600, show: !offscreen, webPreferences: { backgroundThrottling: false, offscreen } });
  const evaluate = evaluateIn(window);
  const mouse = (type, x, y, clickCount = 1) =>
    window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount, modifiers: type === "mouseMove" ? ["leftButtonDown"] : [] });
  const waitFor = waitForIn(evaluate);
  const width = (selector) => evaluate(`Math.round(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().width)`);
  const handle = (label) =>
    evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
    );
  // A drag past a clamp stays inside the window: Linux drops pointer events outside it, so the drag would stop wherever
  const drag = async (label, wanted) => {
    const { x, y } = await handle(label);
    const inner = await evaluate("innerWidth");
    const dx = Math.min(inner - 4, Math.max(4, x + wanted)) - x;
    mouse("mouseMove", x, y);
    mouse("mouseDown", x, y);
    for (let i = 1; i <= 10; i++) {
      mouse("mouseMove", x + Math.round((dx * i) / 10), y);
      await delay(16);
    }
    mouse("mouseUp", x + dx, y);
    await delay(600);
  };
  const screenshot = async (name) => {
    const image = await window.webContents.capturePage();
    require("node:fs").writeFileSync(path.join(require("node:os").tmpdir(), `milagre-panel-resize-${name}.png`), image.toPNG());
  };
  const chat = () => width("[data-workspace-main]");
  const settled = async (selector) => {
    const read = () =>
      evaluate(
        `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e && !e.classList.contains("overflow-hidden") ? e.getBoundingClientRect().width : null; })()`,
      );
    for (let i = 0; i < 200; i++) {
      const before = await read();
      await delay(150);
      const after = await read();
      if (before !== null && after !== null && before > 0 && Math.abs(after - before) < 0.01) return;
    }
    throw new Error(`Timed out: ${selector} never settled`);
  };
  const changes = "Resize changes panel";
  const simulator = "Resize simulator";
  try {
    await window.loadURL(process.argv[2]);
    await evaluate("localStorage.clear()");
    await window.loadURL(process.argv[2]);
    await waitFor('!!document.querySelector("[data-changes-panel]")');
    await settled("[data-changes-slot]");
    assert.equal(await width("[data-changes-panel]"), 320, "the changes panel starts at its default width");

    await drag(changes, -100);
    assert.equal(await width("[data-changes-panel]"), 420, "dragging its left edge left widens it");
    assert.equal(await evaluate('localStorage.getItem("milagre.panelWidth.changes")'), "420");
    await screenshot("changes-wide");
    await drag(changes, -1000);
    assert.equal(await width("[data-changes-panel]"), 640, "clamps at its max on a wide window");
    await drag(changes, 1000);
    assert.equal(await width("[data-changes-panel]"), 280, "clamps at its min");
    {
      const { x, y } = await handle(changes);
      mouse("mouseDown", x, y, 2);
      mouse("mouseUp", x, y, 2);
      await delay(600);
    }
    assert.equal(await width("[data-changes-panel]"), 320, "double-click resets it");
    await evaluate(`document.querySelector('[aria-label="${changes}"]').focus()`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Left" });
    await delay(400);
    assert.equal(await width("[data-changes-panel]"), 336, "ArrowLeft widens it by 16px");

    await evaluate("window.openDock()");
    await waitFor('!!document.querySelector("[data-dock-card]")');
    await settled("[data-slot=dock]");
    assert.equal(await width("[data-slot=dock]"), 400, "the dock opens at its default width");
    assert.equal(await evaluate('(document.querySelector("[data-dock-layer]") ?? document.body).style.getPropertyValue("--simulator-dock")'), "412px");
    assert.equal(await evaluate('document.documentElement.style.getPropertyValue("--simulator-dock")'), "", "the room stays off <html>");
    const rendersBefore = await evaluate("window.contentRenders");
    await drag(simulator, -80);
    assert.ok((await evaluate("window.contentRenders")) - rendersBefore <= 1, "dragging doesn't render the dock's content again");
    assert.equal(await width("[data-slot=dock]"), 480, "dragging the dock's left edge widens it");
    assert.equal(
      await evaluate('(document.querySelector("[data-dock-layer]") ?? document.body).style.getPropertyValue("--simulator-dock")'),
      "492px",
      "the chat makes room as it widens",
    );
    assert.equal(await evaluate('localStorage.getItem("milagre.panelWidth.simulator")'), "480");
    await screenshot("dock-wide");
    const room = (await chat()) - 420;
    await drag(simulator, -1000);
    assert.equal(await width("[data-slot=dock]"), Math.min(800, 480 + room), "stops where the chat keeps its 420px");
    assert.ok((await chat()) >= 419, "the chat keeps its room");
    await screenshot("dock-max");

    const box = (selector) =>
      evaluate(
        `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { right: Math.round(r.right), width: Math.round(r.width) }; })()`,
      );
    const threadShown = 'getComputedStyle(document.querySelector("[data-angelo-thread]")).display !== "none"';
    await evaluate("window.showSplit(true)");
    await waitFor('!!document.querySelector("[data-run-chat-pane]")');
    await delay(300);
    const tight = { main: await box("[data-workspace-main]"), card: await box("[data-run-chat-pane]") };
    assert.ok(tight.card.right <= tight.main.right, `an Angelo task's Chat stays out from under the dock: ${JSON.stringify(tight)}`);
    assert.equal(tight.card.width, tight.main.width, "it takes the room the dock leaves");
    assert.equal(await evaluate(threadShown), false, "and the conversation steps aside instead of squeezing into a sliver");
    await screenshot("task-chat-beside-dock");
    await evaluate("window.setDock(false)");
    await waitFor(`!document.querySelector("[data-slot=dock]") && ${threadShown}`);
    await delay(300);
    assert.equal((await box("[data-run-chat-pane]")).width, 520, "with room again, the task's Chat is back at its width");
    assert.ok((await box("[data-angelo-thread]")).width >= 360, "beside the conversation");
    await evaluate("window.setChanges(false)");
    await waitFor('!document.querySelector("[data-changes-slot]")');
    const taskChat = "Resize the task's Chat";
    await drag(taskChat, -560);
    assert.equal(await width("[data-run-chat-pane]"), 1080, "a wide task Chat keeps its width after release");
    assert.equal(await evaluate(threadShown), true);
    await drag(taskChat, -1000);
    assert.equal(await width("[data-run-chat-pane]"), await chat(), "the task Chat can fill a wide workspace");
    assert.equal(await evaluate(threadShown), false);
    await drag(taskChat, 500);
    assert.equal(await evaluate(threadShown), true, "dragging back restores the conversation");
    await evaluate("window.showSplit(false)");

    await window.loadURL(process.argv[2]);
    await waitFor('!!document.querySelector("[data-changes-panel]")');
    await settled("[data-changes-slot]");
    assert.equal(await width("[data-changes-panel]"), 336, "the changes panel's width survives a reload");

    const frames = (selector, run) => evaluate(`window.framesOf(${JSON.stringify(selector)}, () => { ${run} })`);
    const shown = (seen) => seen.filter((value) => value > 0);
    const lands = (seen, full, message) => assert.ok(shown(seen).length > 0 && shown(seen).every((value) => value === full), `${message}: ${seen.join(" ")}`);
    const springs = (seen, full, message) =>
      assert.ok(
        seen.some((value) => value > 0 && value < full - 8),
        `${message}: ${seen.join(" ")}`,
      );
    const leaves = (seen, full, message) => assert.ok(seen.at(-1) <= 0 && seen.every((value) => value <= 0 || value === full), `${message}: ${seen.join(" ")}`);
    const dockWidth = Number(await evaluate('localStorage.getItem("milagre.panelWidth.simulator")'));
    lands(await frames("[data-slot=chat-dock]", "window.showChat(1, true)"), dockWidth, "a dock open as its Chat comes on screen lands at its width");
    assert.equal(
      await evaluate('(document.querySelector("[data-dock-layer]") ?? document.body).style.getPropertyValue("--simulator-dock")'),
      `${dockWidth + 12}px`,
      "and the chat has made its room",
    );
    await frames("[data-slot=chat-dock]", "window.showChat(1, false)");
    springs(await frames("[data-slot=chat-dock]", "window.showChat(1, true)"), dockWidth, "opened by hand in the same Chat, it springs");
    lands(await frames("[data-slot=chat-dock]", "window.showChat(2, true)"), dockWidth, "the next Chat's dock lands too");
    await evaluate("window.showChat(0, false)");
    lands(await frames("[data-slot=dock]", 'window.chatSwitch.begin("/p#2"); window.openDock()'), dockWidth, "a dock opened by a Chat switch lands");
    leaves(await frames("[data-slot=dock]", 'window.chatSwitch.begin("/p#2"); window.setDock(false)'), dockWidth, "and one closed by it goes at once");
    const changesWidth = await width("[data-changes-slot]");
    leaves(
      await frames("[data-changes-slot]", 'window.chatSwitch.begin("/p#2"); window.setChanges(false)'),
      changesWidth,
      "the changes panel closes at once in a switch",
    );
    lands(await frames("[data-changes-slot]", 'window.chatSwitch.begin("/p#2"); window.setChanges(true)'), changesWidth, "and opens at once in one");
    await evaluate('window.chatSwitch.commit("/p#2")');
    await delay(500);
    springs(await frames("[data-changes-slot]", "window.setChanges(false)"), changesWidth, "closed by hand, the changes panel springs");
    springs(await frames("[data-changes-slot]", "window.setChanges(true)"), changesWidth, "and springs open");
    springs(await frames("[data-slot=dock]", "window.openDock()"), dockWidth, "a dock opened by hand springs");
    await settled("[data-slot=dock]");
    springs(await frames("[data-slot=dock]", "window.setDock(false)"), dockWidth, "and springs closed");
    leaves(
      await frames("[data-changes-slot]", 'window.chatSwitch.mark("/q#1"); window.setChanges(false)'),
      changesWidth,
      "a Project switch closes the changes panel at once",
    );
    await waitFor('!document.querySelector("[data-slot=dock]")');
    await evaluate("window.setInstant(true)");
    lands(await frames("[data-slot=dock]", "window.openDock()"), dockWidth, "a dock its Workspace tab brings forward lands at once");
    leaves(await frames("[data-slot=dock]", "window.setDock(false)"), dockWidth, "and goes at once when another tab comes forward");
    console.log("Screenshots: changes-wide, dock-wide, dock-max, task-chat-beside-dock in the temp directory");
    console.log(
      "PASS: changes panel and docked panel drag from their left edge, clamp, keep the chat's room (an Angelo task's Chat too), persist, reset, keyboard; land at once in a Chat switch or a Workspace tab switch",
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    await screenshot("failure").catch(() => {});
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "panel-resize-fixture",
    module: "/__panel_resize_fixture.tsx",
    route: "/__panel_resize__",
    fixture,
  });
}
runCheck(browserChecks, main);
