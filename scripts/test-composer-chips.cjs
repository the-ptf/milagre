const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { evaluateIn, fixtureCheck, runCheck, screenshotOf, tempProfile } = require("./electron-check.cjs");

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles.css';
const state = { next_id: 1, projects: { 1: { id: 1, name: 'Milagre' } }, worktrees: {}, sessions: {}, connections: {}, events: [], messages: [], approvals: [], tasks: {}, artifacts: {}, outputs: [], conflicts: [] };
state.worktrees = { 1: { id: 1, name: 'main', path: '/fixture', project_id: 1 } };
state.sessions = { 3: { id: 3, worktree_id: 1, agent_name: 'Claude', provider: 'claude', status: 'Idle' }, 5: { id: 5, worktree_id: 1, agent_name: 'Claude', provider: 'claude', status: 'Idle' } };
state.messages = [{ id: 4, session_id: 3, role: 'user', body: 'Chips chat', context: null }, { id: 6, session_id: 5, role: 'user', body: 'Other chat', context: null }];
state.next_id = 7;
window.calls = []; window.searches = []; window.listeners = [];
window.milagre = new Proxy({
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  getCurrentProject: async () => ({ path: '/fixture', name: 'Milagre', state }),
  listRecentProjects: async () => [], listBranches: async () => ['main'], listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }), readUsage: async () => ({ providers: [] }), getUpdateState: async () => ({ status: 'idle' }),
  listSkills: async () => ({ skills: [{ name: 'tldr', description: 'Rewrite for a skimming reader', path: '/skills/tldr/SKILL.md', scope: 'bundled', provider: 'milagre' }], warnings: [] }),
  getPathForFile: file => '/fixture/files/' + file.name,
  searchProjectFiles: async (root, query) => { window.searches.push({ root, query }); return ['src/my app.ts', 'src/model.ts'].filter(p => p.includes(query)); },
  sendMessage: async request => {
    window.calls.push(request);
    const message = { id: state.next_id, session_id: request.sessionId, body: request.body, images: request.images, ...(request.files.length ? { files: request.files } : {}), context: null, role: 'user', model: request.model };
    Object.assign(state, { next_id: state.next_id + 1, messages: [...state.messages, message] });
    window.listeners.forEach(fn => fn({ chatId: '/fixture#' + request.sessionId, event: { type: 'message-sent', model: request.model }, state: { ...state } }));
    window.listeners.forEach(fn => fn({ chatId: '/fixture#' + request.sessionId, event: { type: 'turn-completed' }, state: { ...state } }));
    return { sessionId: request.sessionId };
  },
  // The paired computer answers nothing: only its name reaches the @ menu.
  on: () => new Proxy({}, { get: (_target, key) => (String(key).startsWith('on') ? () => () => {} : async () => null) }),
  computers: { list: async () => ({ thisMac: 'Desk', enabled: true, computers: [{ id: 'c1', name: 'Santo', state: 'online', route: 'lan', relayHost: '', lastSeen: Date.now() }] }), setEnabled: async () => {} },
  onAgentEvent: fn => { window.listeners.push(fn); return () => { window.listeners = window.listeners.filter(x => x !== fn); }; },
}, { get(target, key) { return target[key] ?? (String(key).startsWith('on') ? () => () => {} : async () => null); } });
localStorage.setItem('milagre-settings', JSON.stringify({ theme: 'light', otherComputers: true }));
const { default: App } = await import('/src/App');
createRoot(document.getElementById('root')).render(<App />);
`;

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-composer-chips-");
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1000,
    height: 760,
    show: false,
    webPreferences: { partition: "composer-chips-test", backgroundThrottling: false },
  });
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  const evaluate = evaluateIn(window);
  const waitFor = async (source, what = source, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw Error("Timed out: " + what);
  };
  const editor = `document.querySelector('[data-prompt-editor]')`;
  const draft = () => evaluate(`${editor}.value`);
  const draftIs = (text) => waitFor(`${editor}?.value === ${JSON.stringify(text)}`, `draft is ${JSON.stringify(text)}`);
  const chips = (kind) => evaluate(`[...${editor}.querySelectorAll('[data-chip="${kind}"]')].map(chip => chip.querySelector(".truncate").textContent)`);
  const press = async (keyCode, modifiers = []) => {
    window.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if ((keyCode.length === 1 || keyCode === "Return") && !modifiers.includes("meta"))
      window.webContents.sendInputEvent({ type: "char", keyCode: keyCode === "Return" ? "\r" : keyCode, modifiers });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await delay(60);
  };
  const typeText = async (text) => {
    for (const char of text) {
      await window.webContents.insertText(char);
      await delay(15);
    }
    await delay(80);
  };
  const keydown = (key, extra = {}) =>
    evaluate(
      `${editor}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(extra)} }))`,
    );
  const caret = () =>
    evaluate(`(() => {
      const s = getSelection(); const r = document.createRange(); r.selectNodeContents(${editor}); r.setEnd(s.focusNode, s.focusOffset);
      const copy = r.cloneContents();
      copy.querySelectorAll('[data-text]').forEach(chip => chip.replaceWith(chip.dataset.text));
      copy.querySelectorAll('br').forEach(br => br.replaceWith('\\n'));
      return copy.textContent.replace(/\u200B/g, '').length;
    })()`);
  const caretTo = (where) =>
    evaluate(`(() => { const field = ${editor}; getSelection().collapse(field, ${where === "start" ? 0 : "field.childNodes.length - 1"}); })()`).then(() =>
      delay(60),
    );
  const openChat = async (title) => {
    const row = `[...document.querySelectorAll('aside [data-row]')].find(row => row.textContent.includes(${JSON.stringify(title)}))`;
    await waitFor(`!!(${row})`, `the ${title} row`);
    await evaluate(`(${row}).click()`);
    await waitFor(`document.querySelector('[aria-label="Conversation"]')?.textContent.includes(${JSON.stringify(title)})`, `${title} open`);
    await waitFor(`!!${editor}`, "the prompt editor");
    await evaluate(`${editor}.focus()`);
  };
  const tile = (name) => `document.querySelector('[data-promptbar] [aria-label="Remove ${name}"]')`;
  const sendNow = async () => {
    const count = await evaluate("window.calls.length");
    await keydown("Enter");
    await waitFor(`window.calls.length === ${count + 1}`, "the send");
    await draftIs("");
    return evaluate("window.calls.at(-1)");
  };
  const assertAligned = async (scope, label) => {
    const boxes = await evaluate(`(() => {
      const scope = ${scope};
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, height: r.height, centre: r.top + r.height / 2 }; };
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('[data-chip]') || !n.nodeValue.trim() ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT });
      const text = walker.nextNode(); const range = document.createRange(); range.selectNodeContents(text);
      return { skill: box(scope.querySelector('[data-chip="skill"]')), file: box(scope.querySelector('[data-chip="file"]')), text: box(range) };
    })()`);
    assert.ok(Math.abs(boxes.skill.top - boxes.file.top) <= 0.5, `${label}: chips share a top ${JSON.stringify(boxes)}`);
    assert.ok(Math.abs(boxes.skill.height - boxes.file.height) <= 0.5, `${label}: chips share a height ${JSON.stringify(boxes)}`);
    for (const kind of ["skill", "file"])
      assert.ok(Math.abs(boxes[kind].centre - boxes.text.centre) <= 1, `${label}: the ${kind} chip is centred on the text line ${JSON.stringify(boxes)}`);
  };
  const screenshot = screenshotOf(window, { invalidate: true, warm: true });
  try {
    await window.loadURL(process.argv[2]);
    window.webContents.focus();
    // Linux CI exceed the interaction budget; wait for startup separately without relaxing later assertions.
    await waitFor(`!!${editor}`, "the initial app render", 30000);
    await openChat("Chips chat");
    assert.equal(await evaluate(`${editor}.getAttribute('aria-label')`), "Prompt");
    assert.equal(await evaluate(`${editor}.getAttribute('contenteditable')`), "true");
    const longDraft = Array.from({ length: 24 }, (_, index) => `Line ${index + 1}: continuing this draft`).join("\n");
    await evaluate(`${editor}.value = ${JSON.stringify(longDraft)}`);
    await draftIs(longDraft);
    await caretTo("start");
    await openChat("Other chat");
    await evaluate(`${editor}.value = ${JSON.stringify(longDraft)}`);
    await draftIs(longDraft);
    await caretTo("start");
    await openChat("Chips chat");
    await draftIs(longDraft);
    assert.equal(await caret(), longDraft.length, "returning to a Chat places the caret after its draft");
    assert.ok(
      await evaluate(`${editor}.scrollTop > 0 && ${editor}.scrollHeight - ${editor}.clientHeight - ${editor}.scrollTop < 2`),
      "the last draft line is visible",
    );
    await typeText(" continued");
    await draftIs(longDraft + " continued");
    await openChat("Other chat");
    assert.equal(await caret(), longDraft.length, "the other Chat also restores its draft end");
    await evaluate(`${editor}.value = ''`);
    await draftIs("");
    await openChat("Chips chat");
    await draftIs(longDraft + " continued");
    await delay(120);
    assert.equal(await caret(), (longDraft + " continued").length, "returning from an empty composer restores the draft end");
    assert.ok(
      await evaluate(`${editor}.scrollHeight - ${editor}.clientHeight - ${editor}.scrollTop < 2`),
      "the expanded composer still shows the last line after layout settles",
    );
    await evaluate(`${editor}.value = ''`);
    await draftIs("");
    console.log("PASS: switching Chats restores the caret and scroll to the end of a long draft");
    await evaluate(`${editor}.focus()`);

    await typeText("use /tl");
    await draftIs("use /tl");
    await waitFor(`document.querySelector('[aria-label="Commands and skills"]')?.textContent.includes('/tldr')`, "the skill menu");
    await keydown("Enter");
    await draftIs("use /tldr ");
    assert.deepEqual(await chips("skill"), ["Tldr"]);
    assert.equal(
      await evaluate(`${editor}.querySelector('[data-chip="skill"]').getAttribute('aria-description')`),
      "Rewrite for a skimming reader",
      "hover shows the description",
    );
    assert.equal(await evaluate(`${editor}.querySelector('[data-chip][data-text]').getAttribute('contenteditable')`), "false", "a chip is atomic");
    assert.equal(await caret(), "use /tldr ".length, "the caret lands after the pick");
    console.log("PASS: typing and a / pick make one skill chip");

    await typeText("@my");
    await waitFor(`document.querySelector('[aria-label="Project files and Chats"]')?.textContent.includes('my app.ts')`, "the file menu");
    await keydown("Enter");
    await draftIs('use /tldr @"src/my app.ts" ');
    assert.deepEqual(await chips("file"), ["my app.ts"]);
    assert.equal(await evaluate(`${editor}.querySelector('[data-chip="file"]').title`), "src/my app.ts");
    await delay(150);
    assert.equal(await evaluate(`!!${tile("my app.ts")}`), false, "a chip's file has no tile");
    await assertAligned(editor, "composer");
    assert.equal(await evaluate(`!!${editor}.querySelector('[data-chip="skill"] svg')`), true, "a skill chip has its icon");
    await screenshot("composer-chips");
    console.log("PASS: an @ pick makes a file chip, writes the mention and attaches the file once");

    await press("Backspace");
    await draftIs('use /tldr @"src/my app.ts"');
    await press("Backspace");
    await draftIs("use /tldr ");
    assert.deepEqual(await chips("file"), []);
    await press("z", ["meta"]);
    await draftIs('use /tldr @"src/my app.ts"');
    assert.deepEqual(await chips("file"), ["my app.ts"]);
    await press("z", ["meta", "shift"]);
    await draftIs("use /tldr ");
    await press("z", ["meta"]);
    await draftIs('use /tldr @"src/my app.ts"');
    await press("Left");
    assert.equal(await caret(), "use /tldr ".length, "Left steps over the whole chip");
    await press("Right");
    assert.equal(await caret(), 'use /tldr @"src/my app.ts"'.length);
    console.log("PASS: Backspace removes a chip and its attachment, ⌘Z and ⌘⇧Z undo and redo it, arrows step over it");

    await evaluate(
      `(() => { const data = new DataTransfer(); data.setData('text/html', '<b>hi</b>'); ${editor}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); })()`,
    );
    await draftIs('use /tldr @"src/my app.ts"hi');
    await evaluate(
      `(() => { const data = new DataTransfer(); data.setData('text/plain', ' and\\r\\nmore'); data.setData('text/html', '<i>ignored</i>'); ${editor}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); })()`,
    );
    await draftIs('use /tldr @"src/my app.ts"hi and\nmore');
    await press("z", ["meta"]);
    await draftIs('use /tldr @"src/my app.ts"hi');
    console.log("PASS: paste inserts plain text, one undo step each");

    const copied = await evaluate(`(() => {
      const range = document.createRange(); range.selectNodeContents(${editor});
      getSelection().removeAllRanges(); getSelection().addRange(range);
      const data = new DataTransfer();
      ${editor}.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
      return data.getData('text/plain');
    })()`);
    assert.equal(copied, 'use /tldr @"src/my app.ts"hi');
    await caretTo("end");

    window.webContents.debugger.attach("1.3");
    await window.webContents.debugger.sendCommand("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
    await delay(100);
    await evaluate(`${editor}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))`);
    await window.webContents.debugger.sendCommand("Input.insertText", { text: "日本" });
    await draftIs('use /tldr @"src/my app.ts"hi日本');
    window.webContents.debugger.detach();
    await evaluate(`(() => {
      const field = ${editor};
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      field.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'にほん' }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
    })()`);
    await draftIs('use /tldr @"src/my app.ts"hi日本日本');
    await delay(150);
    assert.equal(await draft(), 'use /tldr @"src/my app.ts"hi日本日本', "each composition lands once");
    assert.equal(await evaluate("window.calls.length"), 0, "Enter during a composition doesn't send");
    assert.deepEqual(await chips("skill"), ["Tldr"]);
    assert.deepEqual(await chips("file"), ["my app.ts"]);
    console.log("PASS: IME compositions commit once, and Enter while composing doesn't send");

    await press("Return", ["shift"]);
    await typeText("x");
    await draftIs('use /tldr @"src/my app.ts"hi日本日本\nx');
    assert.equal(await evaluate("window.calls.length"), 0);
    await keydown("ArrowUp");
    assert.equal(await draft(), 'use /tldr @"src/my app.ts"hi日本日本\nx', "Up on the second line stays in the draft");

    await keydown("Enter");
    await waitFor("window.calls.length === 1", "the send");
    const sent = await evaluate("window.calls[0]");
    assert.equal(sent.body, 'use /tldr @"src/my app.ts"hi日本日本\nx');
    assert.deepEqual(sent.files, ["/fixture/src/my app.ts"]);
    await draftIs("");
    await waitFor(`!!document.querySelector('article [data-chip="file"]')`, "the sent file chip");
    assert.equal(await evaluate(`document.querySelector('article [data-chip="file"] .truncate').textContent`), "my app.ts");
    assert.equal(await evaluate(`!!document.querySelector('article [data-chip="skill"]')`), true);
    await assertAligned(`[...document.querySelectorAll('article')].find(a => a.querySelector('[data-chip="file"]'))`, "sent message");
    console.log("PASS: Enter sends the exact text with the file attached, and the sent message shows the chips");

    await evaluate(`${editor}.focus()`);
    await keydown("ArrowUp");
    await draftIs('use /tldr @"src/my app.ts"hi日本日本\nx');
    await waitFor(`${editor}.querySelectorAll('[data-chip="file"]').length === 1`, "recalled chips");
    await keydown("ArrowDown");
    await keydown("ArrowDown");
    await draftIs("");
    console.log("PASS: Up on the first line recalls history, Down restores the draft");

    await evaluate(`${editor}.value = 'fix @src/model.ts'`);
    await draftIs("fix @src/model.ts");
    await waitFor(`${editor}.querySelector('[data-chip="file"] .truncate')?.textContent === 'model.ts'`, "the restored mention's chip");
    assert.ok(await evaluate(`window.searches.some(s => s.query === 'src/model.ts' && s.root === '/fixture')`), "looked up in the Project");
    assert.equal(await evaluate(`!!${tile("model.ts")}`), false);
    await evaluate(`${editor}.value = 'fix @src/missing.ts now'`);
    await delay(400);
    assert.deepEqual(await chips("file"), []);
    console.log("PASS: a restored draft's mention becomes a chip after the search; an unknown path stays text");

    await evaluate(`${editor}.value = ''`);
    await typeText("/tldr a");
    await draftIs("/tldr a");
    await waitFor(`${editor}.querySelectorAll('[data-chip="skill"]').length === 1`, "a typed skill is a chip");
    await caretTo("start");
    await typeText("go ");
    await draftIs("go /tldr a");
    await caretTo("end");
    await press("Backspace");
    await press("Backspace");
    await draftIs("go /tldr");
    await press("Backspace");
    await draftIs("go ");
    console.log("PASS: typing before a chip and Backspace into one keep the text exact");

    await evaluate(`${editor}.value = ''`);
    await draftIs("");
    await evaluate(`(async () => {
      const blob = await new Promise(resolve => Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).toBlob(resolve, 'image/png'));
      const data = new DataTransfer();
      data.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
      ${editor}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    })()`);
    await draftIs("[Image #1] ");
    await waitFor(`${editor}.querySelectorAll('[data-chip="image"]').length === 1`, "the pasted image's chip");
    await evaluate(`(() => {
      window.imageChip = ${editor}.querySelector('[data-chip="image"]');
      window.imageChipRemovals = 0;
      window.imageChipWatch = new MutationObserver(list => { for (const m of list) for (const n of m.removedNodes) if (n.contains(window.imageChip)) window.imageChipRemovals++; });
      window.imageChipWatch.observe(${editor}, { childList: true, subtree: true });
    })()`);
    await typeText("ajsd");
    await draftIs("[Image #1] ajsd");
    await caretTo("start");
    await typeText("x ");
    await draftIs("x [Image #1] ajsd");
    assert.equal(await evaluate("window.imageChipRemovals"), 0, "typing never takes the image chip out of the field");
    assert.equal(
      await evaluate(`${editor}.querySelector('[data-chip="image"]') === window.imageChip && window.imageChip.isConnected`),
      true,
      "the same chip element",
    );
    await evaluate("window.imageChipWatch.disconnect()");
    await evaluate(`${editor}.value = ''`);
    await draftIs("");
    await waitFor(`!${tile("shot.png")}`, "the image leaves with its chip");
    console.log("PASS: typing around an image chip keeps its element in place (no hover flash)");

    await evaluate(`${editor}.value = 'see @src/model.ts'`);
    await waitFor(`${editor}.querySelectorAll('[data-chip="file"]').length === 1`, "the model.ts chip");
    await delay(150);
    await caretTo("end");
    await press("Backspace");
    await draftIs("see ");
    await typeText("nothing attached");
    assert.deepEqual((await sendNow()).files, [], "a deleted chip's file isn't sent");

    await evaluate(
      `(() => { const dt = new DataTransfer(); dt.items.add(new File(['note'], 'note.txt', { type: 'text/plain' })); const input = document.querySelector('input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
    await waitFor(`!!${tile("note.txt")}`, "the + file's tile");
    await evaluate(`${editor}.value = 'check @src/model.ts please'`);
    await waitFor(`${editor}.querySelectorAll('[data-chip="file"]').length === 1`, "the model.ts chip");
    await delay(150);
    assert.equal(await evaluate(`!!${tile("model.ts")}`), false);
    await evaluate(`${tile("note.txt")}.click()`);
    await waitFor(`!${tile("note.txt")}`, "the + file's tile removed");
    await evaluate(`${editor}.focus()`);
    let later = await sendNow();
    assert.deepEqual(later.files, ["/fixture/src/model.ts"], "the chip's file goes with the message");
    await waitFor(`[...document.querySelectorAll('article [data-chip="file"] .truncate')].some(chip => chip.textContent === 'model.ts')`, "the sent chip");
    console.log("PASS: a deleted chip detaches its file; a + file keeps its tile and removing it leaves the chip's file");

    await evaluate(`${editor}.value = 'alpha @src/model.ts please'`);
    await waitFor(`${editor}.querySelectorAll('[data-chip="file"]').length === 1`, "chip in Chips chat");
    await delay(150);
    await openChat("Other chat");
    await draftIs("");
    await typeText("beta draft");
    await openChat("Chips chat");
    await draftIs("alpha @src/model.ts please");
    await openChat("Other chat");
    await draftIs("beta draft");
    await press("z", ["meta"]);
    await delay(100);
    assert.equal(await evaluate(`${editor}.value`), "beta draft", "⌘Z in another Chat doesn't bring back this Chat's draft");
    await evaluate(`${editor}.value = 'beta @src/model.ts please'`);
    await waitFor(`${editor}.querySelectorAll('[data-chip="file"]').length === 1`, "chip in Other chat");
    await delay(150);
    later = await sendNow();
    assert.equal(later.sessionId, 5);
    assert.deepEqual(later.files, ["/fixture/src/model.ts"], "the same file mentioned in the next Chat is sent");
    await openChat("Chips chat");
    await draftIs("alpha @src/model.ts please");
    later = await sendNow();
    assert.equal(later.sessionId, 3);
    assert.deepEqual(later.files, ["/fixture/src/model.ts"], "and in the first Chat after switching back");
    await waitFor(
      `[...document.querySelectorAll('article')].some(a => a.textContent.includes('alpha') && a.querySelector('[data-chip="file"]'))`,
      "the sent chip",
    );
    console.log("PASS: each Chat sends its chips' files after switching, and undo stays in its Chat");

    // A trailing empty line has no collapsed Range rect in Chromium. Check its actual line box before typing
    const visibleLine = async (index, label) => {
      const geometry = await evaluate(`(() => {
        const field = ${editor};
        const line = field.querySelectorAll('br')[${index}].getBoundingClientRect();
        const top = field.getBoundingClientRect().top + field.clientTop;
        return { top: line.top, bottom: line.bottom, height: line.height, viewportTop: top,
          viewportBottom: top + field.clientHeight, scrollTop: field.scrollTop, maxScroll: field.scrollHeight - field.clientHeight };
      })()`);
      assert.ok(geometry.height > 0, `${label}: measurable line`);
      assert.ok(geometry.top >= geometry.viewportTop - 1 && geometry.bottom <= geometry.viewportBottom + 1, `${label}: ${JSON.stringify(geometry)}`);
      return geometry;
    };
    const sendsBeforeScrolling = await evaluate("window.calls.length");
    for (const seed of ["line", "wrapped words ".repeat(40), "use /tldr"]) {
      await evaluate(`${editor}.value = ''`);
      await draftIs("");
      await evaluate(`${editor}.value = ${JSON.stringify(seed)}`);
      await draftIs(seed);
      if (seed.includes("/tldr")) await waitFor(`${editor}.querySelectorAll('[data-chip="skill"]').length === 1`, "scrolling with a skill chip");
      for (let count = 1; count <= 9; count++) {
        await press("Return", ["shift"]);
        const expected = seed + "\n".repeat(count);
        await draftIs(expected);
        assert.equal(await caret(), expected.length, "caret follows each empty line");
        await visibleLine(count, `newline ${count} after ${seed.slice(0, 16)}`);
      }
      assert.ok(await evaluate(`${editor}.scrollHeight > ${editor}.clientHeight`), "the field reached its height cap");
      await screenshot(seed.includes("/tldr") ? "composer-empty-line-chip" : seed === "line" ? "composer-empty-line-text" : "composer-empty-line-wrapped");
      await visibleLine(9, "empty line after optional screenshot");
    }

    const interior = "top" + "\n".repeat(10) + "later line\n".repeat(20);
    await evaluate(`${editor}.value = ''`);
    await draftIs("");
    await evaluate(`${editor}.value = ${JSON.stringify(interior)}`);
    await draftIs(interior);
    await evaluate(`(() => { const field = ${editor}; field.scrollTop = 0; getSelection().collapse(field, 8); })()`);
    assert.ok(
      await evaluate(`${editor}.querySelectorAll('br')[7].getBoundingClientRect().top > ${editor}.getBoundingClientRect().bottom`),
      "the interior caret starts below the viewport",
    );
    await press("Return", ["shift"]);
    const inserted = "top" + "\n".repeat(11) + "later line\n".repeat(20);
    await draftIs(inserted);
    assert.equal(await caret(), "top".length + 8);
    const middle = await visibleLine(8, "interior newline");
    assert.ok(middle.scrollTop > 0 && middle.scrollTop < middle.maxScroll, "an interior edit scrolls down without jumping to the end");
    await press("z", ["meta"]);
    await draftIs(interior);
    assert.equal(await caret(), "top".length + 7);
    await visibleLine(7, "undo on an empty line");
    await press("z", ["meta", "shift"]);
    await draftIs(inserted);
    assert.equal(await caret(), "top".length + 8);
    await visibleLine(8, "redo on an empty line");
    await evaluate(`(() => { const field = ${editor}; field.scrollTop = field.scrollHeight; getSelection().collapse(field, 2); })()`);
    await press("Return", ["shift"]);
    await draftIs("top" + "\n".repeat(12) + "later line\n".repeat(20));
    assert.equal(await caret(), "top".length + 2);
    await visibleLine(2, "empty line scrolled upward");
    assert.equal(await evaluate("window.calls.length"), sendsBeforeScrolling, "newlines and undo never send");
    console.log("PASS: capped composer reveals every empty line after text, wraps and chips, including interior edits and undo/redo");

    await sendNow();
    await typeText("run it on @San");
    await waitFor(
      `[...document.querySelectorAll('[aria-label="Project files and Chats"] button')].some(row => row.textContent.includes('Santo') && row.querySelector('[data-mention-icon="computer"]'))`,
      "the computer row with its icon",
    );
    assert.equal(
      await evaluate(`document.querySelectorAll('[aria-label="Project files and Chats"] [data-skill-group]').length`),
      0,
      "the @ menu has no headings",
    );
    await screenshot("composer-computer-menu");
    await keydown("Enter");
    await draftIs("run it on @computer:Santo ");
    assert.deepEqual(await chips("computer"), ["Santo"]);
    await screenshot("composer-computer-chip");
    const sentComputer = await sendNow();
    assert.equal(sentComputer.body, "run it on @computer:Santo");
    await waitFor(
      `[...document.querySelectorAll('[aria-label="Conversation"] [data-chip="computer"]')].some(chip => chip.textContent.includes('Santo'))`,
      "the sent computer chip",
    );
    console.log("PASS: an @ pick of a computer makes a computer chip and sends @computer:Name");

    await typeText("send to my @computer:Arketa");
    await draftIs("send to my @computer:Arketa");
    assert.deepEqual(await chips("computer"), [], "a computer name still being typed stays text");
    await typeText(" computer");
    await draftIs("send to my @computer:Arketa computer");
    assert.deepEqual(await chips("computer"), ["Arketa"], "a typed computer this window doesn't know is a chip, as it reads once sent");
    await screenshot("composer-unpaired-computer-chip");
    const sentUnpaired = await sendNow();
    assert.equal(sentUnpaired.body, "send to my @computer:Arketa computer");
    await waitFor(
      `[...document.querySelectorAll('[aria-label="Conversation"] [data-chip="computer"]')].some(chip => chip.textContent.includes('Arketa'))`,
      "the sent unpaired computer chip",
    );
    console.log("PASS: a typed @computer:Name for a computer this window doesn't list is a chip in the draft and once sent");

    // A recalled prompt that starts with a chip and wraps: Down from before the chip moves to the next row.
    await evaluate(`${editor}.value = ${JSON.stringify(`@src/model.ts ${"wrapped words ".repeat(60).trim()}`)}`);
    await waitFor(`!!${editor}.querySelector('[data-chip="file"]')`, "the wrapped draft's chip");
    const sentWrapped = await sendNow();
    await keydown("ArrowUp");
    await draftIs(sentWrapped.body);
    await waitFor(`!!${editor}.querySelector('[data-chip="file"]') && ${editor}.getBoundingClientRect().height > 60`, "the recalled wrapped prompt");
    await evaluate(
      `(() => { const field = ${editor}; const host = field.querySelector('[data-chip="file"]').closest('[data-text]'); getSelection().collapse(field, [...field.childNodes].indexOf(host)); })()`,
    );
    await delay(60);
    await keydown("ArrowDown");
    await delay(150);
    assert.equal(await draft(), sentWrapped.body, "Down before a chip on the top row stays in the prompt");
    await caretTo("end");
    await keydown("ArrowDown");
    await draftIs("");
    console.log("PASS: Down from before a chip in a wrapped recalled prompt moves the caret, and recalls only from the bottom row");

    await evaluate(`(() => {
      const settings = JSON.parse(localStorage.getItem('milagre-settings'));
      localStorage.setItem('milagre-settings', JSON.stringify({ ...settings, appearance: { ...settings.appearance, composer: 'compact' } }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'milagre-settings' }));
    })()`);
    const compact = `document.querySelector('.promptbar-surface').hasAttribute('data-compact')`;
    const oneRow = `(() => { const field = ${editor}.getBoundingClientRect(); const send = document.querySelector('[data-composer-submit]').getBoundingClientRect(); return field.top < send.bottom && send.top < field.bottom; })()`;
    await waitFor(compact, "the compact composer");
    assert.equal(await evaluate(oneRow), true, "the compact prompt shares a row with Send");
    await typeText("short");
    await draftIs("short");
    assert.equal(await evaluate(compact), true, "a one-line draft keeps the compact row");
    await evaluate(`${editor}.value = ${JSON.stringify("words that wrap ".repeat(30).trim())}`);
    await waitFor(`!(${compact})`, "the composer opening once the prompt wraps");
    assert.equal(await evaluate(oneRow), false, "the opened composer puts the prompt above its controls");
    await evaluate(`${editor}.value = "short"`);
    await draftIs("short");
    await delay(150);
    assert.equal(await evaluate(compact), false, "a draft that fits again keeps the composer open");
    await evaluate(`${editor}.value = ""`);
    await waitFor(compact, "the composer closing when the draft is empty");
    await screenshot("composer-compact");
    console.log("PASS: the compact composer stays on one row until the prompt wraps, then stays open until the draft is empty");

    assert.deepEqual(errors, []);
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors);
    console.error(
      "sidebar:",
      await evaluate(
        `JSON.stringify({ width: innerWidth, rows: [...document.querySelectorAll('[data-row]')].map((row) => row.textContent.trim()).slice(0, 12), aside: document.querySelector('aside')?.innerText.slice(0, 600) ?? null, body: document.body.innerText.slice(0, 600) })`,
      ).catch((failure) => String(failure)),
    );
    console.error(await evaluate(`({ value: ${editor}?.value, html: ${editor}?.innerHTML })`).catch(() => null));
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "composer-chips-fixture",
    module: "/__composer-chips.tsx",
    route: "/__composer-chips",
    fixture,
    vite: { configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"), cacheDir: path.resolve(__dirname, "../node_modules/.vite-composer-chips") },
  });
}
runCheck(browserChecks, main, { exitApp: true });
