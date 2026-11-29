const { execFile: execFileCallback } = require("node:child_process");
const { promisify } = require("node:util");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { parseLsof } = require("./agents/ports.cjs");
const { ownerTokenIn } = require("./browser-owner.cjs");

// capture. Only Chromium browser processes started with --remote-debugging-port qualify; a browser
const PORT_ARG = /(?:^|\s)--remote-debugging-port=(\d{1,5})(?=\s|$)/;
const PAGE_ID = /^[A-Fa-f0-9]{32}$/;
const BROWSER_PATH = /\/devtools\/browser\/([A-Za-z0-9-]{8,64})$/;
const LOOPBACK = new Map([
  ["127.0.0.1", "127.0.0.1"],
  ["::1", "[::1]"],
  ["localhost", "127.0.0.1"],
]);
const MAX_CANDIDATES = 16;
const MAX_FRAME = 1536 * 1024;
const MAX_MESSAGE = 4 * 1024 * 1024;
const BUTTON_BITS = { left: 1, right: 2, middle: 4, none: 0 };

function parseProcesses(output) {
  const processes = [],
    candidates = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]),
      ppid = Number(match[2]),
      args = match[3] ?? "";
    processes.push({ pid, ppid });
    const port = PORT_ARG.exec(args);
    if (port && !/(?:^|\s)--type=/.test(args) && Number(port[1]) <= 65535 && candidates.length < MAX_CANDIDATES)
      candidates.push({ pid, port: Number(port[1]), process: createHash("sha256").update(args).digest("hex").slice(0, 16) });
  }
  return { processes, candidates };
}
function productName(value) {
  const [name, version] = String(value ?? "").split("/");
  const label = { HeadlessChrome: "Headless Chrome", Edg: "Edge", Chrome: "Chrome", Chromium: "Chromium" }[name] ?? (name ? name.slice(0, 40) : "Browser");
  const major = /^(\d{1,4})/.exec(version ?? "")?.[1];
  return major ? `${label} ${major}` : label;
}
function unescape(value) {
  return String(value ?? "").replace(
    /&(amp|lt|gt|quot|#39|#x27);/g,
    (_match, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" })[name],
  );
}
function visiblePage(page) {
  return page?.type === "page" && typeof page.id === "string" && PAGE_ID.test(page.id) && !/^(devtools|chrome-extension):/.test(String(page.url ?? ""));
}

async function readJson(fetcher, url, limit) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(1500), redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("DevTools endpoint refused.");
  }
  const reader = response.body.getReader(),
    chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Error("DevTools response too large.");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Each candidate's loopback DevTools listener by pid. `lsof` runs only for processes not seen listening yet: a process keeps its port for life. */
function createListeners() {
  let known = new Map();
  const keyOf = (candidate) => `${candidate.pid} ${candidate.process}`;
  return async (candidates, run) => {
    const unknown = candidates.filter((candidate) => !known.has(keyOf(candidate)));
    let rows = [];
    if (unknown.length) {
      try {
        rows = parseLsof((await run("lsof", ["-nP", "-a", "-p", unknown.map((item) => item.pid).join(","), "-iTCP", "-sTCP:LISTEN", "-F", "pcn"])).stdout);
      } catch (error) {
        rows = parseLsof(error?.stdout ?? "");
      }
    }
    const found = new Map();
    const next = new Map();
    for (const candidate of candidates) {
      const listener =
        known.get(keyOf(candidate)) ??
        rows.find((row) => row.pid === candidate.pid && LOOPBACK.has(row.address) && (candidate.port === 0 || row.port === candidate.port));
      if (!listener) continue;
      found.set(candidate.pid, listener);
      next.set(keyOf(candidate), listener);
    }
    known = next;
    return found;
  };
}

async function readOwnerTokens(pids, { platform, readFile, execFile }) {
  const tokens = new Map();
  if (platform === "linux") {
    await Promise.all(
      pids.map(async (pid) => {
        try {
          tokens.set(pid, ownerTokenIn(await readFile(`/proc/${pid}/environ`, "utf8")));
        } catch {}
      }),
    );
    return tokens;
  }
  let output = "";
  try {
    output = (await execFile("ps", ["-E", "-ww", "-o", "pid=,args=", "-p", pids.join(",")], { timeout: 5000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }))
      .stdout;
  } catch (error) {
    output = error?.stdout ?? "";
  }
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match) tokens.set(Number(match[1]), ownerTokenIn(match[2]));
  }
  return tokens;
}

