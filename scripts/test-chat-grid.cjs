// Run with node scripts/test-chat-grid.cjs. Renders the Chat grid with a focused Chat, one running, one waiting on an
// approval and one unread, then checks the layout and what a click on a tile does.
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, tempProfile, waitForIn } = require("./electron-check.cjs");

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatGrid, GridDropOverlay } from "/src/components/ChatGrid";
import { gridDrop, dropSide } from "/src/lib/grid-drop";
import { useScopeStates } from "/src/lib/sidebar-scopes";
import { ScopeContext } from "/src/lib/computer-bridge";
import { ChatComposer } from "/src/components/ChatComposer";
import { AgentRunsContext, createAgentRunsStore } from "/src/lib/agent-runs-store";
import { MODEL_CATALOG, capabilityFor } from "/src/model";
import "/src/styles.css";
import { createDraftStore, useDraftQuotes } from "/src/lib/draft-store";
const draftStore = createDraftStore();
const unsubscribe = () => () => {};
// The sidebar's first read of another Project answers a little later, as the main process does.
const beta = { worktrees: {}, sessions: { 7: { id: 7, title: "Unread in beta", unread: true } }, messages: [] };
window.milagre = Object.freeze({
  listEditors: async () => [],
  on: unsubscribe,
  onAgentEvent: unsubscribe,
  onComputerEvent: unsubscribe,
  readProject: (path) => new Promise((resolve) => setTimeout(() => resolve({ path, name: "beta", state: beta }), 100)),
});
// The sidebar reads "/beta"; the grid reads nothing itself and must still hear that read.
function ScopeProbe() {
  useScopeStates(true, ["/beta"]);
  const { states } = useScopeStates(true, []);
  window.gridScopes = Object.keys(states);
  return null;
}
const noop = () => {};
const message = (id, session_id, role, body) => ({ id, session_id, role, body, context: null });
const titles = { 1: "Focused chat", 2: "Refactor the sidebar", 3: "Ship the release notes", 4: "Fix flaky test" };
const state = {
  worktrees: { 1: { id: 1, name: "main", path: "/fixture" } },
  sessions: Object.fromEntries(Object.entries(titles).map(([id, title]) => [id, { id: Number(id), title, worktree_id: 1, unread: id === "4" }])),
  messages: [1, 2, 3, 4].flatMap((id) => [
    message(id * 10 + 1, id, "user", "Please look at " + titles[id].toLowerCase() + "."),
    message(id * 10 + 2, id, "assistant", "Done with the first pass on " + titles[id].toLowerCase() + ". The change touches two files."),
  ]),
};
state.messages.find((item) => item.id === 21).body = "Read @chat:4 for context.";
// A local tile's image, while the window's open Project is another Computer's.
state.messages.find((item) => item.id === 41).images = [{ id: "shot", name: "shot.png", path: "/fixture/shot.png" }];
const run = (extra) => ({ text: "Reading the files…", model: "x", steps: [], approvals: [], questions: [], answered: {}, startedAt: Date.now(), ...extra });
const runs = {
  "/fixture#2": run(),
  "/fixture#3": run({ approvals: [{ requestId: "r1", toolName: "Bash", input: {} }] }),
};
const model = MODEL_CATALOG[0];
// The focused tile's composer, as App's: the focused Chat's key, and its quotes.
function FocusedChat({ chatKey }) {
  const quotes = useDraftQuotes(draftStore);
  window.composerQuotes = quotes;
  return (
  <ChatComposer messages={state.messages.filter((item) => item.session_id === 1)} chatId={Number(chatKey.split("#")[1])} agentChatId={chatKey}
    imageDraft={{ images: [], files: [], removeFile: noop, attachFiles: noop, loading: false, error: "", onPaste: noop, clear: noop, remove: noop }}
    projectPath="/fixture" store={draftStore} onSend={noop} isSending={false} sendBlocked={false}
    models={MODEL_CATALOG} cliStatus={null} onModelPickerOpen={noop} selectedModel={model} onModelChange={noop}
    capability={capabilityFor(model, null)} onEffortChange={noop} ultracode={false} onUltracodeChange={noop}
    fastMode={false} onFastModeChange={noop} permissionMode="auto" onPermissionModeChange={noop}
    onRecommendationSelect={noop} worktrees={[]} onWorktreeChange={noop}
    isolation="local" onIsolationChange={noop} branches={[]} baseBranch="main" onBaseBranchChange={noop} newChatError={null} />
  );
}
window.focusedTo = null;
window.dismissed = null;
document.documentElement.classList.add("dark");
// The check moves focus itself (window.setFocused), as App does once a tile's click asks for it.
function Harness() {
  const [focused, setFocused] = useState("/fixture#1");
  const [pinned, setPinned] = useState(() => new Set(["/fixture#2"]));
  const [split, setSplit] = useState(false);
  const [stacked, setStacked] = useState([]);
  const [minimized, setMinimized] = useState([]);
  window.setStacked = setStacked;
  window.setMinimized = setMinimized;
  window.setFocused = setFocused;
  window.setSplit = setSplit;
  window.gridDrop = gridDrop;
  window.dropSide = dropSide;
  const togglePin = (key) => setPinned((current) => { const next = new Set(current); next.has(key) ? next.delete(key) : next.add(key); return next; });
  return (
    <>
      <ChatGrid keys={split === 2 ? ["/fixture#1", "/fixture#2"] : split === 3 ? ["/fixture#1", "/fixture#2", "/fixture#3"] : ["/fixture#1", "/fixture#2", "/fixture#3", "/fixture#4"].filter((key) => !minimized.includes(key))} focused={focused}
        stacked={stacked}
        minimized={split ? [] : minimized} onMinimize={split ? undefined : (key) => setMinimized((current) => [...current, key])}
        onClose={split ? (key) => (window.closedTile = key) : undefined} onStop={(key) => (window.stopped = key)}
        menu={split ? { reads: () => ({ sessions: undefined, work: { delegations: [] } }), onOpenAlone: (key) => (window.alone = key), onReplace: noop } : undefined}
        panelMenu={split ? <button data-fixture-panel-menu aria-label="Panels" /> : undefined}
        states={{ "/fixture": state }} delegated={new Set()} models={MODEL_CATALOG}
        onFocus={(key) => (window.focusedTo = key)} onDismiss={(key) => (window.dismissed = key)}
        pinned={pinned} onTogglePin={togglePin}><FocusedChat chatKey={focused} /></ChatGrid>
      <GridDropOverlay />
    </>
  );
}
const agentRuns = createAgentRunsStore();
agentRuns.set(runs);
createRoot(document.getElementById("root")).render(
  <div style={{ height: "100vh", padding: 12 }}>
    <ScopeProbe />
    <AgentRunsContext.Provider value={agentRuns}>
      <ScopeContext.Provider value="mac-b|/remote">
        <Harness />
      </ScopeContext.Provider>
    </AgentRunsContext.Provider>
  </div>,
);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-chat-grid-");
  await app.whenReady();
  // Inside CI's 1600x1200 virtual display (.github/workflows/ci.yml), which clamps any larger window.
  const window = new BrowserWindow({
    width: 1500,
    height: 1000,
    useContentSize: true,
    show: false,
    webPreferences: { backgroundThrottling: false },
  });
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") console.error(event.message);
  });
  const evaluate = evaluateIn(window);
  const waitFor = waitForIn(evaluate);
  const screenshot = async (name) => {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    await delay(400);
    const image = await window.webContents.capturePage();
    require("node:fs").writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, name), image.toPNG());
  };
  try {
    await window.loadURL(process.argv[2]);
    await waitFor('document.querySelectorAll("[data-chat-tile]").length === 4');
    await waitFor('window.gridScopes?.includes("/beta")');
    assert.equal(
      await evaluate(`document.querySelector('[data-chat-tile="/fixture#4"] img')?.getAttribute("src")`),
      "milagre-media://file/?path=%2Ffixture%2Fshot.png",
      "A tile's images load from its own Computer, not the open Project's",
    );
    await screenshot("chat-grid.png");

    const tiles = await evaluate(`[...document.querySelectorAll("[data-chat-tile]")].map((tile) => {
      const rect = tile.getBoundingClientRect();
      return { key: tile.dataset.chatTile, top: Math.round(rect.top), left: Math.round(rect.left), width: rect.width, height: rect.height,
        prompt: !!tile.querySelector("[data-promptbar]"), text: tile.textContent };
    })`);
    assert.deepEqual(
      tiles.map((tile) => tile.key),
      ["/fixture#1", "/fixture#2", "/fixture#3", "/fixture#4"],
      "Tiles keep the order they are given",
    );
    assert.ok(
      tiles.every((tile) => tile.width >= 440 && tile.height >= 320),
      `Every tile is at least 440x320: ${JSON.stringify(tiles.map(({ width, height }) => [width, height]))}`,
    );
    assert.equal(new Set(tiles.map((tile) => tile.left)).size, 3, "Three 440px tiles fit across a 1500px window, the fourth wraps");
    assert.deepEqual(
      tiles.map((tile) => tile.prompt),
      [true, false, false, false],
      "Only the focused tile has a composer",
    );
    assert.ok(tiles[1].text.includes("Reading the files"), "A running tile streams its turn");
    assert.ok(tiles[2].text.includes("Needs you") && !tiles[1].text.includes("Needs you"), "Only the tile waiting on an approval says Needs you");
    assert.equal(await evaluate(`document.querySelectorAll("[data-tile-dismiss]").length`), 1, "Only the unread tile offers Mark read");

    await evaluate(`document.querySelector('[data-chat-tile="/fixture#4"] [data-tile-dismiss]').click()`);
    assert.equal(await evaluate("window.dismissed"), "/fixture#4", "Mark read dismisses the unread tile");
    assert.equal(await evaluate("window.focusedTo"), null, "Mark read does not focus the tile");
    await evaluate(`window.focusedTo = null; document.querySelector('[data-chat-tile="/fixture#2"] button[data-chip="chat"]').click()`);
    assert.equal(await evaluate("window.focusedTo"), "/fixture#4", "a tile's mention opens its own Project's referenced Chat without focusing the source tile");
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#2"]').click()`);
    assert.equal(await evaluate("window.focusedTo"), "/fixture#2", "Clicking a tile focuses its Chat");
    await evaluate(`window.focusedTo = null; document.querySelector('[data-chat-tile="/fixture#1"]').click()`);
    assert.equal(await evaluate("window.focusedTo"), null, "Clicking the focused tile changes nothing");

    // A click meant for something in an unfocused tile does that, and leaves focus where it is.
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#4"] img').click()`);
    await waitFor(`!!document.querySelector('dialog[open]')`);
    assert.equal(await evaluate("window.focusedTo"), null, "Opening an image in an unfocused tile does not focus it");
    await evaluate(`document.querySelector('dialog[open]').click()`);
    assert.equal(await evaluate("window.focusedTo"), null, "A click inside the lightbox (a portal) does not reach the tile");
    await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector('dialog[open]')`);
    await evaluate(`(() => {
      const text = [...document.querySelectorAll('[data-chat-tile="/fixture#2"] p')].find((node) => node.textContent.includes("first pass"));
      getSelection().selectAllChildren(text);
      text.click();
    })()`);
    assert.equal(await evaluate("window.focusedTo"), null, "Selecting text in an unfocused tile keeps the selection instead of focusing it");
    // Quote on that selection focuses the tile, and the quote reaches its composer once that composer is the tile's.
    await waitFor(`!!document.querySelector('[aria-label="Quote selected text"]')`);
    await evaluate(`document.querySelector('[aria-label="Quote selected text"]').click()`);
    assert.equal(await evaluate("window.focusedTo"), "/fixture#2", "Quoting from a tile focuses it");
    assert.equal(await evaluate("window.composerQuotes.length"), 0, "The quote waits for the tile's own composer");
    await evaluate(`window.setFocused("/fixture#2")`);
    await waitFor(`window.composerQuotes.length === 1`);
    assert.match(await evaluate("window.composerQuotes[0].text"), /^Done with the first pass on refactor the sidebar/);
    assert.equal(await evaluate("window.composerQuotes[0].source"), "Claude reply");
    await waitFor(`!!document.querySelector('[data-chat-tile="/fixture#2"] [data-chip="quote"]')`);
    await screenshot("chat-grid-quote.png");
    await evaluate(`window.focusedTo = null; window.setFocused("/fixture#1")`);
    await waitFor(`!!document.querySelector('[data-chat-tile="/fixture#1"] [data-promptbar]')`);
    await evaluate("getSelection().removeAllRanges()");

    // Moving focus moves the one composer to the new tile instead of building another.
    await evaluate(`window.promptNode = document.querySelector('[data-promptbar]'); window.setFocused("/fixture#3")`);
    await waitFor(`!!document.querySelector('[data-chat-tile="/fixture#3"] [data-promptbar]')`);
    assert.ok(
      await evaluate(`document.querySelector('[data-chat-tile="/fixture#3"] [data-promptbar]') === window.promptNode`),
      "The focused tile's composer is the same element after focus moves",
    );
    assert.equal(await evaluate("document.querySelectorAll('[data-promptbar]').length"), 1, "Still only one composer");
    await waitFor(`document.activeElement?.closest('[data-chat-tile="/fixture#3"]') !== null`);
    await evaluate(`window.setFocused("/fixture#1")`);
    await waitFor(`!!document.querySelector('[data-chat-tile="/fixture#1"] [data-promptbar]')`);

    window.setContentSize(1000, 900);
    await waitFor(
      `(() => { const tops = [...document.querySelectorAll("[data-chat-tile]")].map((tile) => Math.round(tile.getBoundingClientRect().top)); return new Set(tops).size === 2; })()`,
    );
    assert.ok(
      await evaluate(`(() => { const grid = document.querySelector("[data-chat-grid]"); return grid.scrollHeight <= grid.clientHeight + 1; })()`),
      "Two rows of 320px fit a 900px window without scrolling",
    );
    window.setContentSize(1000, 600);
    await waitFor(`(() => { const grid = document.querySelector("[data-chat-grid]"); return grid.scrollHeight > grid.clientHeight; })()`);
    await screenshot("chat-grid-narrow.png");

    // Keep in grid: the pin button toggles without focusing the tile.
    assert.equal(await evaluate(`document.querySelector('[data-chat-tile="/fixture#2"] [data-tile-pin]').getAttribute("aria-pressed")`), "true");
    await evaluate(`window.focusedTo = null; document.querySelector('[data-chat-tile="/fixture#3"] [data-tile-pin]').click()`);
    await waitFor(`document.querySelector('[data-chat-tile="/fixture#3"] [data-tile-pin]').getAttribute("aria-pressed") === "true"`);
    assert.equal(await evaluate("window.focusedTo"), null, "Keep in grid does not focus the tile");
    // A sidebar drag over a tile's left half shows where it lands.
    await evaluate(`(() => {
      const box = document.querySelector('[data-chat-tile="/fixture#3"]').getBoundingClientRect();
      window.gridDrop.show({ tile: "/fixture#3", ...window.dropSide(box, box.left + 10, 12) });
    })()`);
    await waitFor(`document.querySelector('[data-grid-drop="/fixture#3"]')?.textContent === "Add before"`);
    await screenshot("chat-grid-drop.png");
    await evaluate("window.gridDrop.show(null)");
    await waitFor(`!document.querySelector('[data-grid-drop]')`);

    // Open beside: both panes sit on the window, headers in the title bar row with only the Chat's name; hover shows the
    // pane's buttons, and an unfocused pane's composer focuses that pane.
    await evaluate("window.setFocused('/fixture#1'); window.setSplit(2)");
    await waitFor('document.querySelectorAll("[data-split-header]").length === 2');
    const split = await evaluate(`(() => {
      const tiles = [...document.querySelectorAll("[data-chat-tile]")];
      const headers = tiles.map((tile) => tile.querySelector("[data-split-header]"));
      const actions = headers.map((header) => header.querySelector("[data-tile-close]").parentElement);
      return {
        texts: headers.map((header) => header.textContent),
        borders: tiles.map((tile) => getComputedStyle(tile).borderTopWidth),
        heights: headers.map((header) => header.getBoundingClientRect().height),
        top: tiles[0].getBoundingClientRect().top,
        hidden: actions.map((span) => getComputedStyle(span).opacity),
        replies: tiles.map((tile) => Boolean(tile.querySelector("[data-split-reply]"))),
        panelMenus: tiles.map((tile) => Boolean(tile.querySelector("[data-fixture-panel-menu]"))),
        divider: Boolean(document.querySelector("[data-split-divider]")),
      };
    })()`);
    assert.deepEqual(split.texts, ["Focused chat", "Refactor the sidebar"], "A split header shows only the Chat's name");
    assert.deepEqual(split.borders, ["0px", "0px"], "Split panes are not cards");
    assert.deepEqual(split.heights, [44, 44], "Split headers take the title bar row");
    assert.deepEqual(split.hidden, ["0", "0"], "A pane's buttons wait for hover");
    assert.deepEqual(split.replies, [false, true], "The unfocused pane has a composer stand-in");
    assert.deepEqual(split.panelMenus, [true, false], "The panel menu is the focused pane's");
    assert.ok(split.divider, "A hairline divides the panes");
    await screenshot("chat-split.png");
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#2"] [data-split-reply] [role=button]').click()`);
    await waitFor('window.focusedTo === "/fixture#2"');
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#2"] [data-split-reply-stop]').click()`);
    await waitFor('window.stopped === "/fixture#2"');
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#2"] [data-tile-close]').click()`);
    await waitFor('window.closedTile === "/fixture#2"');
    await evaluate(`document.querySelector('[data-chat-tile="/fixture#1"] [data-tile-open-alone-button]').click()`);
    await waitFor('window.alone === "/fixture#1"');
    await evaluate("window.setSplit(4)");
    await waitFor('document.querySelectorAll("[data-split-header]").length === 4');
    await screenshot("chat-split-4.png");
    // Columns that stack: one tall Chat beside two stacked, then a 2x2. Only a column's top header sits in the title bar.
    const layout = `(() => {
      const tiles = [...document.querySelectorAll("[data-chat-tile]")].map((tile) => ({ key: tile.dataset.chatTile, box: tile.getBoundingClientRect() }));
      const lefts = [...new Set(tiles.map((tile) => Math.round(tile.box.left)))].sort((a, b) => a - b);
      return {
        columns: lefts.map((left) => tiles.filter((tile) => Math.round(tile.box.left) === left).sort((a, b) => a.box.top - b.box.top).map((tile) => tile.key)),
        widths: lefts.map((left) => Math.round(tiles.find((tile) => Math.round(tile.box.left) === left).box.width)),
        drag: tiles.map((tile) => document.querySelector('[data-chat-tile="' + tile.key + '"] [data-split-header]').classList.contains("title-drag")),
        rows: document.querySelectorAll('[data-split-divider="row"]').length,
      };
    })()`;
    await evaluate('window.setStacked(["/fixture#3"])');
    await waitFor(`${layout}.columns.length === 3`);
    await evaluate('window.setStacked(["/fixture#2", "/fixture#4"])');
    await waitFor(`${layout}.columns.length === 2`);
    const stacked = await evaluate(layout);
    assert.deepEqual(
      stacked.columns,
      [
        ["/fixture#1", "/fixture#2"],
        ["/fixture#3", "/fixture#4"],
      ],
      "Stacked Chats share their column",
    );
    assert.deepEqual(stacked.drag, [true, false, true, false], "Only a column's top header drags the window");
    assert.equal(stacked.rows, 2, "A hairline divides a column's two Chats");
    // Dragging the seam between the columns resizes both and keeps the sizes.
    const seam = await evaluate(
      `(() => { const box = document.querySelector('[data-split-divider="column"] [role=separator]').getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 4 }; })()`,
    );
    const mouse = (type, x, y) =>
      window.webContents.sendInputEvent({
        type,
        x: Math.round(x),
        y: Math.round(y),
        button: "left",
        clickCount: 1,
        modifiers: type === "mouseMove" ? ["leftButtonDown"] : [],
      });
    mouse("mouseMove", seam.x, seam.y);
    mouse("mouseDown", seam.x, seam.y);
    for (let step = 1; step <= 10; step++) {
      mouse("mouseMove", seam.x - step * 20, seam.y);
      await delay(16);
    }
    mouse("mouseUp", seam.x - 200, seam.y);
    await waitFor(`(() => { const [left, right] = ${layout}.widths; return right - left > 300; })()`);
    assert.match(await evaluate('localStorage.getItem("milagre.chatSplitSizes")'), /"\/fixture#3":/, "The dragged sizes are kept");
    // Focus moving to another pane keeps the one composer mounted.
    await evaluate('document.querySelector("[data-composer-wrap]").dataset.mark = "kept"');
    await evaluate("window.setFocused('/fixture#4')");
    await waitFor(`document.querySelector('[data-chat-tile="/fixture#4"] [data-composer-wrap]')?.dataset.mark === "kept"`);
    await evaluate("window.setFocused('/fixture#1')");
    await waitFor(`document.querySelector('[data-chat-tile="/fixture#1"] [data-composer-wrap]')?.dataset.mark === "kept"`);
    await waitFor(`document.activeElement?.closest("[data-chat-tile]")?.dataset.chatTile === "/fixture#1"`);
    await screenshot("chat-split-2x2.png");
    await evaluate('window.setStacked(["/fixture#3"]); window.setSplit(3)');
    await waitFor('document.querySelectorAll("[data-split-divider=row]").length === 1');
    await screenshot("chat-split-3.png");
    await evaluate("window.setStacked([])");
    await evaluate("window.setSplit(false)");
    await waitFor(`!!document.querySelector("[data-chat-grid]")`);

    // Minimize: every unfocused grid tile offers it; the tile leaves for a chip above the grid, with a labelled status mark, and the chip focuses its Chat.
    assert.equal(await evaluate(`document.querySelectorAll("[data-tile-minimize]").length`), 3, "Every unfocused tile offers Minimize");
    assert.equal(await evaluate(`document.querySelector('[data-chat-tile="/fixture#1"] [data-tile-minimize]')`), null, "The focused tile has no Minimize");
    await evaluate(`window.focusedTo = null; document.querySelector('[data-chat-tile="/fixture#2"] [data-tile-minimize]').click()`);
    await waitFor(`!document.querySelector('[data-chat-tile="/fixture#2"]') && !!document.querySelector('[data-minimized-tile="/fixture#2"]')`);
    assert.equal(await evaluate("window.focusedTo"), null, "Minimize does not focus the tile");
    assert.match(await evaluate(`document.querySelector('[data-minimized-tile="/fixture#2"]').textContent`), /Refactor the sidebar/);
    assert.ok(
      await evaluate(`document.querySelector('[data-minimized-tile="/fixture#2"] [role=img]')?.getAttribute("aria-label")`),
      "A chip's status mark has a spoken label",
    );
    await screenshot("chat-grid-minimized.png");
    await evaluate(`document.querySelector('[data-minimized-tile="/fixture#2"]').click()`);
    assert.equal(await evaluate("window.focusedTo"), "/fixture#2", "A minimized Chat's chip focuses it");
    await evaluate("window.setMinimized([])");
    await waitFor(`!!document.querySelector('[data-chat-tile="/fixture#2"]') && !document.querySelector("[data-grid-minimized]")`);

    console.log("PASS: Minimize moves an unfocused grid tile to a chip above the grid, and the chip focuses its Chat");
    console.log("PASS: a split's columns stack two Chats, with only the top header in the title bar");
    console.log("PASS: dragging a split's seam resizes its columns and keeps the sizes; focus keeps the one composer mounted");
    console.log("PASS: a split's panes sit on the window with name-only headers in the title bar row, buttons on hover, and a composer in each");
    console.log("PASS: tiles keep their order, fill the width at 440px or more, and scroll once rows would drop under 320px");
    console.log("PASS: the grid hears the sidebar's first read of another Project, so its unread Chats get tiles");
    console.log("PASS: only the focused tile has a composer; a waiting tile says Needs you; Mark read and clicking a tile call back");
    console.log("PASS: Keep in grid toggles a tile's pin; a drag over a tile shows which side it lands on");
    console.log("PASS: images, the lightbox and text selection in an unfocused tile don't focus it; focus moves the same composer");
    console.log("PASS: Quote on a selection in an unfocused tile focuses it and lands in that Chat's composer");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "chat-grid-fixture",
    module: "/__chat_grid_fixture.tsx",
    route: "/__chat_grid__",
    fixture,
  });
}

runCheck(browserChecks, main);
