// @ts-check
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { classify, screen, hideRecent, grayFrame, SHOWN, VISUAL, POSTED } = require("./browser-page-guard.cjs");

const HELD_MS = 5 * 60 * 1000;
/** A page with a password whose frames haven't reported for this long counts as showing it: they report twice a second. */
const STALE_MS = 1500;
const MAX_NEVER = 500;
/** A site Save login may offer: https, or http on this computer. */
function savableOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
}

/** @param {Electron.WebFrameMain | null | undefined} frame */
const frameKey = (frame) => (frame ? `${frame.processId}:${frame.routingId}` : "");

/**
 * Asks the frames of a page that had a password typed or filled whether it shows as text now; no answer in time counts
 * as shown.
 * @param {Electron.WebContents | undefined} guest @param {Set<string>} frames
 * @param {Map<string, (contentsId: number, frame: string, shown: boolean) => void>} answers
 */
function askFrames(guest, frames, answers, timeoutMs = 500) {
  return new Promise((resolve) => {
    const targets = guest && !guest.isDestroyed() ? guest.mainFrame.framesInSubtree.filter((frame) => frames.has(frameKey(frame))) : [];
    if (!guest || !targets.length) return resolve(false);
    const nonce = randomUUID();
    const waiting = new Set(targets.map(frameKey));
    const done = (shown) => {
      answers.delete(nonce);
      clearTimeout(timer);
      resolve(shown);
    };
    const timer = setTimeout(() => done(true), timeoutMs);
    answers.set(nonce, (contentsId, frame, shown) => {
      if (contentsId !== guest.id || !waiting.has(frame)) return;
      if (shown) return done(true);
      waiting.delete(frame);
      if (!waiting.size) done(false);
    });
    for (const frame of targets) frame.send("browser-panel:password-shown?", nonce);
  });
}

const fingerprint = ({ origin, username, password }) => createHash("sha256").update(`${origin}\n${username}\n${password}`).digest("hex");

/**
 * Save login for the Browser panel, and the rule that keeps a password the person types out of agents' reach.
 * - A sign-in the person submits on a panel page becomes an offer in the window; the password waits here, in the main
 *   process, until they save or dismiss it. The window gets the site and the username, never the password.
 * - Nothing is offered on a page an agent typed into or ran code in since it last loaded, nor once the page has moved on
 *   while the offer was being prepared, nor for a site the person said never to.
 * - While a password the person typed (or Milagre filled) is on a page, agents can't run code there or read its fields,
 *   and a request it sends meanwhile goes to them without its body. Typing a password on a page an agent ran code in
 *   since it loaded warns the person, since that code may still be listening.
 * @param {{
 *   host: () => Electron.WebContents | null;
 *   isPanelPage: (contents: Electron.WebContents) => boolean;
 *   vault: { check(login: { origin: string; username: string }): Promise<{ exists: boolean }>; save(login: { origin: string; username: string; password: string; projectPath?: string }): Promise<{ name: string; replaced: boolean }> };
 *   dataDir: string;
 *   now?: () => number;
 *   ask?: (contentsId: number, frames: Set<string>) => Promise<boolean>;
 *   isGuest?: (contents: Electron.WebContents) => boolean;
 * }} options
 */
