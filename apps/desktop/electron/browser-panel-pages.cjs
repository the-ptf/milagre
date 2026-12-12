// @ts-check
const { randomBytes } = require("node:crypto");
const { createCdpProxy } = require("@milagre/core/cdp-proxy");
const { pageInput } = require("./browser-panel-input.cjs");

const OPEN = { command: () => null, event: (_contentsId, _method, params) => params };

/**
 * @param {{
 *   fromId: (id: number) => Electron.WebContents | undefined;
 *   publish: (request: { port?: number; prefix?: string; remotePrefix?: string; pages: { id: string; chatId: string; title: string; url: string }[] }) => Promise<unknown>;
 *   product?: string;
 *   guard?: { command(contentsId: number, method: string, params: unknown): string | null | Promise<string | null>; begin?(contentsId: number): unknown; after?(contentsId: number, method: string, params: unknown, started: any): string | null | Promise<string | null>; event(contentsId: number, method: string, params: unknown): unknown };
 * }} options
 */
function createBrowserPanelPages({ fromId, publish, guard = OPEN, product = `Milagre Browser panel (Electron ${process.versions.electron ?? ""})` }) {
  /** @type {Map<number, { pageId: string; chatKey: string; host: Electron.WebContents; users: number; ours: boolean; off: () => void }>} */
  const pages = new Map();
  const live = () =>
    [...pages.entries()].flatMap(([contentsId, page]) => {
      const guest = fromId(contentsId);
      return guest && !guest.isDestroyed() ? [{ contentsId, guest, ...page }] : [];
    });
  const proxy = createCdpProxy({
    product,
    pages: () => live().map(({ pageId, guest }) => ({ id: pageId, title: guest.getTitle(), url: guest.getURL() })),
    session: (pageId) => {
      const found = live().find((page) => page.pageId === pageId);
      if (!found) return null;
      const { guest, contentsId, host } = found;
      const record = /** @type {NonNullable<ReturnType<typeof pages.get>>} */ (pages.get(contentsId));
      const debug = guest.debugger;
      if (!debug.isAttached()) {
        debug.attach("1.3");
        record.ours = true;
      }
      record.users++;
      if (record.users === 1 && !host.isDestroyed()) host.send("browser-panel:viewed", { from: contentsId, viewed: true });
      let released = false;
      /** @param {string} method @param {unknown} params @param {string} [sessionId] @returns {Promise<any>} */
      const sendToPage = (method, params, sessionId) => {
        if (!sessionId && (method === "Emulation.setDeviceMetricsOverride" || method === "Emulation.clearDeviceMetricsOverride")) {
          const { width, height } = /** @type {{ width?: unknown; height?: unknown }} */ (params ?? {});
          const viewport =
            method === "Emulation.setDeviceMetricsOverride" && Number.isInteger(width) && Number.isInteger(height)
              ? { width: Number(width), height: Number(height) }
              : null;
          if (!host.isDestroyed()) host.send("browser-panel:viewed", { from: contentsId, viewed: true, viewport });
          return Promise.resolve({});
        }
        if (!sessionId && method === "Page.reload") {
          if (guest.isDestroyed()) return Promise.reject(new Error("The page is gone."));
          if (/** @type {{ ignoreCache?: unknown }} */ (params ?? {}).ignoreCache === true) guest.reloadIgnoringCache();
          else guest.reload();
          return Promise.resolve({});
        }
        // Text and keys sent through a webview's debugger go to what has the focus in Milagre's window, often the
        // Chat composer, so they go to the page itself (browser-panel-input.cjs).
        const typed = sessionId ? null : pageInput(guest, method, params);
        if (typed) return typed;
        return debug.sendCommand(method, params, sessionId);
      };
      return {
        send(method, params, sessionId) {
          const verdict = guard.command(contentsId, method, params);
          const started = guard.begin?.(contentsId);
          const forward = () =>
            sendToPage(method, params, sessionId).then(async (result) => {
              const late = await guard.after?.(contentsId, method, params, started);
              if (late) throw new Error(late);
              return result;
            });
          if (verdict && typeof verdict === "object") return verdict.then((refused) => (refused ? Promise.reject(new Error(refused)) : forward()));
          if (verdict) return Promise.reject(new Error(verdict));
          return forward();
        },
        onEvent(listener) {
          /** @param {unknown} _event @param {string} method @param {unknown} params @param {string} [sessionId] */
          let waiting = 0;
          let chain = Promise.resolve();
          const handler = (_event, method, params, sessionId) => {
            const shown = guard.event(contentsId, method, params);
            if (!waiting && !(shown && typeof (/** @type {any} */ (shown).then) === "function")) {
              if (shown) listener(method, shown, sessionId);
              return;
            }
            waiting++;
            chain = chain
              .then(() => shown)
              .then((value) => {
                if (value) listener(method, value, sessionId);
              })
              .catch(() => {})
              .finally(() => waiting--);
          };
          debug.on("message", handler);
          return () => debug.removeListener("message", handler);
        },
        release() {
          if (released) return;
          released = true;
          record.users--;
          if (record.users === 0 && !host.isDestroyed()) host.send("browser-panel:viewed", { from: contentsId, viewed: false });
          if (record.users <= 0 && record.ours && !guest.isDestroyed()) {
            record.ours = false;
            try {
              debug.detach();
            } catch {}
          }
        },
      };
    },
  });

  let endpoint = /** @type {Promise<{ port: number; token: string; remoteToken: string }> | null} */ (null);
  let timer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
  let sent = "";
  function schedule(force = false) {
    if (force) sent = "";
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void send();
    }, 250);
  }
  async function send() {
    const list = live().map(({ pageId, chatKey, guest }) => ({
      id: pageId,
      chatId: chatKey,
      title: guest.getTitle().slice(0, 300),
      url: guest.getURL().slice(0, 2048),
    }));
    if (!list.length) {
      if (sent && sent !== "[]") await publish({ pages: [] }).catch(() => {});
      sent = "[]";
      return;
    }
    endpoint ??= proxy.start();
    const { port, token, remoteToken } = await endpoint;
    const request = { port, prefix: `/${token}`, remotePrefix: `/${remoteToken}`, pages: list };
    const key = JSON.stringify(request);
    if (key === sent) return;
    sent = key;
    await publish(request).catch(() => {
      sent = "";
    });
  }

  return {
    /**
     * The renderer's Browser panel pages in `host`: each webview's webContents id and the Chat it belongs to. Only
     * webviews of that window count; the rest are ignored.
     * @param {Electron.WebContents} host
     * @param {unknown} list
     */
    setPages(host, list) {
      const wanted = new Map();
      for (const item of Array.isArray(list) ? list.slice(0, 128) : []) {
        const contentsId = Number(item?.contentsId);
        const chatKey = typeof item?.chatKey === "string" && item.chatKey.length <= 1024 ? item.chatKey : "";
        const guest = Number.isSafeInteger(contentsId) ? fromId(contentsId) : undefined;
        if (!chatKey || !guest || guest.isDestroyed() || guest.getType() !== "webview" || guest.hostWebContents !== host) continue;
        wanted.set(contentsId, { chatKey, guest });
      }
      for (const [contentsId, page] of pages)
        if (page.host === host && !wanted.has(contentsId)) {
          pages.delete(contentsId);
          page.off();
          proxy.drop(page.pageId);
        }
      for (const [contentsId, { chatKey, guest }] of wanted) {
        const known = pages.get(contentsId);
        if (known) {
          known.chatKey = chatKey;
          continue;
        }
        const changed = () => schedule();
        const destroyed = () => {
          const page = pages.get(contentsId);
          pages.delete(contentsId);
          if (page) proxy.drop(page.pageId);
          schedule();
        };
        const events = /** @type {const} */ (["page-title-updated", "did-navigate", "did-navigate-in-page"]);
        for (const event of events) guest.on(/** @type {any} */ (event), changed);
        guest.once("destroyed", destroyed);
        const off = () => {
          for (const event of events) guest.removeListener(/** @type {any} */ (event), changed);
          guest.removeListener("destroyed", destroyed);
        };
        pages.set(contentsId, { pageId: randomBytes(16).toString("hex").toUpperCase(), chatKey, host, users: 0, ours: false, off });
      }
      schedule();
    },
    closePage(chatKey, targetId) {
      if (typeof targetId !== "string") return false;
      const match = /^panel-[a-f0-9]{24}:([A-F0-9]{32})$/.exec(targetId);
      if (!match) return false;
      const page = live().find((item) => item.pageId === match[1] && item.chatKey === chatKey);
      if (!page || page.host.isDestroyed()) return false;
      page.host.send("browser-panel:close-page", { contentsId: page.contentsId, chatKey });
      return true;
    },
    republish: () => schedule(true),
    close: () => proxy.close(),
  };
}

module.exports = { createBrowserPanelPages };
