// @ts-check
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const HELD_MS = 5 * 60 * 1000;
const MAX_NEVER = 500;
/** CDP methods that type into a page or run code in it: after one, a password on that page may not be the person's. */
const PAGE_WRITES =
  /^(Input\.|Runtime\.(evaluate|callFunctionOn|compileScript|runScript)$|DOM\.(setAttributeValue|setNodeValue|setOuterHTML|setFileInputFiles)$)/;
/** CDP methods that run code in every later document of the page too: the page stays marked until it closes. */
const STANDING_WRITES = /^(Page\.addScriptToEvaluateOnNewDocument|Runtime\.addBinding)$/;
/** CDP methods that could read a field's value back: refused while a password the person typed is on the page. */
const PAGE_READS = /^(Runtime\.(evaluate|callFunctionOn|compileScript|runScript)|DOMSnapshot\.\w+)$/;
const TYPED = "A password you typed is on this page, so agents can't run scripts on it until it loads another page. Use browser_snapshot, or navigate first.";

/** A site Save login may offer: https, or http on this computer. */
function savableOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
}

const fingerprint = ({ origin, username, password }) => createHash("sha256").update(`${origin}\n${username}\n${password}`).digest("hex");

/**
 * Save login for the Browser panel, and the rule that keeps a password the person types out of agents' reach.
 * - A sign-in the person submits on a panel page becomes an offer in the window; the password waits here, in the main
 *   process, until they save or dismiss it. The window gets the site and the username, never the password.
 * - Nothing is offered on a page an agent typed into or ran code in since it last loaded, nor once the page has moved on
 *   while the offer was being prepared, nor for a site the person said never to.
 * - While a password the person typed is on a page, agents' scripts and DOM snapshots are refused there.
 * @param {{
 *   host: () => Electron.WebContents | null;
 *   isPanelPage: (contents: Electron.WebContents) => boolean;
 *   vault: { check(login: { origin: string; username: string }): Promise<{ exists: boolean }>; save(login: { origin: string; username: string; password: string; projectPath?: string }): Promise<{ name: string; replaced: boolean }> };
 *   dataDir: string;
 *   now?: () => number;
 * }} options
 */
function createLoginCapture({ host, isPanelPage, vault, dataDir, now = Date.now }) {
  const pages = new Map();
  const held = new Map();
  const seen = new Set();
  const file = path.join(dataDir, "browser-save-login-never.json");
  let never = null;
  const page = (contentsId) => {
    if (!pages.has(contentsId)) pages.set(contentsId, { generation: 0, touched: false, standing: false, typed: false });
    return pages.get(contentsId);
  };
  const readNever = async () => {
    if (!never)
      never = new Set(
        await fs.readFile(file, "utf8").then(
          (text) => JSON.parse(text),
          () => [],
        ),
      );
    return never;
  };
  const drop = (token) => {
    const entry = held.get(token);
    if (entry) clearTimeout(entry.timer);
    held.delete(token);
    return entry;
  };
  const agentFree = (state) => !state.touched && !state.standing;

  return {
    /**
     * Every CDP command sent to a panel page passes here first: a write marks the page, and a read is refused (the
     * message comes back) while a password the person typed is on it.
     * @param {number} contentsId @param {string} method
     */
    command(contentsId, method) {
      const state = page(contentsId);
      if (state.typed && PAGE_READS.test(method)) return TYPED;
      if (STANDING_WRITES.test(method)) state.standing = true;
      if (PAGE_WRITES.test(method) || STANDING_WRITES.test(method)) {
        state.touched = true;
        state.generation++;
      }
      return null;
    },
    /** A new document in the page's top frame. @param {number} contentsId */
    loaded(contentsId) {
      const state = page(contentsId);
      state.generation++;
      state.touched = false;
      state.typed = false;
    },
    /** The page closed. @param {number} contentsId */
    gone(contentsId) {
      pages.delete(contentsId);
    },
    /** The person is typing into a password field on this page. @param {Electron.WebContents} sender */
    typed(sender) {
      if (isPanelPage(sender)) page(sender.id).typed = true;
    },
    /**
     * A sign-in a page's preload saw the person submit, from the page's top frame.
     * @param {Electron.WebContents} sender
     * @param {unknown} candidate
     * @param {Electron.WebFrameMain | null} [frame]
     */
    async candidate(sender, candidate, frame) {
      if (!isPanelPage(sender) || (frame && frame !== sender.mainFrame)) return null;
      const state = page(sender.id);
      const generation = state.generation;
      if (!agentFree(state)) return null;
      const { origin, username, password } = /** @type {any} */ (candidate ?? {});
      if (typeof origin !== "string" || typeof username !== "string" || typeof password !== "string") return null;
      if (!password || password.length > 1000 || username.length > 500 || !savableOrigin(origin)) return null;
      let pageOrigin = null;
      try {
        pageOrigin = new URL(sender.getURL()).origin;
      } catch {}
      const login = { origin, username, password };
      if (pageOrigin !== origin || seen.has(fingerprint(login)) || (await readNever()).has(origin)) return null;
      const { exists } = await vault.check({ origin, username });
      if (state.generation !== generation || !agentFree(state)) return null;
      const token = randomUUID();
      const timer = setTimeout(() => drop(token), HELD_MS);
      timer.unref?.();
      held.set(token, { ...login, timer, at: now() });
      const offer = { from: sender.id, token, origin, username, update: exists };
      host()?.send("browser-panel:save-login", offer);
      return offer;
    },
    /** @param {string} token @param {{ projectPath?: string }} [options] */
    async save(token, { projectPath } = {}) {
      const entry = drop(token);
      if (!entry) throw new Error("That sign-in is no longer waiting. Sign in again to save it.");
      seen.add(fingerprint(entry));
      return vault.save({ origin: entry.origin, username: entry.username, password: entry.password, ...(projectPath ? { projectPath } : {}) });
    },
    /** @param {string} token */
    dismiss(token) {
      const entry = drop(token);
      if (entry) seen.add(fingerprint(entry));
      return { dismissed: Boolean(entry) };
    },
    /** Never offers to save a login for this offer's site again. @param {string} token */
    async never(token) {
      const entry = drop(token);
      if (!entry) return { never: false };
      const sites = await readNever();
      sites.add(entry.origin);
      while (sites.size > MAX_NEVER) sites.delete(sites.values().next().value);
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(file, JSON.stringify([...sites]), { mode: 0o600 });
      return { never: true };
    },
  };
}

