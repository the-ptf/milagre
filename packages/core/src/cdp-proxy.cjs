const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { randomBytes, randomUUID } = require("node:crypto");
const { WebSocketServer } = require("ws");

// whose only debugger is Electron's webContents.debugger. It answers like a browser started with
const PAGE_ID = /^[A-F0-9]{32}$/;
const MAX_MESSAGE = 4 * 1024 * 1024;
const OUT_OF_PAGE = /^(Target|Browser|SystemInfo|Tethering|Storage)\./;
const COOKIES = /^Network\.(getCookies|getAllCookies|setCookies?|deleteCookies|clearBrowserCookies)$/;
const MAX_FILE = 4 * 1024 * 1024 * 1024;
const MAX_FILES = 256;
const MAX_STORED = 2 * MAX_FILE;
const FILE_NAME = /^[^/\\\0]{1,200}$/;
const PAGE_SCHEMES = new Set(["http:", "https:", "about:"]);
const scheme = (url) => {
  try {
    return new URL(String(url)).protocol;
  } catch {
    return "";
  }
};

/**
 * @param {{
 *   product: string;
 *   pages: () => { id: string; title: string; url: string }[];
 *   session: (pageId: string) => { send(method: string, params?: object): Promise<unknown>; onEvent(listener: (method: string, params: unknown, sessionId?: string) => void): () => void; release(): void } | null;
 *   limits?: { files: number; bytes: number };
 * }} options
 */