function createLoginCapture({ host, isPanelPage, vault, dataDir, now = Date.now, ask = async () => true, isGuest = isPanelPage }) {
  const pages = new Map();
  const held = new Map();
  const seen = new Set();
  const file = path.join(dataDir, "browser-save-login-never.json");
  /** @type {Set<string> | null} */
  let never = null;
  const page = (contentsId) => {
    if (!pages.has(contentsId))
      pages.set(contentsId, {
        generation: 0,
        touched: false,
        code: false,
        standing: false,
        typed: false,
        frames: new Set(),
        shownIn: new Set(),
        doc: 0,
        reveals: 0,
        reports: new Map(),
        tracing: false,
        traceTainted: false,
        closedStreams: new Set(),
        typedDocs: new Set(),
        get shown() {
          return this.shownIn.size > 0;
        },
        get exposed() {
          if (this.shown) return true;
          if (!this.typed) return false;
          if (this.frames.size === 0) return true;
          for (const frame of this.frames) if (now() - (this.reports.get(frame) ?? -Infinity) > STALE_MS) return true;
          return false;
        },
        redacted: new Set(),
        recent: [],
        recentFullAt: -Infinity,
        bodiesClosed: false,
      });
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
  const protect = (state) => {
    if (!state.typed) hideRecent(state, now());
    if (state.tracing) state.traceTainted = true;
    state.typed = true;
    state.typedDocs.add(state.doc);
    if (state.typedDocs.size > 20) state.typedDocs.delete(state.typedDocs.values().next().value);
  };
  /** Shown now, by what the frames last said or, failing that, by asking them; a password on the page no frame has reported counts as shown. */
  const exposure = (contentsId, state) => {
    if (state.shown || (state.typed && state.frames.size === 0)) return Promise.resolve(SHOWN);
    return ask(contentsId, state.frames).then(
      (shown) => (shown ? SHOWN : null),
      () => SHOWN,
    );
  };

  return {
    /**
     * Every CDP command sent to a panel page passes here first: a write marks the page, and the message comes back for
     * one refused while a password is on it. A screenshot or accessibility read waits for the page's frames to say the
     * password doesn't show as text right now.
     * @param {number} contentsId @param {string} method @param {unknown} [params]
     * @returns {string | null | Promise<string | null>}
     */
    command(contentsId, method, params) {
      const state = page(contentsId);
      const { refused, write, code, standing, fill, visual } = classify(method, params, state);
      if (refused) return refused;
      if (visual) return exposure(contentsId, state);
      if (standing) state.standing = true;
      if (code) state.code = true;
      if (fill === "password") protect(state);
      if (method === "Tracing.start") state.tracing = true;
      if (write) {
        state.touched = true;
        state.generation++;
      }
      return null;
    },
    /**
     * Where a command started: the page's document and how many times a password showed as text there so far.
     * @param {number} contentsId
     */
    begin(contentsId) {
      const state = page(contentsId);
      return { doc: state.doc, reveals: state.reveals };
    },
    /**
     * Checked again once a command has its answer. A screenshot or accessibility read from a document that had a
     * password is dropped if the password showed as text at any point since it started, if the page moved on meanwhile,
     * or if it shows now; a request body is dropped if its request is hidden by then.
     * @param {number} contentsId @param {string} method @param {unknown} params @param {{ doc: number; reveals: number }} [started]
     * @returns {null | string | Promise<string | null>}
     */
    after(contentsId, method, params, started) {
      const state = page(contentsId);
      if (method === "Network.getRequestPostData") {
        const id = String(/** @type {any} */ (params)?.requestId);
        return state.typed || state.bodiesClosed || state.redacted.has(id) ? POSTED : null;
      }
      if (!VISUAL.test(method)) return null;
      const from = started ?? { doc: state.doc, reveals: state.reveals };
      if (!state.typedDocs.has(from.doc) && !state.typed) return null;
      const moved = () => from.doc !== state.doc || state.reveals !== from.reveals;
      if (moved()) return SHOWN;
      return exposure(contentsId, state).then((verdict) => verdict ?? (moved() || state.exposed ? SHOWN : null));
    },
    /** A CDP event from a panel page, as an agent may see it, or null. @param {number} contentsId @param {string} method @param {unknown} params */
    event(contentsId, method, params) {
      const state = page(contentsId);
      const shown = screen(method, params, state);
      if (shown !== params || !state.typed || !(method === "Page.screencastFrame" || method.startsWith("Accessibility."))) return shown;
      const from = { doc: state.doc, reveals: state.reveals };
      const hidden = () => (method === "Page.screencastFrame" ? grayFrame(/** @type {any} */ (params)) : null);
      return exposure(contentsId, state).then((verdict) =>
        verdict || from.doc !== state.doc || from.reveals !== state.reveals || state.exposed ? hidden() : params,
      );
    },
    /** A new document in the page's top frame. @param {number} contentsId */
    loaded(contentsId) {
      const state = page(contentsId);
      state.generation++;
      state.touched = false;
      state.code = false;
      state.typed = false;
      state.doc++;
      state.frames.clear();
      state.shownIn.clear();
      state.reports.clear();
    },
    /** The page closed. @param {number} contentsId */
    gone(contentsId) {
      pages.delete(contentsId);
    },
    /**
     * A password field in one of the page's frames took input: the person's typing (`trusted`), or a saved-login fill.
     * @param {Electron.WebContents} sender @param {string} frame @param {{ trusted?: unknown }} [report]
     */
    typed(sender, frame, report) {
      if (!isGuest(sender)) return;
      const state = page(sender.id);
      state.frames.add(frame);
      if (report?.trusted !== true) return;
      protect(state);
      if (state.code || state.standing) host()?.send("browser-panel:password-warning", { from: sender.id, standing: state.standing });
    },
    /** Whether a frame shows that password as text now. @param {Electron.WebContents} sender @param {string} frame @param {boolean} shown */
    shown(sender, frame, shown) {
      if (!isGuest(sender)) return;
      const state = page(sender.id);
      state.reports.set(frame, now());
      if (shown) {
        if (!state.shownIn.size) state.reveals++;
        state.shownIn.add(frame);
      } else state.shownIn.delete(frame);
    },
    /**
     * A sign-in a page's preload saw the person submit, from the page's top frame.
     * @param {Electron.WebContents} sender
     * @param {unknown} candidate
     * @param {Electron.WebFrameMain | null} [frame]
     */
    async candidate(sender, candidate, frame) {
      if (!isPanelPage(sender) || !frame || frame !== sender.mainFrame) return null;
      const state = page(sender.id);
      const generation = state.generation;
      if (!agentFree(state)) return null;
      const { origin, username, password } = /** @type {any} */ (candidate ?? {});
      if (typeof origin !== "string" || typeof username !== "string" || typeof password !== "string") return null;
      if (!password || password.length > 1000 || username.length > 500 || !savableOrigin(origin)) return null;
      /** @type {string | null} */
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
    /** Saves the offer; if the vault refuses, it stays waiting so the card can try again. @param {string} token @param {{ projectPath?: string }} [options] */
    async save(token, { projectPath } = {}) {
      const entry = held.get(token);
      if (!entry) throw new Error("That sign-in is no longer waiting. Sign in again to save it.");
      if (entry.saving) throw new Error("That sign-in is already being saved.");
      entry.saving = true;
      try {
        const result = await vault.save({ origin: entry.origin, username: entry.username, password: entry.password, ...(projectPath ? { projectPath } : {}) });
        drop(token);
        seen.add(fingerprint(entry));
        return result;
      } finally {
        entry.saving = false;
      }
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
      for (const site of sites) {
        if (sites.size <= MAX_NEVER) break;
        sites.delete(site);
      }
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
function handleLoginCapture(ipcMain, capture, host, answers = new Map()) {
  const fromWindow = (event) => {
    if (event.sender !== host()) throw new Error("Only the Milagre window can save a login.");
  };
  ipcMain.on("browser-panel:password-typed", (event, report) => capture.typed(event.sender, frameKey(event.senderFrame), report));
  ipcMain.on("browser-panel:password-shown", (event, report) => {
    if (report?.nonce === undefined) capture.shown(event.sender, frameKey(event.senderFrame), report?.shown === true);
    else answers.get(String(report.nonce))?.(event.sender.id, frameKey(event.senderFrame), report?.shown === true);
  });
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
  const { handleClearSignIns } = require("./browser-remote-sessions.cjs");
  const session = () => electron.session.fromPartition(BROWSER_PARTITION);
  const dataDir = electron.app.getPath("userData");
  const answers = new Map();
  const capture = createLoginCapture({
    ask: (contentsId, frames) => askFrames(electron.webContents.fromId(contentsId), frames, answers),
    host,
    isPanelPage: (contents) => contents.getType() === "webview" && contents.session === session(),
    isGuest: (contents) => contents.getType() === "webview" && contents.hostWebContents === host(),
    vault: { check: (login) => invoke("secrets:login-check", [login]), save: (login) => invoke("secrets:save-login", [login]) },
    dataDir,
  });
  const importer = createSessionImport({
    session,
    dataDir,
    appIcon: async (appPath) => (await electron.nativeImage.createThumbnailFromPath(appPath, { width: 32, height: 32 })).toDataURL(),
  });
  handleLoginCapture(electron.ipcMain, capture, host, answers);
  handleClearSignIns(shared, {
    fromPartition: (partition) => electron.session.fromPartition(partition),
    localPartition: BROWSER_PARTITION,
    guests: () => electron.webContents.getAllWebContents().filter((contents) => contents.getType() === "webview"),
    onLocalCleared: () => importer.cleared(),
    exclusive: (fn) => importer.exclusive(fn),
  });
  handleSessionImport({ window: electron.ipcMain, shared }, importer, (url) => electron.shell.openExternal(url), host);
  return { capture, importer };
}

module.exports = { createLoginCapture, handleLoginCapture, startBrowserLogins, askFrames };
