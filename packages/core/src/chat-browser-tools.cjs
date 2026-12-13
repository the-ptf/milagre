const { fillLogin, createLoginGuard, REFUSED } = require("./browser-login-fill.cjs");

const loginGuard = createLoginGuard();
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { z } = require("zod");

const page = z.string().max(200).optional().describe("A page id from browser_list. Defaults to this Chat's newest Browser panel page.");
const PANEL_PAGE_ID = /^panel-[a-f0-9]{24}:[A-F0-9]{32}$/;
const ref = z
  .string()
  .regex(/^@?e\d{1,6}$/)
  .describe("An element ref from the last browser_snapshot, like @e12.");
const MAX_SNAPSHOT_LINES = 600;
const MAX_TEXT = 20_000;
const CONSOLE_KEPT = 200;
const STRUCTURE = new Set(["generic", "none", "presentation", "LineBreak", "InlineTextBox", "StaticText", "paragraph", "group", "Section"]);
const KEYS = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  Space: { code: "Space", keyCode: 32, text: " ", key: " " },
};

const clip = (text, max = MAX_TEXT) => (text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text);

async function prepare(session, state) {
  if (state.ready) return;
  state.ready = true;
  state.refs = new Map();
  state.console = [];
  state.contexts = new Map();
  session.on((method, params) => {
    if (method === "Runtime.executionContextCreated" && params.context?.auxData?.isDefault)
      state.contexts.set(params.context.auxData.frameId, { id: params.context.id, uniqueId: params.context.uniqueId });
    if (method === "Runtime.executionContextDestroyed")
      for (const [frame, context] of state.contexts) if (context.id === params.executionContextId) state.contexts.delete(frame);
    if (method === "Runtime.executionContextsCleared") state.contexts.clear();
    if (method === "Page.frameNavigated" && !params.frame?.parentId) {
      state.refs = new Map();
    }
    if (method === "Runtime.consoleAPICalled") {
      const text = (params.args ?? []).map((arg) => (arg.value !== undefined ? String(arg.value) : (arg.description ?? arg.type))).join(" ");
      state.console.push(`[${params.type}] ${text.slice(0, 2000)}`);
    }
    if (method === "Runtime.exceptionThrown")
      state.console.push(`[exception] ${String(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? "").slice(0, 2000)}`);
    if (method === "Log.entryAdded") state.console.push(`[${params.entry?.level ?? "log"}] ${String(params.entry?.text ?? "").slice(0, 2000)}`);
    if (state.console.length > CONSOLE_KEPT) state.console.splice(0, state.console.length - CONSOLE_KEPT);
  });
  await Promise.all([session.send("Page.enable"), session.send("Runtime.enable"), session.send("DOM.enable"), session.send("Log.enable").catch(() => {})]);
}

async function addEmbeddedFrames(session, nodes, byId) {
  const frames = await session.send("Page.getFrameTree").then(
    (tree) => tree.frameTree?.childFrames ?? [],
    () => [],
  );
  const pending = frames.map((child) => ({ child, depth: 1 }));
  const owners = new Map();
  for (const node of nodes) {
    if (node.role?.value !== "Iframe" || !node.backendDOMNodeId) continue;
    const described = await session.send("DOM.describeNode", { backendNodeId: node.backendDOMNodeId }).catch(() => null);
    if (described?.node?.frameId) owners.set(described.node.frameId, node);
  }
  while (pending.length && byId.size < MAX_SNAPSHOT_LINES * 20) {
    const { child, depth } = pending.shift();
    const owner = owners.get(child.frame.id);
    const reply = owner ? await session.send("Accessibility.getFullAXTree", { frameId: child.frame.id }, 20000).catch(() => null) : null;
    if (reply?.nodes?.length) {
      const root = reply.nodes.find((node) => !node.parentId) ?? reply.nodes[0];
      for (const node of reply.nodes) {
        const own = { ...node, nodeId: `${child.frame.id}:${node.nodeId}`, childIds: (node.childIds ?? []).map((id) => `${child.frame.id}:${id}`) };
        byId.set(own.nodeId, own);
      }
      owner.childIds = [...(owner.childIds ?? []), `${child.frame.id}:${root.nodeId}`];
      for (const node of reply.nodes) {
        if (node.role?.value !== "Iframe" || !node.backendDOMNodeId) continue;
        const described = await session.send("DOM.describeNode", { backendNodeId: node.backendDOMNodeId }).catch(() => null);
        if (described?.node?.frameId) owners.set(described.node.frameId, byId.get(`${child.frame.id}:${node.nodeId}`));
      }
    }
    for (const next of child.childFrames ?? []) if (depth < 4) pending.push({ child: next, depth: depth + 1 });
  }
}