function createCdpProxy({ product, pages, session, limits = { files: MAX_FILES, bytes: MAX_STORED } }) {
  const token = randomBytes(24).toString("hex");
  const remoteToken = randomBytes(24).toString("hex");
  const browserId = randomUUID();
  let port = 0;
  const sockets = new Set();
  const loopbackHost = () => `127.0.0.1:${port}`;
  const fromLoopback = (host) => typeof host === "string" && /^127\.0\.0\.1:\d{1,5}$/.test(host);
  const prefixes = [
    { prefix: `/${token}`, remote: false },
    { prefix: `/${remoteToken}`, remote: true },
  ];
  const routeOf = (url) => prefixes.find(({ prefix }) => url === prefix || url.startsWith(`${prefix}/`)) ?? null;
  const json = (response, status, value) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify(value));
  };
  /** @type {Promise<string> | null} */
  let uploadsReady = null;
  let uploads = "";
  const uploadFolder = () => (uploadsReady ??= fs.promises.mkdtemp(path.join(os.tmpdir(), "milagre-browser-uploads-")).then((folder) => (uploads = folder)));
  const uploaded = (file) => Boolean(uploads) && typeof file === "string" && path.resolve(file).startsWith(uploads + path.sep);
  const stored = { files: 0, bytes: 0 };
  async function receive(request, response, name) {
    const size = Number(request.headers["content-length"]);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE) return json(response, 413, { error: "too large" });
    if (stored.files >= limits.files || stored.bytes + size > limits.bytes) return json(response, 413, { error: "too many files on this page's computer" });
    stored.files++;
    stored.bytes += size;
    try {
      await place(request, response, name, size);
    } catch (error) {
      stored.files--;
      stored.bytes -= size;
      throw error;
    }
  }
  async function place(request, response, name, size) {
    const folder = path.join(await uploadFolder(), randomBytes(8).toString("hex"));
    await fs.promises.mkdir(folder, { mode: 0o700 });
    const file = path.join(folder, name);
    let received = 0;
    request.on("data", (chunk) => {
      received += chunk.length;
      if (received > size) request.destroy(new Error("More than its Content-Length."));
    });
    try {
      await pipeline(request, fs.createWriteStream(file, { flags: "wx", mode: 0o600 }));
      if (received !== size) throw new Error("The upload ended early.");
    } catch (error) {
      await fs.promises.rm(folder, { recursive: true, force: true });
      if (!response.headersSent) json(response, 400, { error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    json(response, 200, { path: file });
  }
  const server = http.createServer((request, response) => {
    if (!fromLoopback(request.headers.host)) return json(response, 403, { error: "forbidden" });
    const url = request.url ?? "";
    const route = routeOf(url);
    if (!route) return json(response, request.method === "GET" ? 404 : 403, { error: request.method === "GET" ? "not found" : "forbidden" });
    const { prefix } = route;
    if (request.method === "PUT" && url.startsWith(`${prefix}/files/`) && !request.headers.origin) {
      let name = "";
      try {
        name = decodeURIComponent(url.slice(`${prefix}/files/`.length));
      } catch {}
      if (!FILE_NAME.test(name) || name === "." || name === "..") return json(response, 400, { error: "bad file name" });
      receive(request, response, name).catch((error) => {
        if (!response.headersSent) json(response, 500, { error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    if (request.method !== "GET") return json(response, 403, { error: "forbidden" });
    if (url === `${prefix}/json/version`)
      return json(response, 200, {
        Browser: product,
        "Protocol-Version": "1.3",
        webSocketDebuggerUrl: `ws://${loopbackHost()}${prefix}/devtools/browser/${browserId}`,
      });
    if (url === `${prefix}/json/list` || url === `${prefix}/json`)
      return json(
        response,
        200,
        pages().map((page) => ({
          id: page.id,
          type: "page",
          title: page.title,
          url: page.url,
          webSocketDebuggerUrl: `ws://${loopbackHost()}${prefix}/devtools/page/${page.id}`,
        })),
      );
    json(response, 404, { error: "not found" });
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  server.on("upgrade", (request, socket, head) => {
    const route = routeOf(request.url ?? "");
    const pageId = (route && new RegExp(`^${route.prefix}/devtools/page/([A-F0-9]{32})$`).exec(request.url ?? "")?.[1]) || "";
    const page = pageId && pages().some((item) => item.id === pageId) ? session(pageId) : null;
    if (!fromLoopback(request.headers.host) || request.headers.origin || !page || !route) {
      page?.release();
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => bridge(ws, pageId, page, route.remote));
  });

  /** What a host on another computer may not ask of a page here: this computer's files, or where downloads land. */
  function remoteRefusal(method, params) {
    if (method === "Page.setDownloadBehavior") return "Downloads stay where this computer puts them.";
    if (method === "Page.navigate" && !PAGE_SCHEMES.has(scheme(params.url))) return "Only web pages open from another computer.";
    if (method === "DOM.setFileInputFiles" && !(Array.isArray(params.files) && params.files.every(uploaded)))
      return "Send the file to this computer first: only files sent here can be picked.";
    if (method === "Input.dispatchDragEvent" && Array.isArray(params.data?.files) && params.data.files.length)
      return "Files can't be dragged in from another computer.";
    return null;
  }

  function bridge(ws, pageId, page, remote) {
    ws.pageId = pageId;
    sockets.add(ws);
    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const off = page.onEvent((method, params, sessionId) => {
      if (!sessionId) send({ method, params });
    });
    ws.on("message", (data) => {
      let message;
      try {
        message = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!Number.isSafeInteger(message?.id) || typeof message.method !== "string") return;
      const refuse = (reason) => send({ id: message.id, error: { code: -32601, message: reason } });
      if (message.sessionId !== undefined) return refuse("Sessions are not available on a Browser panel page.");
      if (OUT_OF_PAGE.test(message.method) || COOKIES.test(message.method)) return refuse(`${message.method} is not available on a Browser panel page.`);
      const params = message.params && typeof message.params === "object" ? message.params : {};
      const refusal = remote ? remoteRefusal(message.method, params) : null;
      if (refusal) return refuse(refusal);
      page.send(message.method, params).then(
        (result) => send({ id: message.id, result: result ?? {} }),
        (error) => send({ id: message.id, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } }),
      );
    });
    ws.on("close", () => {
      sockets.delete(ws);
      off();
      page.release();
    });
  }

  return {
    async start() {
      if (port) return { port, token, remoteToken, browserId };
      await /** @type {Promise<void>} */ (
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => resolve());
        })
      );
      const address = server.address();
      port = address && typeof address === "object" ? address.port : 0;
      return { port, token, remoteToken, browserId };
    },
    drop(pageId) {
      if (!PAGE_ID.test(pageId)) return;
      for (const ws of sockets) if (ws.pageId === pageId) ws.close(1001, "page closed");
    },
    async close() {
      for (const ws of sockets) ws.terminate();
      server.closeAllConnections?.();
      await /** @type {Promise<void>} */ (new Promise((resolve) => server.close(() => resolve())));
      const folder = uploadsReady && (await uploadsReady.catch(() => null));
      if (folder) await fs.promises.rm(folder, { recursive: true, force: true });
    },
  };
}

module.exports = { createCdpProxy };