/**
 * Discovery plus each browser's owner token (see browser-owner.cjs), read once per browser process from the browser or
 * its nearest ancestors: agent-browser's daemon keeps the agent's environment but starts Chrome with a cleared one.
 */
function withOwnerTokens(discover, options) {
  let known = new Map();
  const keyOf = (browser) => `${browser.pid} ${browser.id}`;
  return async () => {
    const world = await discover();
    const parents = new Map(world.processes.map((row) => [row.pid, row.ppid]));
    const chains = new Map();
    for (const browser of world.browsers.filter((item) => !known.has(keyOf(item)))) {
      const chain = [];
      for (let pid = browser.pid; pid > 1 && chain.length < 4; pid = parents.get(pid) ?? 0) chain.push(pid);
      chains.set(browser, chain);
    }
    const pids = [...new Set([...chains.values()].flat())];
    const fresh = pids.length ? await readOwnerTokens(pids, options) : new Map();
    const next = new Map();
    for (const browser of world.browsers) {
      const token = known.has(keyOf(browser)) ? known.get(keyOf(browser)) : ((chains.get(browser) ?? []).map((pid) => fresh.get(pid)).find(Boolean) ?? null);
      next.set(keyOf(browser), token);
      if (token) browser.ownerToken = token;
    }
    known = next;
    return world;
  };
}

/** Browsers started with a DevTools port, and the process table for their ancestry only when there is one. */
async function listProcesses(run) {
  const scanAll = async () => parseProcesses((await run("ps", ["-axwwo", "pid=,ppid=,args="])).stdout);
  let found;
  try {
    found = (await run("pgrep", ["-f", "remote-debugging-port="])).stdout;
  } catch (error) {
    if (error?.code !== 1) return scanAll();
    found = "";
  }
  const matched = [...found.matchAll(/^\s*(\d+)\s*$/gm)].map((match) => match[1]);
  if (!matched.length) return { processes: [], candidates: [] };
  const output = (args) =>
    run("ps", args).then(
      (result) => result.stdout,
      (error) => error?.stdout ?? "",
    );
  const [table, args] = await Promise.all([output(["-axo", "pid=,ppid="]), output(["-ww", "-o", "pid=,ppid=,args=", "-p", matched.join(",")])]);
  return { processes: parseProcesses(table).processes, candidates: parseProcesses(args).candidates };
}

