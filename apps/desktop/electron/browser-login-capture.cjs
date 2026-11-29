// @ts-check
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const HELD_MS = 5 * 60 * 1000;
const MAX_NEVER = 500;
/** CDP methods that type into a page or run code in it: after one, a password on that page may not be the person's. */
const PAGE_WRITES = /^(Input\.|Runtime\.(evaluate|callFunctionOn)$|DOM\.(setAttributeValue|setNodeValue|setOuterHTML|setFileInputFiles)$)/;

/** A site Save login may offer: https, or http on this computer. */
function savableOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
}

/**
 * Save login for the Browser panel: a sign-in the person submits on a panel page becomes an offer in the window, and the
 * password waits here, in the main process, until they save or dismiss it. Nothing is offered on a page an agent typed
 * into or ran code in since it last loaded, nor for a site the person said never to, nor when the vault already holds
 * that same login. The window gets the site and the username, never the password.
 * @param {{
 *   host: () => Electron.WebContents | null;
 *   isPanelPage: (contents: Electron.WebContents) => boolean;
 *   vault: { check(login: { origin: string; username: string; password: string }): Promise<{ state: "new" | "same" | "changed" }>; save(login: { origin: string; username: string; password: string; projectPath?: string }): Promise<{ name: string; replaced: boolean }> };
 *   dataDir: string;
 *   now?: () => number;
 * }} options
 */
function createLoginCapture({ host, isPanelPage, vault, dataDir, now = Date.now }) {
  const touched = new Set();
  const held = new Map();
  const file = path.join(dataDir, "browser-save-login-never.json");
  let never = null;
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

  return {
    /** Called for every CDP command sent to a panel page: one that writes to the page marks it. @param {number} contentsId @param {string} method */
    command(contentsId, method) {
      if (PAGE_WRITES.test(method)) touched.add(contentsId);
    },
    /** A new document in the page's top frame: what was typed into the last one no longer counts. @param {number} contentsId */
    loaded(contentsId) {
      touched.delete(contentsId);
    },
    /**
     * A sign-in a page's preload saw the person submit.
     * @param {Electron.WebContents} sender
     * @param {unknown} candidate
     */
    async candidate(sender, candidate) {
      if (!isPanelPage(sender) || touched.has(sender.id)) return null;
      const { origin, username, password } = /** @type {any} */ (candidate ?? {});
      if (typeof origin !== "string" || typeof username !== "string" || typeof password !== "string") return null;
      if (!password || password.length > 1000 || username.length > 500 || !savableOrigin(origin)) return null;
      let pageOrigin = null;
      try {
        pageOrigin = new URL(sender.getURL()).origin;
      } catch {}
      if (pageOrigin !== origin || (await readNever()).has(origin)) return null;
      const { state } = await vault.check({ origin, username, password });
      if (state === "same") return null;
      const token = randomUUID();
      const timer = setTimeout(() => drop(token), HELD_MS);
      timer.unref?.();
      held.set(token, { origin, username, password, timer, at: now() });
      const offer = { from: sender.id, token, origin, username, update: state === "changed" };
      host()?.send("browser-panel:save-login", offer);
      return offer;
    },
    /** @param {string} token @param {{ projectPath?: string }} [options] */
    async save(token, { projectPath } = {}) {
      const entry = drop(token);
      if (!entry) throw new Error("That sign-in is no longer waiting. Sign in again to save it.");
      return vault.save({ origin: entry.origin, username: entry.username, password: entry.password, ...(projectPath ? { projectPath } : {}) });
    },
    /** @param {string} token */
    dismiss(token) {
      return { dismissed: Boolean(drop(token)) };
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
 * The window's side of Save login: a page's preload reports a sign-in, and the window saves, dismisses or never offers it.
 * @param {Pick<Electron.IpcMain, "on" | "handle">} ipcMain
 * @param {ReturnType<typeof createLoginCapture>} capture
 */
function handleLoginCapture(ipcMain, capture) {
  ipcMain.on("browser-panel:login-candidate", (event, candidate) => {
    void capture.candidate(event.sender, candidate).catch((error) => console.warn("Save login:", error.message));
  });
  ipcMain.handle("browser-panel:save-login", (_event, token, options) => capture.save(String(token), options ?? {}));
  ipcMain.handle("browser-panel:dismiss-login", (_event, token) => capture.dismiss(String(token)));
  ipcMain.handle("browser-panel:never-save-login", (_event, token) => capture.never(String(token)));
}

/**
 * Save login and importing sign-ins, for the Browser panel's own session on this computer. Their channels are the
 * window's own (`ipcMain`), which an agent's `milagre desktop` command can't reach; only the list of imported sites goes
 * on `shared`, the one the host sees.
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
  const ipc = { window: electron.ipcMain, shared };
  const openExternal = (url) => electron.shell.openExternal(url);
  const capture = createLoginCapture({
    host,
    isPanelPage: (contents) => contents.getType() === "webview" && contents.session === session(),
    vault: { check: (login) => invoke("secrets:login-check", [login]), save: (login) => invoke("secrets:save-login", [login]) },
    dataDir,
  });
  handleLoginCapture(ipc.window, capture);
  handleSessionImport(ipc, createSessionImport({ session, dataDir }), openExternal);
  return capture;
}

module.exports = { createLoginCapture, handleLoginCapture, startBrowserLogins, savableOrigin, PAGE_WRITES };