async function snapshot(session, state) {
  const { nodes = [] } = await session.send("Accessibility.getFullAXTree", {}, 20000);
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  await addEmbeddedFrames(session, nodes, byId);
  state.refs = new Map();
  let next = 0;
  const lines = [];
  const value = (field) => (field && field.value !== undefined ? String(field.value) : "");
  const walk = (node, depth) => {
    if (!node || lines.length >= MAX_SNAPSHOT_LINES) return;
    const role = value(node.role);
    const name = value(node.name).replace(/\s+/g, " ").trim().slice(0, 120);
    const shown = !node.ignored && role && (!STRUCTURE.has(role) || name) && role !== "RootWebArea";
    let childDepth = depth;
    if (shown) {
      let line = `${"  ".repeat(depth)}- ${role}${name ? ` "${name.replace(/"/g, "'")}"` : ""}`;
      const current = value(node.value);
      if (current) line += ` value="${current.slice(0, 80).replace(/"/g, "'")}"`;
      for (const property of node.properties ?? []) {
        if (["checked", "selected", "expanded", "disabled", "focused", "required"].includes(property.name) && property.value?.value)
          line += ` [${property.name}]`;
      }
      if (node.backendDOMNodeId) {
        const id = `e${++next}`;
        state.refs.set(id, node.backendDOMNodeId);
        line += ` [ref=@${id}]`;
      }
      lines.push(line);
      childDepth = depth + 1;
    }
    for (const child of node.childIds ?? []) walk(byId.get(child), childDepth);
  };
  walk(nodes.find((node) => !node.parentId) ?? nodes[0], 0);
  const { entries = [], currentIndex = 0 } = await session.send("Page.getNavigationHistory").catch(() => ({}));
  const { title = "", url = "" } = entries[currentIndex] ?? {};
  return `Page: ${title} (${url})\n${lines.join("\n")}${lines.length >= MAX_SNAPSHOT_LINES ? "\n… (more elements; act on what is shown or scroll)" : ""}`;
}

function backendNode(state, value) {
  const id = String(value).replace(/^@/, "");
  const node = state.refs?.get(id);
  if (!node) throw new Error(`No element ${value}: take a new browser_snapshot (refs go stale when the page changes).`);
  return node;
}

async function center(session, backendNodeId) {
  await session.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => {});
  const { model } = await session.send("DOM.getBoxModel", { backendNodeId });
  const quad = model?.content ?? model?.border;
  if (!quad) throw new Error("That element has no box on the page (hidden or detached).");
  const xs = [quad[0], quad[2], quad[4], quad[6]],
    ys = [quad[1], quad[3], quad[5], quad[7]];
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

async function onElement(session, backendNodeId, fn, args = []) {
  const { object } = await session.send("DOM.resolveNode", { backendNodeId });
  const { result, exceptionDetails } = await session.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    functionDeclaration: fn,
    arguments: args.map((value) => ({ value })),
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(String(exceptionDetails.exception?.description ?? exceptionDetails.text ?? "The page threw."));
  return result?.value;
}

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MAX_UPLOAD_FILES = 20;
const CHOOSER_WAIT_MS = 5000;

const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
const megabytes = (size) => (size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`);

const realRoots = async (roots) => (await Promise.all(roots.map((root) => fs.promises.realpath(root).catch(() => null)))).filter(Boolean);

async function uploadable(paths, roots, askRoots) {
  const [real, asked] = await Promise.all([realRoots(roots), realRoots(askRoots)]);
  return Promise.all(
    paths.map(async (file) => {
      if (!path.isAbsolute(file)) throw new Error(`${file} is not an absolute path.`);
      const resolved = await fs.promises.realpath(file).catch(() => {
        throw new Error(`${file} doesn't exist.`);
      });
      const own = real.some((root) => inside(root, resolved));
      if (!own && !asked.some((root) => inside(root, resolved)))
        throw new Error(`${file} is outside this Chat's Worktrees and ~/Downloads. Copy it into the Worktree first.`);
      const stat = await fs.promises.stat(resolved);
      if (!stat.isFile()) throw new Error(`${file} is not a file.`);
      return { path: resolved, name: path.basename(resolved), size: stat.size, asks: !own };
    }),
  );
}

