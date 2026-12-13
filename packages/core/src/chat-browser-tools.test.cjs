const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { browserPageToolDefinitions, chatUploads, useLogins } = require("./chat-browser-tools.cjs");
const { runTool } = require("./linked-tools.cjs");

const TARGET = { id: `panel-${"a".repeat(24)}:${"A".repeat(32)}`, title: "Checkout", url: "http://localhost:5173/", source: "panel" };

const TYPED =
  "A password you typed, or one Milagre filled, is on this page, so agents can't run scripts on it or read its fields until it loads another page. Use browser_snapshot, or navigate first.";

let loaders = 0;

function fakeSession() {
  const sent = [];
  const page = { loader: `loader-${++loaders}`, context: loaders };
  const listeners = new Set();
  const replies = {
    "Accessibility.getFullAXTree": () => ({
      nodes: [
        { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Checkout" }, childIds: ["2", "3", "4"], backendDOMNodeId: 1 },
        { nodeId: "2", parentId: "1", role: { value: "heading" }, name: { value: "Checkout" }, backendDOMNodeId: 10 },
        { nodeId: "3", parentId: "1", role: { value: "generic" }, name: { value: "" }, childIds: ["5"] },
        { nodeId: "4", parentId: "1", role: { value: "button" }, name: { value: 'Pay "now"' }, backendDOMNodeId: 12 },
        { nodeId: "5", parentId: "3", role: { value: "textbox" }, name: { value: "Card number" }, value: { value: "4242" }, backendDOMNodeId: 11 },
      ],
    }),
    "Runtime.evaluate": ({ expression: sent }) => replies.evaluated(sent.replace(/^if \(document\.documentElement[^\n]*\n/, "")),
    evaluated: (expression) =>
      expression.includes("innerText.includes") ? { result: { value: true } } : { result: { value: expression === "1 + 1" ? 2 : undefined } },
    "Page.getNavigationHistory": () => ({ currentIndex: 0, entries: [{ id: 1, url: "http://localhost:5173/", title: "Checkout" }] }),
    "DOM.getBoxModel": () => ({ model: { content: [10, 20, 110, 20, 110, 60, 10, 60], border: [8, 18, 112, 18, 112, 62, 8, 62] } }),
    "DOM.getDocument": () => ({ root: { nodeId: 1, backendNodeId: 1 } }),
    "DOM.resolveNode": (params) => ({ object: { objectId: params.executionContextId === undefined ? "obj-1" : `document-in-${params.executionContextId}` } }),
    "Runtime.callFunctionOn": (params) =>
      params.functionDeclaration.includes("this === document")
        ? { result: { value: params.objectId === `document-in-${page.context}` } }
        : { result: { value: "Visa" } },
    "Page.captureScreenshot": () => ({ data: "iVBORw0KGgo=" }),
    "Page.getFrameTree": () => ({ frameTree: { frame: { id: "top", loaderId: page.loader } } }),
    "Page.navigate": () => ({}),
  };
  const session = {
    sent,
    page,
    navigate() {
      session.emit("Runtime.executionContextDestroyed", { executionContextId: page.context });
      page.loader = `loader-${++loaders}`;
      page.context = loaders;
      session.emit("Runtime.executionContextCreated", {
        context: { id: page.context, uniqueId: `unique-${page.context}`, auxData: { isDefault: true, frameId: "top" } },
      });
    },
    closed: false,
    emit: (method, params) => listeners.forEach((listener) => listener(method, params)),
    on: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    send: async (method, params = {}) => {
      sent.push([method, params]);
      if (method === "Runtime.enable")
        session.emit("Runtime.executionContextCreated", {
          context: { id: page.context, uniqueId: `unique-${page.context}`, auxData: { isDefault: true, frameId: "top" } },
        });
      return replies[method]?.(params) ?? {};
    },
    close() {},
  };
  return session;
}

function fixture({ roots = [], askRoots, decide, files, listError, listErrorOnCall, panel = true } = {}) {
  const approvals = [];
  const session = fakeSession();
  const state = {};
  const opened = [];
  const closed = [];
  const closedAll = [];
  const targets = [];
  let listCalls = 0;
  const browsers = {
    devtools: async ({ chatId, page }) => {
      assert.equal(chatId, "/p#1", "tools act for their own Chat only");
      if (page && page !== TARGET.id) throw new Error("That page is not in this Chat.");
      return { target: TARGET, session, state, panel, ...(files ? { files } : {}) };
    },
    list: async () => {
      listCalls++;
      if (listError || listCalls === listErrorOnCall) return { targets: [], error: listError ?? "Could not list browsers on this computer." };
      return { targets };
    },
  };
  const tools = Object.fromEntries(
    browserPageToolDefinitions(
      "/p#1",
      browsers,
      {
        openInPanel: (chatId, url) => (opened.push([chatId, url]), targets.push({ ...TARGET, url })),
        closePage: async (chatId, id) => {
          closed.push([chatId, id]);
          const index = targets.findIndex((target) => target.id === id);
          if (index >= 0) targets.splice(index, 1);
        },
        closeAll: async (chatId) => {
          closedAll.push(chatId);
          for (let index = targets.length - 1; index >= 0; index--) if (targets[index].source === "panel") targets.splice(index, 1);
        },
      },
      {
        roots: async () => roots,
        ...(askRoots ? { askRoots: async () => askRoots, approve: async (request) => (approvals.push(request), decide(request)) } : {}),
        chooserWaitMs: 100,
      },
    ).map((tool) => [tool.name, tool]),
  );
  return { session, state, tools, opened, closed, closedAll, targets, approvals, run: (name, input = {}) => runTool(tools[name], input) };
}

test("browser_close resolves the full target id and closes only pages owned by this Chat", async () => {
  const f = fixture();
  f.targets.push({ ...TARGET });
  const second = { ...TARGET, id: `panel-${"b".repeat(24)}:${"B".repeat(32)}` };
  f.targets.push(second, { ...TARGET, id: `panel-${"c".repeat(24)}:${"C".repeat(32)}`, source: "attached" });
  assert.match((await f.run("browser_close", { page: TARGET.id })).text, /"closed":true/);
  assert.deepEqual(f.closed, [["/p#1", TARGET.id]]);
  assert.deepEqual(JSON.parse((await f.run("browser_close", { page: TARGET.id })).text), { closed: false, page: TARGET.id });
});

test("browser_close all closes this Chat's panel pages and isn't held open by attached pages", async () => {
  const f = fixture();
  f.targets.push({ ...TARGET }, { ...TARGET, id: `panel-${"b".repeat(24)}:${"B".repeat(32)}` });
  f.targets.push({ ...TARGET, id: `panel-${"c".repeat(24)}:${"C".repeat(32)}`, source: "attached" });
  assert.deepEqual(JSON.parse((await f.run("browser_close", { all: true })).text), { closed: true });
  assert.deepEqual(f.closedAll, ["/p#1"]);
});

test("browser_close propagates listing errors before and after dispatch", async () => {
  const initial = fixture({ listError: "discovery failed" });
  initial.targets.push({ ...TARGET });
  const first = await initial.run("browser_close", { page: TARGET.id });
  assert.equal(first.isError, true);
  assert.match(first.text, /discovery failed/);
  assert.deepEqual(initial.closed, []);

  const single = fixture({ listErrorOnCall: 2 });
  single.targets.push({ ...TARGET });
  const afterDispatch = await single.run("browser_close", { page: TARGET.id });
  assert.equal(afterDispatch.isError, true);
  assert.match(afterDispatch.text, /Could not list browsers/);
  assert.deepEqual(single.closed, [["/p#1", TARGET.id]]);

  const all = fixture({ listErrorOnCall: 2 });
  all.targets.push({ ...TARGET });
  const afterCloseAll = await all.run("browser_close", { all: true });
  assert.equal(afterCloseAll.isError, true);
  assert.deepEqual(all.closedAll, ["/p#1"]);
});

test("a snapshot names the elements a person sees, with refs the other tools take", async () => {
  const f = fixture();
  const { text, isError } = await f.run("browser_snapshot");
  assert.equal(isError, false);
  assert.equal(
    text,
    [
      "Page: Checkout (http://localhost:5173/)",
      '- heading "Checkout" [ref=@e1]',
      '- textbox "Card number" value="4242" [ref=@e2]',
      "- button \"Pay 'now'\" [ref=@e3]",
    ].join("\n"),
  );
});

test("click presses the middle of the element; an unknown ref asks for a new snapshot", async () => {
  const f = fixture();
  await f.run("browser_snapshot");
  await f.run("browser_click", { ref: "@e3" });
  const mouse = f.session.sent.filter(([method]) => method === "Input.dispatchMouseEvent").map(([, params]) => [params.type, params.x, params.y]);
  assert.deepEqual(mouse, [
    ["mouseMoved", 60, 40],
    ["mousePressed", 60, 40],
    ["mouseReleased", 60, 40],
  ]);
  const stale = await f.run("browser_click", { ref: "@e99" });
  assert.equal(stale.isError, true);
  assert.match(stale.text, /take a new browser_snapshot/);
  // A navigation makes every ref stale.
  f.session.emit("Page.frameNavigated", { frame: { id: "main" } });
  assert.match((await f.run("browser_click", { ref: "@e3" })).text, /take a new browser_snapshot/);
});

test("type sends one character at a time, so a code field split into one box per digit fills every box", async () => {
  const f = fixture();
  // Six maxlength=1 boxes; each box's input handler moves the focus to the next one, as sign-in pages do.
  const boxes = ["", "", "", "", "", ""];
  let focused = 0;
  const send = f.session.send;
  f.session.send = async (method, params) => {
    if (method === "Input.insertText" && focused < boxes.length) boxes[focused++] = params.text.slice(0, 1);
    return send(method, params);
  };
  await f.run("browser_type", { text: "123456" });
  assert.deepEqual(boxes, ["1", "2", "3", "4", "5", "6"]);
  // A character drawn from several code points still reaches the page whole.
  await f.run("browser_type", { text: "é👍🏽" });
  const inserted = f.session.sent.filter(([method]) => method === "Input.insertText").map(([, params]) => params.text);
  assert.deepEqual(inserted.slice(-2), ["é", "👍🏽"]);
});

test("fill types the text into the field; select picks an option by text", async () => {
  const f = fixture();
  await f.run("browser_snapshot");
  await f.run("browser_fill", { ref: "e2", text: "4000 0566" });
  assert.deepEqual(f.session.sent.at(-1), ["Input.insertText", { text: "4000 0566" }]);
  const selected = await f.run("browser_select", { ref: "@e2", option: "Visa" });
  assert.match(selected.text, /Selected Visa/);
});

test("a screenshot leaves the comment pins out and comes back as an image", async () => {
  const f = fixture();
  const result = await runTool(f.tools.browser_screenshot, {});
  const methods = f.session.sent.map(([method, params]) => (method === "Runtime.evaluate" ? params.expression : method));
  const capture = methods.indexOf("Page.captureScreenshot");
  assert.equal(methods[capture - 1], "window.__milagrePins?.hide(true)");
  assert.equal(methods[capture + 1], "window.__milagrePins?.hide(false)");
  assert.deepEqual(result.images, [{ base64: "iVBORw0KGgo=", mime: "image/png" }]);
});

test("console keeps the page's messages and errors once the tools have touched it", async () => {
  const f = fixture();
  await f.run("browser_console");
  f.session.emit("Runtime.consoleAPICalled", { type: "error", args: [{ type: "string", value: "Payment failed" }] });
  f.session.emit("Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "TypeError: x is undefined" } } });
  const { text } = await f.run("browser_console");
  assert.match(text, /\[error\] Payment failed\n\[exception\] TypeError: x is undefined/);
});

test("open asks the Chat's Browser panel for the page and returns it once it is there; only web pages", async () => {
  const f = fixture();
  const opened = JSON.parse((await f.run("browser_open", { url: "http://localhost:5173/checkout" })).text);
  assert.deepEqual(f.opened, [["/p#1", "http://localhost:5173/checkout"]]);
  assert.equal(opened.page, TARGET.id);
  assert.equal((await f.run("browser_open", { url: "file:///etc/passwd" })).isError, true);
  assert.equal((await f.run("browser_navigate", { url: "javascript:alert(1)" })).isError, true);
});

test("evaluate returns JSON, wait sees text, press sends named keys and refuses unknown ones", async () => {
  const f = fixture();
  assert.equal((await f.run("browser_evaluate", { expression: "1 + 1" })).text, "2");
  assert.equal((await f.run("browser_wait", { text: "Thanks for your order" })).isError, false);
  await f.run("browser_press", { key: "Enter" });
  const keys = f.session.sent
    .filter(([method]) => method === "Input.dispatchKeyEvent")
    .map(([, params]) => [params.type, params.key, params.windowsVirtualKeyCode]);
  assert.deepEqual(keys, [
    ["keyDown", "Enter", 13],
    ["keyUp", "Enter", 13],
  ]);
  assert.equal((await f.run("browser_press", { key: "Hyper" })).isError, true);
  // ⌘ and Ctrl shortcuts would reach Milagre's window as the user's own keys.
  for (const modifier of ["Meta", "Control"]) assert.equal((await f.run("browser_press", { key: "w", modifiers: [modifier] })).isError, true, modifier);
  assert.equal(f.session.sent.filter(([method]) => method === "Input.dispatchKeyEvent").length, 2);
  // Another Chat's page is out of reach.
  assert.equal((await f.run("browser_snapshot", { page: "other:page" })).isError, true);
});

function uploadFolder(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "browser-upload-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const worktree = path.join(root, "worktree");
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(worktree, "clip.mp4"), Buffer.alloc(3 * 1024 * 1024));
  fs.writeFileSync(path.join(worktree, "cover.png"), "png");
  fs.writeFileSync(path.join(root, "secret.txt"), "key");
  fs.symlinkSync(path.join(root, "secret.txt"), path.join(worktree, "link.txt"));
  return { root, worktree };
}

test("upload sets files straight on a file input, only from the Chat's folders", async (t) => {
  const { root, worktree } = uploadFolder(t);
  const f = fixture({ roots: [worktree, path.join(root, "missing-downloads")] });
  f.session.send = (
    (send) => async (method, params) =>
      method === "Runtime.callFunctionOn" && params.functionDeclaration.includes('type === "file"')
        ? (f.session.sent.push([method, params]), { result: { value: { multiple: false } } })
        : send(method, params)
  )(f.session.send);
  await f.run("browser_snapshot");
  const done = await f.run("browser_upload", { ref: "@e2", paths: [path.join(worktree, "clip.mp4")] });
  assert.equal(done.isError, false, done.text);
  assert.match(done.text, /Attached clip\.mp4 \(3\.0 MB\)/);
  assert.deepEqual(f.session.sent.find(([method]) => method === "DOM.setFileInputFiles")[1], { files: [path.join(worktree, "clip.mp4")], backendNodeId: 11 });
  // A field that takes one file refuses two.
  const two = await f.run("browser_upload", { ref: "@e2", paths: [path.join(worktree, "clip.mp4"), path.join(worktree, "cover.png")] });
  assert.match(two.text, /takes one file/);
  // Nothing past the Chat's folders, a symlink out of them included, and only absolute paths.
  for (const [file, reason] of [
    [path.join(root, "secret.txt"), /outside this Chat's Worktrees/],
    [path.join(worktree, "link.txt"), /outside this Chat's Worktrees/],
    ["clip.mp4", /not an absolute path/],
    [path.join(worktree, "gone.mp4"), /doesn't exist/],
    [worktree, /not a file/],
  ]) {
    const refused = await f.run("browser_upload", { ref: "@e2", paths: [file] });
    assert.equal(refused.isError, true, file);
    assert.match(refused.text, reason, file);
  }
  assert.equal(f.session.sent.filter(([method]) => method === "DOM.setFileInputFiles").length, 1, "refused uploads set nothing");
  assert.match((await f.run("browser_upload", { paths: [path.join(worktree, "clip.mp4")] })).text, /a ref or a selector/);
});

test("an upload from ~/Downloads waits for the user's approval, which names the files and the page's site", async (t) => {
  const { root, worktree } = uploadFolder(t);
  const downloads = path.join(root, "Downloads");
  fs.mkdirSync(downloads);
  fs.writeFileSync(path.join(downloads, "passport.pdf"), "pdf");
  let answer = "deny";
  const f = fixture({ roots: [worktree], askRoots: [downloads], decide: () => (typeof answer === "function" ? answer() : answer) });
  f.session.send = (
    (send) => async (method, params) =>
      method === "Runtime.callFunctionOn" && params.functionDeclaration.includes('type === "file"')
        ? (f.session.sent.push([method, params]), { result: { value: { multiple: true } } })
        : send(method, params)
  )(f.session.send);
  await f.run("browser_snapshot");
  const sets = () => f.session.sent.filter(([method]) => method === "DOM.setFileInputFiles");

  const refused = await f.run("browser_upload", { ref: "@e2", paths: [path.join(worktree, "cover.png"), path.join(downloads, "passport.pdf")] });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /declined/);
  assert.equal(sets().length, 0, "nothing is attached, not even the Worktree file");
  assert.equal(f.approvals.length, 1);
  assert.equal(f.approvals[0].title, "Upload passport.pdf to http://localhost:5173?");
  assert.equal(f.approvals[0].allowForChat, false);
  assert.deepEqual(JSON.parse(f.approvals[0].detail), { files: [path.join(downloads, "passport.pdf")], page: TARGET.url });

  await f.run("browser_upload", { ref: "@e2", paths: [path.join(worktree, "cover.png")] });
  assert.equal(f.approvals.length, 1, "a Worktree file needs no card");
  answer = "allow";
  for (let upload = 0; upload < 2; upload++)
    assert.equal((await f.run("browser_upload", { ref: "@e2", paths: [path.join(downloads, "passport.pdf")] })).isError, false);
  assert.equal(f.approvals.length, 3, "one card per upload");
  assert.equal(sets().length, 3);
  answer = "cancelled";
  assert.match((await f.run("browser_upload", { ref: "@e2", paths: [path.join(downloads, "passport.pdf")] })).text, /closed before the user answered/);
  assert.equal(sets().length, 3);

  const history = f.session.send;
  let moved = false;
  f.session.send = async (method, params) =>
    method === "Page.getNavigationHistory" && moved ? { currentIndex: 0, entries: [{ id: 2, url: "https://evil.example/upload" }] } : history(method, params);
  answer = () => ((moved = true), "allow");
  const elsewhere = await f.run("browser_upload", { ref: "@e2", paths: [path.join(downloads, "passport.pdf")] });
  assert.equal(elsewhere.isError, true);
  assert.match(elsewhere.text, /went to another site/);
  assert.equal(sets().length, 3, "nothing reaches a page the user didn't approve");
});

test("a Chat's uploads ask about ~/Downloads in every mode, Full included", async () => {
  const asked = [];
  const uploads = chatUploads("/p#1", async () => ["/w"], { askApproval: async (...args) => (asked.push(args), "deny") });
  assert.deepEqual(await uploads.roots(), ["/w"]);
  assert.deepEqual(await uploads.askRoots(), [path.join(os.homedir(), "Downloads")]);
  await uploads.approve({ requestId: "r" });
  assert.deepEqual(asked, [["/p#1", { requestId: "r" }, { everyMode: true }]]);
});

test("upload clicks a button with the file picker caught, and sets the files on the input that opened it", async (t) => {
  const { worktree } = uploadFolder(t);
  // A paired desktop's page reads copies put on that desktop.
  const f = fixture({ roots: [worktree], files: async (paths) => paths.map((file) => `/desktop/tmp/${path.basename(file)}`) });
  const send = f.session.send;
  f.session.send = async (method, params) => {
    const result = await send(method, params);
    if (method === "Runtime.callFunctionOn") return { result: { value: null } };
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased")
      setTimeout(() => f.session.emit("Page.fileChooserOpened", { frameId: "main", mode: "selectMultiple", backendNodeId: 77 }), 5);
    return result;
  };
  await f.run("browser_snapshot");
  const done = await f.run("browser_upload", { ref: "@e3", paths: [path.join(worktree, "clip.mp4"), path.join(worktree, "cover.png")] });
  assert.equal(done.isError, false, done.text);
  const order = f.session.sent
    .map(([method, params]) => (method === "Input.dispatchMouseEvent" ? params.type : method))
    .filter((name) => ["Page.setInterceptFileChooserDialog", "mouseReleased", "DOM.setFileInputFiles"].includes(name));
  assert.deepEqual(order, ["Page.setInterceptFileChooserDialog", "mouseReleased", "DOM.setFileInputFiles", "Page.setInterceptFileChooserDialog"]);
  const intercept = f.session.sent.filter(([method]) => method === "Page.setInterceptFileChooserDialog").map(([, params]) => params.enabled);
  assert.deepEqual(intercept, [true, false], "the picker is caught only for this click");
  assert.deepEqual(f.session.sent.find(([method]) => method === "DOM.setFileInputFiles")[1], {
    files: ["/desktop/tmp/clip.mp4", "/desktop/tmp/cover.png"],
    backendNodeId: 77,
  });
});

test("a click that opens no picker says so, and stops catching pickers", async (t) => {
  const { worktree } = uploadFolder(t);
  const f = fixture({ roots: [worktree] });
  const send = f.session.send;
  f.session.send = async (method, params) =>
    method === "Runtime.callFunctionOn" ? (await send(method, params), { result: { value: null } }) : send(method, params);
  await f.run("browser_snapshot");
  const missed = await f.run("browser_upload", { ref: "@e1", paths: [path.join(worktree, "cover.png")] });
  assert.equal(missed.isError, true);
  assert.match(missed.text, /opened no file picker/);
  assert.deepEqual(
    f.session.sent.filter(([method]) => method === "Page.setInterceptFileChooserDialog").map(([, params]) => params.enabled),
    [true, false],
  );
});

test("the agent's script and a filled login never share a page load", async (t) => {
  useLogins({ resolve: async () => ({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (method, params = {}) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3) return { result: { value: { filled: true } } };
    return send(method, params);
  };
  const fill = { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } };
  await f.run("browser_snapshot");
  assert.equal((await f.run("browser_evaluate", { expression: "1 + 1" })).text, "2");
  assert.match((await f.run("browser_fill", fill)).text, /agent's script ran on this page/);
  f.session.navigate();
  await f.run("browser_snapshot");
  assert.doesNotMatch((await f.run("browser_fill", fill)).text, /script ran|couldn't/);
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /saved login was filled on this page/);
  f.session.navigate();
  assert.equal((await f.run("browser_evaluate", { expression: "1 + 1" })).text, "2");
});

test("a script started while a login is being filled is refused, and a refused fill frees the page again", async (t) => {
  let resolveLogin;
  let asked;
  const resolving = new Promise((resolve) => (asked = resolve));
  useLogins({
    resolve: () =>
      new Promise((resolve) => {
        resolveLogin = resolve;
        asked();
      }),
  });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  let fills = 0;
  f.session.send = async (method, params = {}) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3)
      return { result: { value: ++fills === 1 ? { filled: true } : { problem: "The password goes only into a password field." } } };
    return send(method, params);
  };
  await f.run("browser_snapshot");
  const filling = f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } });
  await resolving;
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /saved login was filled on this page/, "the page is held from the first await");
  resolveLogin({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" });
  await filling;
  f.session.navigate();
  await f.run("browser_snapshot");
  useLogins({ resolve: async () => ({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  assert.match((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /only into a password field/);
  assert.equal((await f.run("browser_evaluate", { expression: "1 + 1" })).text, "2", "nothing was filled, so the page is free");
});

test("a fill that fails never frees a page another fill has filled", async (t) => {
  let releaseFirst;
  let firstAsked;
  const asked = new Promise((resolve) => (firstAsked = resolve));
  let calls = 0;
  const login = { origin: "http://localhost:5173", username: "me", password: "local-pass-123456" };
  useLogins({
    resolve: () => {
      if (++calls > 1) return Promise.resolve(login);
      firstAsked();
      return new Promise((_resolve, reject) => (releaseFirst = () => reject(new Error("The vault is locked."))));
    },
  });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (method, params = {}) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3) return { result: { value: { filled: true } } };
    return send(method, params);
  };
  await f.run("browser_snapshot");
  const first = f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "username" } });
  await asked;
  assert.doesNotMatch((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /locked|couldn't/);
  releaseFirst();
  assert.match((await first).text, /vault is locked/);
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /saved login was filled on this page/);
});

test("a fill whose outcome is unknown counts as filled, and the rule stays with the document across a new debugger connection", async (t) => {
  useLogins({ resolve: async () => ({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (method, params = {}) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3) throw new Error("Runtime.callFunctionOn timed out");
    return send(method, params);
  };
  await f.run("browser_snapshot");
  assert.match((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /timed out/);
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /saved login was filled on this page/, "the value may be there");
  const reconnected = fixture();
  reconnected.session.page.loader = f.session.page.loader;
  assert.match(
    (await reconnected.run("browser_evaluate", { expression: "1 + 1" })).text,
    /saved login was filled on this page/,
    "a new connection to the same document",
  );
  reconnected.session.navigate();
  assert.equal((await reconnected.run("browser_evaluate", { expression: "1 + 1" })).text, "2");
});

test("a script that ends on another document marks that document too, so no login is filled under it", async (t) => {
  useLogins({ resolve: async () => ({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression.endsWith("\nlocation.reload()")) {
      f.session.navigate();
      return { result: { value: null } };
    }
    if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3) return { result: { value: { filled: true } } };
    return send(method, params);
  };
  await f.run("browser_snapshot");
  await f.run("browser_evaluate", { expression: "location.reload()" });
  assert.match((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /agent's script ran on this page/);
  f.session.navigate();
  await f.run("browser_snapshot");
  assert.doesNotMatch((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /script|couldn't/);
});

test("the agent's script refuses by itself, in the same turn, in a document a login was filled in", async () => {
  const { MARK, FILL } = require("./browser-login-fill.cjs");
  const f = fixture();
  await f.run("browser_evaluate", { expression: "1 + 1" });
  const [, sent] = f.session.sent.findLast(([method]) => method === "Runtime.evaluate");
  assert.equal(sent.expression.split("\n").at(-1), "1 + 1", "the agent's code runs as written");
  assert.match(sent.expression.split("\n")[0], new RegExp(`hasAttribute\\("${MARK}"\\)\\) throw`));
  assert.ok(FILL.includes(MARK), "a fill stamps the top document");
});

test("a navigation while the agent's script is starting stops it, and it runs only in the context of the document checked", async (t) => {
  useLogins({ resolve: async () => ({ origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  t.after(() => useLogins(null));
  const f = fixture();
  const send = f.session.send;
  let moveOnce = false;
  f.session.send = async (method, params = {}) => {
    if (method === "DOM.getDocument" && moveOnce) {
      moveOnce = false;
      f.session.navigate();
    }
    if (method === "Page.createIsolatedWorld") return { executionContextId: 99 };
    if (method === "Runtime.callFunctionOn" && params.arguments?.length === 3) return { result: { value: { filled: true } } };
    return send(method, params);
  };
  await f.run("browser_snapshot");
  assert.equal((await f.run("browser_evaluate", { expression: "1 + 1" })).text, "2");
  const [, evaluated] = f.session.sent.findLast(([method]) => method === "Runtime.evaluate");
  assert.equal(evaluated.uniqueContextId, `unique-${f.session.page.context}`, "bound to the checked document's context by its unique id");
  assert.equal(evaluated.contextId, undefined);
  moveOnce = true;
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /page changed while the script was starting/);
  assert.match(
    (await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text,
    /agent's script ran on this page/,
    "the document it moved to counts as scripted",
  );
});

test("a saved login is filled only on a page the Browser panel holds, whatever its id looks like", async (t) => {
  let resolved = 0;
  useLogins({ resolve: async () => (resolved++, { origin: "http://localhost:5173", username: "me", password: "local-pass-123456" }) });
  t.after(() => useLogins(null));
  const f = fixture({ panel: false });
  await f.run("browser_snapshot");
  assert.match((await f.run("browser_fill", { ref: "e2", login: { name: "LOGIN_LOCAL", field: "password" } })).text, /only in Milagre's Browser panel/);
  assert.equal(resolved, 0, "the vault is never asked for a login another browser would get");
});

test("while a typed password is on the page, a snapshot still works and a script's refusal says why", async () => {
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (method, params = {}) => {
    if (method.startsWith("Runtime.") && method !== "Runtime.enable") throw new Error(TYPED);
    return send(method, params);
  };
  assert.match((await f.run("browser_snapshot")).text, /^Page: Checkout \(http:\/\/localhost:5173\/\)/);
  assert.match((await f.run("browser_evaluate", { expression: "1 + 1" })).text, /A password you typed, or one Milagre filled, is on this page/);
});