function createBrowserAdapter(options = {}) {
  const execFile = options.execFile ?? promisify(execFileCallback);
  const fetcher = options.fetch ?? fetch;
  const Socket = options.WebSocket ?? WebSocket;
  const channels = new Set();
  const listenersOf = createListeners();

  async function discover() {
    const run = (command, args) => execFile(command, args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" });
    const { processes, candidates } = await listProcesses(run);
    const listeners = await listenersOf(candidates, run);
    if (!candidates.length) return { processes, browsers: [] };
    const browsers = await Promise.all(
      candidates.map(async (candidate) => {
        const listener = listeners.get(candidate.pid);
        if (!listener) return null;
        const host = LOOPBACK.get(listener.address),
          base = `http://${host}:${listener.port}`;
        try {
          const version = await readJson(fetcher, `${base}/json/version`, 65536);
          const id = BROWSER_PATH.exec(String(version.webSocketDebuggerUrl ?? ""))?.[1];
          if (!id || id.startsWith("panel-")) return null;
          const pages = await readJson(fetcher, `${base}/json/list`, 1024 * 1024);
          return {
            id,
            pid: candidate.pid,
            host,
            port: listener.port,
            product: productName(version.Browser),
            pages: (Array.isArray(pages) ? pages : [])
              .filter(visiblePage)
              .slice(0, 64)
              .map((page) => ({ id: page.id, title: unescape(page.title).slice(0, 300), url: String(page.url ?? "").slice(0, 2048) })),
          };
        } catch {
          return null;
        }
      }),
    );
    const seen = new Set();
    return { processes, browsers: browsers.filter((item) => item && !seen.has(item.id) && seen.add(item.id)) };
  }

  async function connect(browser, pageId) {
    if (!PAGE_ID.test(pageId) || ![...LOOPBACK.values()].includes(browser?.host) || !Number.isInteger(browser.port) || browser.port < 1 || browser.port > 65535)
      throw new Error("Invalid browser page.");
    if (browser.prefix !== undefined && !/^\/[a-f0-9]{48}$/.test(browser.prefix)) throw new Error("Invalid browser page.");
    const socket = new Socket(`ws://${browser.host}:${browser.port}${browser.prefix ?? ""}/devtools/page/${pageId}`);
    const pending = new Map(),
      listeners = new Set();
    let nextId = 0,
      sequence = 0,
      latest = null,
      localClosed = false,
      history = null,
      historyTimer = null,
      historyAt = 0,
      pressed = "none",
      emulated = false;
    let state = { ready: false, width: 0, height: 0, title: "", url: "", canGoBack: false, canGoForward: false };
    const fail = (message) => {
      if (state.error) return;
      clearTimeout(historyTimer);
      state = { ...state, ready: false, error: message };
      for (const item of pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error(message));
      }
      pending.clear();
      for (const listener of Array.from(listeners)) listener();
      if (socket.readyState === Socket.OPEN || socket.readyState === Socket.CONNECTING) socket.close();
    };
    const call = (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (state.error || localClosed || socket.readyState !== Socket.OPEN) {
          reject(new Error(state.error ?? "Browser connection closed."));
          return;
        }
        if (pending.size >= 64) {
          reject(new Error("The browser page is not responding."));
          return;
        }
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("The browser page did not respond."));
        }, 10000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const quiet = (promise) => {
      promise.catch(() => {});
    };
    async function refreshHistory() {
      historyAt = Date.now();
      try {
        const value = await call("Page.getNavigationHistory");
        const entries = Array.isArray(value?.entries) ? value.entries : [],
          index = value?.currentIndex;
        const current = entries[index];
        if (!current) return;
        history = { entries: entries.map((entry) => entry.id), index };
        state = {
          ...state,
          title: String(current.title || current.url || "").slice(0, 300),
          url: String(current.url ?? "").slice(0, 2048),
          canGoBack: index > 0,
          canGoForward: index < entries.length - 1,
        };
      } catch {}
    }
    const scheduleHistory = () => {
      clearTimeout(historyTimer);
      historyTimer = setTimeout(() => void refreshHistory(), 100);
      historyTimer.unref?.();
    };
    socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (message.id !== undefined) {
        const item = pending.get(message.id);
        if (!item) return;
        pending.delete(message.id);
        clearTimeout(item.timer);
        if (message.error) item.reject(new Error("The browser rejected the command."));
        else item.resolve(message.result);
        return;
      }
      const params = message.params ?? {};
      switch (message.method) {
        case "Page.screencastFrame": {
          quiet(call("Page.screencastFrameAck", { sessionId: params.sessionId }));
          const width = Math.round(params.metadata?.deviceWidth),
            height = Math.round(params.metadata?.deviceHeight);
          if (typeof params.data !== "string" || params.data.length > MAX_FRAME || !(width > 0 && width <= 16384 && height > 0 && height <= 16384)) return;
          latest = { sequence: ++sequence, data: params.data, viewport: { width, height } };
          state = { ...state, ready: true, width, height };
          for (const listener of Array.from(listeners)) listener();
          return;
        }
        case "Page.frameNavigated":
          if (!params.frame?.parentId) scheduleHistory();
          return;
        case "Page.navigatedWithinDocument":
        case "Page.loadEventFired":
          scheduleHistory();
          return;
        case "Inspector.detached":
          fail("This page closed. Choose another page.");
          return;
        case "Inspector.targetCrashed":
          fail("This page crashed. Reload it in the browser, then retry.");
          return;
      }
    });
    socket.addEventListener("close", () => {
      if (!localClosed) fail("The browser connection closed. Retry to reconnect.");
    });
    socket.addEventListener("error", () => fail("Could not connect to the browser. Retry to reconnect."));
    const channel = {
      status() {
        if (state.ready && Date.now() - historyAt > 1000) {
          historyAt = Date.now();
          scheduleHistory();
        }
        return { ...state };
      },
      frame() {
        return latest;
      },
      onFrame(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      send(event) {
        if (!state.ready || state.error) throw new Error("The browser page is not ready.");
        const point = () => ({ x: event.x * state.width, y: event.y * state.height });
        if (event.kind === "mouse") {
          const type = { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[event.phase];
          if (event.phase === "down") pressed = event.button;
          const button = event.phase === "move" ? pressed : event.button;
          quiet(
            call("Input.dispatchMouseEvent", {
              type,
              ...point(),
              button,
              buttons: event.phase === "up" ? 0 : BUTTON_BITS[pressed],
              clickCount: event.clickCount,
              modifiers: event.modifiers ?? 0,
            }),
          );
          if (event.phase === "up") pressed = "none";
        } else if (event.kind === "wheel") {
          quiet(
            call("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              ...point(),
              button: "none",
              deltaX: event.deltaX,
              deltaY: event.deltaY,
              modifiers: event.modifiers ?? 0,
            }),
          );
        } else if (event.kind === "key") {
          const type = event.phase === "up" ? "keyUp" : event.text ? "keyDown" : "rawKeyDown";
          quiet(
            call("Input.dispatchKeyEvent", {
              type,
              key: event.key,
              code: event.code,
              windowsVirtualKeyCode: event.keyCode,
              modifiers: event.modifiers ?? 0,
              ...(event.text ? { text: event.text, unmodifiedText: event.text } : {}),
              ...(event.commands ? { commands: event.commands } : {}),
            }),
          );
        } else if (event.kind === "text") {
          quiet(call("Input.insertText", { text: event.text }));
        } else if (event.kind === "viewport") {
          emulated = true;
          quiet(call("Emulation.setDeviceMetricsOverride", { width: event.width, height: event.height, deviceScaleFactor: 0, mobile: false }));
        } else if (event.action === "reload") {
          quiet(call("Page.reload"));
        } else {
          const entryId = history?.entries[history.index + (event.action === "back" ? -1 : 1)];
          if (entryId !== undefined) quiet(call("Page.navigateToHistoryEntry", { entryId }));
        }
      },
      async close() {
        if (localClosed) return;
        if (socket.readyState === Socket.OPEN && !state.error) {
          try {
            if (emulated) socket.send(JSON.stringify({ id: ++nextId, method: "Emulation.clearDeviceMetricsOverride", params: {} }));
            socket.send(JSON.stringify({ id: ++nextId, method: "Page.stopScreencast", params: {} }));
          } catch {}
        }
        localClosed = true;
        clearTimeout(historyTimer);
        channels.delete(channel);
        listeners.clear();
        for (const item of pending.values()) {
          clearTimeout(item.timer);
          item.reject(new Error("Browser viewer closed."));
        }
        pending.clear();
        state = { ...state, ready: false };
        if (socket.readyState === Socket.OPEN || socket.readyState === Socket.CONNECTING) socket.close(1000);
      },
    };
    channels.add(channel);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The browser did not accept the connection. Retry to reconnect.")), 8000);
        socket.addEventListener(
          "open",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          "close",
          () => {
            clearTimeout(timer);
            reject(new Error("The browser refused the connection. Retry to reconnect."));
          },
          { once: true },
        );
      });
      await call("Page.enable");
      await refreshHistory();
      await call("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
      return channel;
    } catch (error) {
      await channel.close();
      throw error;
    }
  }

  async function session(browser, pageId) {
    if (!PAGE_ID.test(pageId) || ![...LOOPBACK.values()].includes(browser?.host) || !Number.isInteger(browser.port) || browser.port < 1 || browser.port > 65535)
      throw new Error("Invalid browser page.");
    if (browser.prefix !== undefined && !/^\/[a-f0-9]{48}$/.test(browser.prefix)) throw new Error("Invalid browser page.");
    const socket = new Socket(`ws://${browser.host}:${browser.port}${browser.prefix ?? ""}/devtools/page/${pageId}`);
    const pending = new Map(),
      listeners = new Set();
    let nextId = 0,
      closed = false;
    const fail = (error) => {
      closed = true;
      for (const call of pending.values()) {
        clearTimeout(call.timer);
        call.reject(error);
      }
      pending.clear();
    };
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The page did not answer.")), 10000);
      socket.addEventListener("open", () => (clearTimeout(timer), resolve()), { once: true });
      socket.addEventListener("error", () => (clearTimeout(timer), reject(new Error("Could not reach the page."))), { once: true });
    });
    socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (Number.isSafeInteger(message.id) && pending.has(message.id)) {
        const call = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(call.timer);
        if (message.error) call.reject(new Error(String(message.error.message ?? "The page refused the command.")));
        else call.resolve(message.result ?? {});
      } else if (typeof message.method === "string") for (const listener of Array.from(listeners)) listener(message.method, message.params ?? {});
    });
    socket.addEventListener("close", () => fail(new Error("The page closed.")));
    return {
      get closed() {
        return closed;
      },
      send(method, params = {}, timeoutMs = 15000) {
        if (closed || socket.readyState !== Socket.OPEN) return Promise.reject(new Error("The page closed."));
        const id = ++nextId;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`The page did not answer ${method} in time.`));
          }, timeoutMs);
          pending.set(id, { resolve, reject, timer });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      on(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close() {
        fail(new Error("The page closed."));
        if (socket.readyState === Socket.OPEN || socket.readyState === Socket.CONNECTING) socket.close(1000);
      },
    };
  }

  async function upload(browser, file) {
    if (![...LOOPBACK.values()].includes(browser?.host) || !Number.isInteger(browser.port) || !/^\/[a-f0-9]{48}$/.test(browser.prefix ?? ""))
      throw new Error("This page's computer can't take files.");
    const { size } = await fs.promises.stat(file);
    return new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: browser.host,
          port: browser.port,
          method: "PUT",
          path: `${browser.prefix}/files/${encodeURIComponent(path.basename(file))}`,
          headers: { host: `${browser.host}:${browser.port}`, "content-type": "application/octet-stream", "content-length": size },
        },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => body.length < 65536 && (body += chunk));
          response.on("end", () => {
            let answer = null;
            try {
              answer = JSON.parse(body);
            } catch {}
            if (response.statusCode === 200 && typeof answer?.path === "string") return resolve(answer.path);
            if (response.statusCode === 403 || response.statusCode === 404)
              return reject(new Error("The computer showing this page runs an older Milagre that can't take files. Update Milagre there."));
            reject(new Error(`The computer showing this page refused the file: ${answer?.error ?? response.statusCode}.`));
          });
        },
      );
      request.setTimeout(60_000, () => request.destroy(new Error("The computer showing this page stopped taking the file.")));
      request.on("error", reject);
      fs.createReadStream(file)
        .on("error", (error) => request.destroy(error))
        .pipe(request);
    });
  }

  return {
    discover: withOwnerTokens(discover, { platform: options.platform ?? process.platform, readFile: options.readFile ?? fs.promises.readFile, execFile }),
    connect,
    session,
    upload,
    async stop() {
      await Promise.all([...channels].map((channel) => channel.close()));
    },
  };
}
module.exports = { createBrowserAdapter, parseProcesses, productName };