function pageOrigin(url) {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? url.slice(0, 200) : origin;
  } catch {
    return String(url).slice(0, 200);
  }
}

async function approveUpload(uploads, files, target) {
  const decision = await (uploads.approve?.({
    requestId: `upload-${randomUUID()}`,
    kind: "other",
    tool: "Milagre",
    allowForChat: false,
    title: `Upload ${files.map((file) => file.name).join(", ")} to ${pageOrigin(target.url)}?`,
    description: "The agent wants to send files from your Downloads folder, outside this Chat's Worktrees, to this page.",
    detail: JSON.stringify({ files: files.map((file) => file.path), page: target.url }, null, 2),
  }) ?? "deny");
  if (decision === "cancelled") throw new Error("The approval card closed before the user answered, so nothing was uploaded.");
  if (decision !== "allow" && decision !== "allow-for-chat")
    throw new Error("The user declined this upload from ~/Downloads. Don't try again unless they ask; copy the file into the Worktree if they want it sent.");
}

async function stillOnApprovedSite(session, target) {
  const { currentIndex, entries } = await session.send("Page.getNavigationHistory");
  if (pageOrigin(entries?.[currentIndex]?.url ?? "") !== pageOrigin(target.url))
    throw new Error("The page went to another site while the user decided, so nothing was uploaded. Ask again on the page they approved.");
}

async function chosenFiles(paths, uploads, target, session) {
  const chosen = await uploadable(paths, await uploads.roots(), (await uploads.askRoots?.()) ?? []);
  const asked = chosen.filter((file) => file.asks);
  if (!asked.length) return { chosen, guard: async () => {} };
  await approveUpload(uploads, asked, target);
  return { chosen, guard: () => stillOnApprovedSite(session, target) };
}

async function setFiles(session, params, guard) {
  await guard();
  await session.send("DOM.setFileInputFiles", params, 60000);
}

/**
 * @param {string} chatId
 * @param {(chatId: string) => Promise<string[]>} worktreePaths
 * @param {{ askApproval(chatId: string, request: object, options?: { everyMode?: boolean }): Promise<string> }} agents
 */
function chatUploads(chatId, worktreePaths, agents) {
  return {
    roots: () => worktreePaths(chatId),
    askRoots: async () => [path.join(require("node:os").homedir(), "Downloads")],
    approve: (request) => agents.askApproval(chatId, request, { everyMode: true }),
  };
}

/**
 * @param {string} chatId
 * @param {{ devtools(request: { chatId: string; page?: string }): Promise<{ target: { id: string; title: string; url: string }; session: any; state: any; panel?: boolean }>; list(request: { chatId: string }): Promise<{ targets: { id: string; url: string; source: string }[] }> }} browsers
 * @param {{ openInPanel(chatId: string, url: string): void; closePage?(chatId: string, targetId: string): Promise<unknown>; closeAll?(chatId: string): Promise<unknown> }} panel
 * @param {{ roots(): Promise<string[]>; askRoots?(): Promise<string[]>; approve?(request: object): Promise<string>; chooserWaitMs?: number }} [uploads] the folders browser_upload may send files from, and those it asks the user about first
 */
function browserFillTool(chatId, on, done) {
  return {
    name: "browser_fill",
    description:
      "Replace the text of an input or text area by its ref with `text`, firing the input events a framework listens for. To sign in with a saved login, pass `login` instead of `text`: its name from secrets_list and the field (username or password). Milagre fills it only on a Browser panel page, only into a field on the login's own site, and never returns it.",
    input: {
      page,
      ref,
      text: z.string().max(20000).optional(),
      login: z.object({ name: z.string().min(1).max(64), field: z.enum(["username", "password"]) }).optional(),
    },
    readOnly: false,
    run: async (input) => {
      if ((input.text === undefined) === (input.login === undefined)) throw new Error("Give either text or login.");
      const { target, session, state, panel } = await on(input);
      const node = backendNode(state, input.ref);
      if (input.login) {
        if (!logins) throw new Error("Saved logins aren't available on this computer.");
        if (panel !== true)
          throw new Error(
            "A saved login is filled only in Milagre's Browser panel, which keeps pages from opening windows that could read it. Open the page there with browser_open.",
          );
        await loginGuard.fill(session, target, async (unknownOutcome) => {
          const login = await logins.resolve(chatId, input.login.name);
          await fillLogin({ session, node, login, field: input.login.field }).catch((error) => {
            if (error.code !== REFUSED) unknownOutcome();
            throw error;
          });
        });
        return done(target);
      }
      await session.send("DOM.focus", { backendNodeId: node }).catch(() => {});
      await onElement(
        session,
        node,
        `function () {
        this.focus();
        if ("value" in this) {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), "value")?.set;
          if (setter) setter.call(this, ""); else this.value = "";
          this.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (this.isContentEditable) this.textContent = "";
      }`,
      );
      if (input.text) await session.send("Input.insertText", { text: input.text });
      return done(target);
    },
  };
}