/**
 * The window's side of Save login: a page's preload reports typing and a sign-in, and only the Milagre window itself can
 * save, dismiss or never offer it.
 * @param {Pick<Electron.IpcMain, "on" | "handle">} ipcMain
 * @param {ReturnType<typeof createLoginCapture>} capture
 * @param {() => Electron.WebContents | null} host
 */
function handleLoginCapture(ipcMain, capture, host) {
  const fromWindow = (event) => {
    if (event.sender !== host()) throw new Error("Only the Milagre window can save a login.");
  };
  ipcMain.on("browser-panel:password-typed", (event) => capture.typed(event.sender));
  ipcMain.on("browser-panel:login-candidate", (event, candidate) => {
    void capture.candidate(event.sender, candidate, event.senderFrame).catch((error) => console.warn("Save login:", error.message));
  });
  ipcMain.handle("browser-panel:save-login", (event, token, options) => (fromWindow(event), capture.save(String(token), options ?? {})));
  ipcMain.handle("browser-panel:dismiss-login", (event, token) => (fromWindow(event), capture.dismiss(String(token))));
  ipcMain.handle("browser-panel:never-save-login", (event, token) => (fromWindow(event), capture.never(String(token))));
}

/**
 * Save login, importing sign-ins and Sign out, for the Browser panel's sessions on this computer. Save and import use the
 * window's own channel (`ipcMain`), which an agent's `milagre desktop` command can't reach; only the list of imported
 * sites and Sign out go on `shared`, the one the host sees.
 * @param {{ shared: Pick<Electron.IpcMain, "handle">; window: () => Electron.BrowserWindow | null; invoke: (method: string, args: unknown[]) => Promise<any> }} options
 */
function startBrowserLogins({ shared, window, invoke }) {
  const host = () => {
    const current = window();
    return current && !current.isDestroyed() ? current.webContents : null;
  };
  const electron = require("electron");
  const { BROWSER_PARTITION } = require("./browser-guests.cjs");
  const { createSessionImport, handleSessionImport } = require("./browser-session-import.cjs");
  const session = () => electron.session.fromPartition(BROWSER_PARTITION);
  const dataDir = electron.app.getPath("userData");
  const capture = createLoginCapture({
    host,
    isPanelPage: (contents) => contents.getType() === "webview" && contents.session === session(),
    vault: { check: (login) => invoke("secrets:login-check", [login]), save: (login) => invoke("secrets:save-login", [login]) },
    dataDir,
  });
  const importer = createSessionImport({ session, dataDir });
  handleLoginCapture(electron.ipcMain, capture, host);
  require("./browser-remote-sessions.cjs").handleClearSignIns(shared, {
    fromPartition: (partition) => electron.session.fromPartition(partition),
    localPartition: BROWSER_PARTITION,
    guests: () => electron.webContents.getAllWebContents().filter((contents) => contents.getType() === "webview"),
    onLocalCleared: () => importer.cleared(),
  });
  handleSessionImport({ window: electron.ipcMain, shared }, importer, (url) => electron.shell.openExternal(url), host);
  return { capture, importer };
}

module.exports = { createLoginCapture, handleLoginCapture, startBrowserLogins, savableOrigin, PAGE_WRITES, PAGE_READS };