function browserPageToolDefinitions(chatId, browsers, panel, uploads = { roots: async () => [] }) {
  const on = async (input) => {
    const found = await browsers.devtools({ chatId, page: input.page });
    await prepare(found.session, found.state);
    return found;
  };
  const done = (target, extra = "") => JSON.stringify({ page: target.id, ...(extra ? { note: extra } : {}) });
  return [
    {
      name: "browser_open",
      description:
        "Open a web page in this Chat's Browser panel, the in-app browser the user sees beside the Chat (their dev server, a doc). Use it to show the user a page or to test the Chat's own app; prefer it over a separate headless browser for that. Returns the page id once it has loaded.",
      input: {
        url: z.string().url().max(2000),
        wait: z.number().int().min(0).max(30000).optional().describe("How long to wait for the page to appear, in ms (default 10000)."),
      },
      readOnly: false,
      run: async (input) => {
        if (!/^https?:\/\//i.test(input.url)) throw new Error("Only http and https pages open in the Browser panel.");
        panel.openInPanel(chatId, input.url);
        const until = Date.now() + (input.wait ?? 10000);
        const want = input.url.replace(/\/$/, "");
        while (Date.now() < until) {
          const { targets } = await browsers.list({ chatId });
          const target = targets.find((item) => item.source === "panel" && item.url.replace(/\/$/, "") === want) ?? null;
          if (target) return JSON.stringify({ page: target.id, url: target.url });
          await settle(400);
        }
        return JSON.stringify({
          note: "The Browser panel was asked to open the page but hasn't reported it. Milagre may not be open on this computer; check browser_list.",
        });
      },
    },
    {
      name: "browser_close",
      description:
        "Close a page in this Chat's Browser panel by its exact id from browser_list. Set all to true to close every tab in this Chat's Browser panel, including suspended tabs. This does not close pages in other Chats or browsers.",
      input: {
        page: page.describe("Exact page id from browser_list to close."),
        all: z.boolean().optional().describe("Close every tab in this Chat's Browser panel."),
      },
      readOnly: false,
      run: async (input) => {
        const list = async () => {
          const result = await browsers.list({ chatId });
          if (result.error) throw new Error(result.error);
          return result;
        };
        if (input.all) {
          await list();
          if (typeof panel.closeAll !== "function") throw new Error("The Browser panel cannot close this Chat's tabs.");
          await panel.closeAll(chatId);
          const until = Date.now() + 3000;
          let absentSince = 0;
          while (Date.now() < until) {
            await settle(100);
            const { targets } = await list();
            if (targets.some((target) => target.source === "panel")) absentSince = 0;
            else if (!absentSince) absentSince = Date.now();
            else if (Date.now() - absentSince >= 250) return JSON.stringify({ closed: true });
          }
          const { targets } = await list();
          return JSON.stringify({ closed: false, remaining: targets.filter((target) => target.source === "panel").map((target) => target.id) });
        }
        if (!input.page) throw new Error("Provide a page id or set all to true.");
        if (!PANEL_PAGE_ID.test(input.page)) return JSON.stringify({ closed: false, page: input.page });
        const target = (await list()).targets.find((item) => item.id === input.page && item.source === "panel");
        if (!target) return JSON.stringify({ closed: false, page: input.page });
        if (typeof panel.closePage !== "function") throw new Error("The Browser panel cannot close this page.");
        await panel.closePage(chatId, target.id);
        const until = Date.now() + 3000;
        while (Date.now() < until) {
          const { targets } = await list();
          if (!targets.some((item) => item.id === target.id)) return JSON.stringify({ closed: true, page: target.id });
          await settle(100);
        }
        return JSON.stringify({ closed: false, page: target.id });
      },
    },
    {
      name: "browser_snapshot",
      description:
        "Read a page of this Chat as an accessibility tree: each element's role, name and state, with a ref (@e12) to pass to browser_click, browser_fill and the others. Take a new one after the page changes.",
      input: { page },
      readOnly: true,
      run: async (input) => {
        const { session, state } = await on(input);
        return clip(await snapshot(session, state), 60_000);
      },
    },
    {
      name: "browser_click",
      description: "Click an element of the page by its ref from browser_snapshot, as a person would with the mouse.",
      input: { page, ref, double: z.boolean().optional() },
      readOnly: false,
      run: async (input) => {
        const { target, session, state } = await on(input);
        const { x, y } = await center(session, backendNode(state, input.ref));
        const clickCount = input.double ? 2 : 1;
        await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount });
        await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount });
        await settle();
        return done(target);
      },
    },
    {
      name: "browser_hover",
      description: "Move the mouse over an element by its ref, for menus and tooltips that open on hover.",
      input: { page, ref },
      readOnly: false,
      run: async (input) => {
        const { target, session, state } = await on(input);
        const { x, y } = await center(session, backendNode(state, input.ref));
        await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        return done(target);
      },
    },
    browserFillTool(chatId, on, done),
    {
      name: "browser_upload",
      description:
        "Attach local files to a file field of the page, as choosing them in the file picker would. `ref` is either the file input itself or the button or label that opens the picker (file inputs are often hidden, so the snapshot shows only the button); `selector` is a CSS selector for a file input the snapshot doesn't list. Files must be inside this Chat's Worktrees or ~/Downloads, and each upload from ~/Downloads waits for the user's approval; up to 20 at once, any size.",
      input: {
        page,
        ref: ref.optional(),
        selector: z.string().min(1).max(500).optional().describe("A CSS selector for an <input type=file>, when no ref reaches it."),
        paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_UPLOAD_FILES).describe("Absolute paths of the files."),
      },
      readOnly: false,
      run: async (input) => {
        if (!input.ref === !input.selector) throw new Error("Pass a ref or a selector.");
        const { target, session, state, files } = await on(input);
        const { chosen, guard } = await chosenFiles(input.paths, uploads, target, session);
        const summary = chosen.map((file) => `${file.name} (${megabytes(file.size)})`).join(", ");
        const placed = files ? await files(chosen.map((file) => file.path)) : chosen.map((file) => file.path);
        let node;
        if (input.selector) {
          const { root } = await session.send("DOM.getDocument", { depth: 0 });
          const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector: input.selector });
          if (!nodeId) throw new Error(`Nothing on the page matches ${input.selector}.`);
          const { node: found } = await session.send("DOM.describeNode", { nodeId });
          node = found.backendNodeId;
        } else node = backendNode(state, input.ref);
        const field = await onElement(
          session,
          node,
          `function () { return this instanceof HTMLInputElement && this.type === "file" ? { multiple: this.multiple } : null; }`,
        );
        if (field) {
          if (!field.multiple && placed.length > 1) throw new Error("That file field takes one file.");
          await setFiles(session, { files: placed, backendNodeId: node }, guard);
          await settle();
          return done(target, `Attached ${summary}.`);
        }
        if (input.selector) throw new Error(`${input.selector} is not a file input.`);
        let off = () => {};
        const opened = new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), uploads.chooserWaitMs ?? CHOOSER_WAIT_MS);
          off = session.on((method, params) => {
            if (method !== "Page.fileChooserOpened") return;
            clearTimeout(timer);
            resolve(params);
          });
        });
        await session.send("Page.setInterceptFileChooserDialog", { enabled: true });
        try {
          const { x, y } = await center(session, node);
          await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
          await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
          await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
          const chooser = await opened;
          if (!chooser)
            throw new Error(`Clicking ${input.ref} opened no file picker. Take a snapshot and pass the button that opens it, or the file input's selector.`);
          if (chooser.mode === "selectSingle" && placed.length > 1) throw new Error("That file field takes one file.");
          if (!chooser.backendNodeId) throw new Error("The file picker that opened has no field to set files on.");
          await setFiles(session, { files: placed, backendNodeId: chooser.backendNodeId }, guard);
        } finally {
          off();
          await session.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
        }
        await settle();
        return done(target, `Attached ${summary}.`);
      },
    },
    {
      name: "browser_select",
      description: "Choose an option of a <select> by its ref, by the option's value or its visible text.",
      input: { page, ref, option: z.string().max(500) },
      readOnly: false,
      run: async (input) => {
        const { target, session, state } = await on(input);
        const chosen = await onElement(
          session,
          backendNode(state, input.ref),
          `function (wanted) {
            if (!(this instanceof HTMLSelectElement)) throw new Error("That element is not a select.");
            const option = [...this.options].find((item) => item.value === wanted || item.text.trim() === wanted);
            if (!option) throw new Error("No option " + wanted + ". Options: " + [...this.options].map((item) => item.text.trim()).join(", "));
            this.value = option.value;
            this.dispatchEvent(new Event("input", { bubbles: true }));
            this.dispatchEvent(new Event("change", { bubbles: true }));
            return option.text.trim();
          }`,
          [input.option],
        );
        return done(target, `Selected ${chosen}`);
      },
    },
    {
      name: "browser_type",
      description: "Type text into whatever has the keyboard focus (after browser_click on a field), one character at a time. Long text: browser_fill.",
      input: { page, text: z.string().max(20000) },
      readOnly: false,
      run: async (input) => {
        const { target, session } = await on(input);
        for (const { segment } of GRAPHEMES.segment(input.text)) await session.send("Input.insertText", { text: segment });
        return done(target);
      },
    },
    {
      name: "browser_press",
      description: `Press a key on the page: ${Object.keys(KEYS).join(", ")}, or a single character, optionally with Shift or Alt. Command and Control shortcuts aren't sent: use browser_fill to replace a field's text.`,
      input: {
        page,
        key: z.string().min(1).max(20),
        modifiers: z
          .array(z.enum(["Alt", "Shift"]))
          .max(2)
          .optional(),
      },
      readOnly: false,
      run: async (input) => {
        const { target, session } = await on(input);
        const named = KEYS[input.key];
        if (!named && input.key.length !== 1) throw new Error(`Unknown key ${input.key}. Use one of ${Object.keys(KEYS).join(", ")} or one character.`);
        const bits = { Alt: 1, Shift: 8 };
        const modifiers = (input.modifiers ?? []).reduce((sum, name) => sum | bits[name], 0);
        const key = named?.key ?? input.key;
        const event = named
          ? { key, code: named.code, windowsVirtualKeyCode: named.keyCode, modifiers, ...(named.text && !modifiers ? { text: named.text } : {}) }
          : {
              key,
              code: `Key${input.key.toUpperCase()}`,
              windowsVirtualKeyCode: input.key.toUpperCase().charCodeAt(0),
              modifiers,
              ...(modifiers & ~8 ? {} : { text: input.key }),
            };
        await session.send("Input.dispatchKeyEvent", { type: event.text ? "keyDown" : "rawKeyDown", ...event });
        await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...event, text: undefined });
        await settle();
        return done(target);
      },
    },
    {
      name: "browser_scroll",
      description: "Scroll the page by `y` pixels (negative scrolls up), or bring an element by its ref into view.",
      input: { page, y: z.number().int().min(-20000).max(20000).optional(), ref: ref.optional() },
      readOnly: false,
      run: async (input) => {
        const { target, session, state } = await on(input);
        if (input.ref) await session.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: backendNode(state, input.ref) });
        else await session.send("Runtime.evaluate", { expression: `window.scrollBy({ top: ${Number(input.y ?? 600)}, behavior: "instant" })` });
        return done(target);
      },
    },
    {
      name: "browser_navigate",
      description: "Load a URL in a page of this Chat, or go back, forward or reload it.",
      input: { page, url: z.string().url().max(2000).optional(), action: z.enum(["back", "forward", "reload"]).optional() },
      readOnly: false,
      run: async (input) => {
        const { target, session } = await on(input);
        if (input.url) {
          if (!/^https?:\/\//i.test(input.url)) throw new Error("Only http and https pages.");
          const result = await session.send("Page.navigate", { url: input.url }, 30000);
          if (result.errorText) throw new Error(`The page didn't load: ${result.errorText}`);
        } else if (input.action === "reload") await session.send("Page.reload", {});
        else if (input.action) await session.send("Runtime.evaluate", { expression: input.action === "back" ? "history.back()" : "history.forward()" });
        else throw new Error("Pass a url or an action.");
        await settle(500);
        return done(target);
      },
    },
    {
      name: "browser_wait",
      description: "Wait until the page shows `text`, or until the page has finished loading when no text is given. Up to `timeoutMs` (default 10000).",
      input: { page, text: z.string().max(500).optional(), timeoutMs: z.number().int().min(100).max(60000).optional() },
      readOnly: true,
      run: async (input) => {
        const { target, session } = await on(input);
        const until = Date.now() + (input.timeoutMs ?? 10000);
        const check = input.text
          ? `(function find(doc) { try { if (doc.body && doc.body.innerText.includes(${JSON.stringify(input.text)})) return true; return Array.from(doc.querySelectorAll("iframe")).some((frame) => frame.contentDocument && find(frame.contentDocument)); } catch { return false; } })(document)`
          : `document.readyState === "complete"`;
        while (Date.now() < until) {
          const { result } = await session.send("Runtime.evaluate", { expression: check, returnByValue: true });
          if (result?.value === true) return done(target);
          await settle(250);
        }
        throw new Error(input.text ? `"${input.text}" didn't appear in time.` : "The page didn't finish loading in time.");
      },
    },
    {
      name: "browser_screenshot",
      description: "A screenshot of a page of this Chat, or of one element by its ref. The user's comment pins are left out.",
      input: { page, ref: ref.optional(), fullPage: z.boolean().optional() },
      readOnly: true,
      run: async (input) => {
        const { target, session, state } = await on(input);
        let area;
        if (input.ref) {
          const backendNodeId = backendNode(state, input.ref);
          await session.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => {});
          const { model } = await session.send("DOM.getBoxModel", { backendNodeId });
          const quad = model.border;
          const xs = [quad[0], quad[2], quad[4], quad[6]],
            ys = [quad[1], quad[3], quad[5], quad[7]];
          area = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), scale: 1 };
        }
        await session.send("Runtime.evaluate", { expression: "window.__milagrePins?.hide(true)" }).catch(() => {});
        try {
          const shot = await session.send(
            "Page.captureScreenshot",
            { format: "png", ...(area ? { clip: area } : {}), ...(input.fullPage && !area ? { captureBeyondViewport: true } : {}) },
            30000,
          );
          return { text: done(target), images: [{ base64: shot.data, mime: "image/png" }] };
        } finally {
          await session.send("Runtime.evaluate", { expression: "window.__milagrePins?.hide(false)" }).catch(() => {});
        }
      },
    },
    {
      name: "browser_console",
      description: "The page's recent console messages and uncaught errors, newest last, since the tools first touched the page.",
      input: { page, clear: z.boolean().optional() },
      readOnly: true,
      run: async (input) => {
        const { target, state } = await on(input);
        const lines = state.console.slice(-100);
        if (input.clear) state.console.length = 0;
        return clip(`Page: ${target.url}\n${lines.length ? lines.join("\n") : "(no messages)"}`);
      },
    },
    {
      name: "browser_evaluate",
      description:
        "Run JavaScript on the page in the Browser panel to read or check something there, and get the result back. A promise is waited for; the result comes back as JSON.",
      input: { page, expression: z.string().min(1).max(20000) },
      readOnly: false,
      run: async (input) => {
        const { session, target, state } = await on(input);
        const { result, exceptionDetails } = await loginGuard.script(session, target, state.contexts, (uniqueContextId) =>
          session.send(
            "Runtime.evaluate",
            { expression: loginGuard.expression(input.expression), uniqueContextId, returnByValue: true, awaitPromise: true },
            30000,
          ),
        );
        if (exceptionDetails) throw new Error(String(exceptionDetails.exception?.description ?? exceptionDetails.text ?? "The expression threw."));
        return clip(result?.value === undefined ? String(result?.description ?? "undefined") : JSON.stringify(result.value, null, 2));
      },
    },
  ];
}

let logins = null;
/** Where browser_fill finds saved logins: the secrets wiring registers it once the vault exists. */
function useLogins(source) {
  logins = source;
}

module.exports = { browserPageToolDefinitions, chatUploads, useLogins };
