const fs = require("node:fs");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { randomBytes } = require("node:crypto");
const { createInterface } = require("node:readline");
const { spawnCommand } = require("./command.cjs");
const { killTree } = require("./process-tree.cjs");

// OpenCode 2's local server (`opencode serve`), which every OpenCode Chat, model list, usage read and helper text on
// this computer shares: one process serves every directory. See docs/providers.md. `--stdio` ties its life to ours
// (it exits when its stdin closes), and Milagre's own password keeps other local processes out.

const START_TIMEOUT_MS = 30_000;
const INFO_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 30_000;
const IDLE_MS = 30_000;
// OpenCode sends a heartbeat every 15 s; three missed ones mean the stream is gone.
const SILENCE_MS = 45_000;
const RECONNECT_DELAYS_MS = [250, 1000, 2000, 5000, 10_000];
const LISTENING = /server listening on\s+(https?:\/\/\S+)/i;

class OpenCodeError extends Error {
  constructor(message, { status, tag, body, exited = false } = {}) {
    super(message);
    Object.assign(this, { status, tag, body, exited });
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

/** `location[directory]=…`, OpenCode's way of naming the directory a location-scoped call is about. */
const locationQuery = (directory) => (directory ? { "location[directory]": directory } : {});

function readUrl(line) {
  try {
    const url = JSON.parse(line)?.url;
    if (typeof url === "string") return url;
  } catch {}
  return LISTENING.exec(line)?.[1] ?? null;
}

function errorMessage(body, status) {
  const message = typeof body?.message === "string" && body.message !== "<none>" ? body.message : "";
  return message || `OpenCode answered HTTP ${status}.`;
}

class OpenCodeServer extends EventEmitter {
  constructor({ command, env = process.env, spawnImpl, fetchImpl = globalThis.fetch, cwd = os.tmpdir() }) {
    super();
    this.setMaxListeners(0);
    Object.assign(this, { command, env, spawnImpl, fetchImpl, cwd });
    this.password = randomBytes(32).toString("base64url");
    this.auth = `Basic ${Buffer.from(`opencode:${this.password}`, "utf8").toString("base64")}`;
    this.child = null;
    this.url = null;
    this.version = null;
    this.exited = false;
    this.stderr = "";
    this.stream = null;
    this.connections = 0;
  }

  get pid() {
    return this.exited ? null : (this.child?.pid ?? null);
  }

  async start() {
    const { OPENCODE_SERVER_PASSWORD: _legacy, ...inherited } = this.env;
    const env = { ...inherited, OPENCODE_PASSWORD: this.password, OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_CLIENT: "milagre" };
    const args = ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"];
    const child = spawnCommand(
      this.command,
      args,
      { cwd: realDirectory(this.cwd), env, stdio: ["pipe", "pipe", "pipe"], detached: true, windowsHide: true },
      this.spawnImpl,
    );
    this.child = child;
    child.stdin.on("error", () => {});
    createInterface({ input: child.stderr }).on("line", (line) => {
      this.stderr = `${this.stderr}${line}\n`.slice(-8000);
    });
    const exit = new Promise((resolve) => {
      child.on("error", (error) => resolve(this.handleExit({ error })));
      child.on("close", (code, signal) => resolve(this.handleExit({ code, signal })));
    });
    const listening = new Promise((resolve) => {
      createInterface({ input: child.stdout }).on("line", (line) => {
        const url = this.url ? null : readUrl(line);
        if (url) resolve(url);
      });
    });
    let timer;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new OpenCodeError("OpenCode's server didn't start within 30 s.")), START_TIMEOUT_MS);
    });
    const exited = exit.then(() => {
      throw this.exitError;
    });
    exited.catch(() => {});
    try {
      this.url = await Promise.race([listening, timeout, exited]);
      const info = await this.request("GET", "/api/info", { timeoutMs: INFO_TIMEOUT_MS });
      this.version = typeof info?.version === "string" ? info.version : null;
      await Promise.race([this.connectEvents(), timeout, exited]);
    } catch (error) {
      await this.stop();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  handleExit({ code = null, signal = null, error } = {}) {
    if (this.exited) return;
    this.exited = true;
    this.stream?.abort();
    const detail =
      error?.code === "ENOENT"
        ? "opencode isn't installed or isn't on your PATH."
        : error?.message || this.stderr.trim().split("\n").at(-1) || `OpenCode's server exited with code ${code}${signal ? ` (${signal})` : ""}.`;
    this.exitError = new OpenCodeError(detail, { exited: true });
    this.emit("exit", { code, signal, detail, error });
  }

  /** One API call. JSON in and out; a 204 answers null. Throws an OpenCodeError with OpenCode's `_tag` on failure. */
  async request(method, path, { body, query, timeoutMs = REQUEST_TIMEOUT_MS, signal } = {}) {
    if (this.exited) throw this.exitError;
    const url = new URL(path, this.url);
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && value !== null) url.searchParams.append(key, String(value));
    const signals = [timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null, signal].filter(Boolean);
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: { authorization: this.auth, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signals.length ? AbortSignal.any(signals) : undefined,
      });
    } catch (error) {
      if (this.exited) throw this.exitError;
      if (error?.name === "TimeoutError") throw new OpenCodeError(`OpenCode didn't answer ${method} ${path} within ${Math.round(timeoutMs / 1000)} s.`);
      throw error;
    }
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    if (!response.ok) {
      const { _tag: tag } = json ?? {};
      throw new OpenCodeError(errorMessage(json, response.status), { status: response.status, tag, body: json });
    }
    return json;
  }

  /** Subscribes to OpenCode's one event stream (every session, every directory); resolves once it is connected. */
  connectEvents() {
    return new Promise((resolve, reject) => {
      let attempt = 0;
      let connected = false;
      const run = async () => {
        while (!this.exited && !this.stopping) {
          const ok = await this.readEvents(() => {
            attempt = 0;
            this.connections += 1;
            if (connected) this.emit("reconnected");
            connected = true;
            resolve();
          }).catch(() => false);
          if (this.exited || this.stopping) return;
          if (!connected && !ok && attempt >= RECONNECT_DELAYS_MS.length) {
            reject(new OpenCodeError("Milagre couldn't read OpenCode's events."));
            return;
          }
          await wait(RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]);
          attempt += 1;
        }
      };
      void run();
    });
  }

  async readEvents(onConnected) {
    const controller = new AbortController();
    this.stream = controller;
    let silence;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => controller.abort(), SILENCE_MS);
      silence.unref?.();
    };
    try {
      heard();
      const response = await this.fetchImpl(new URL("/api/event", this.url), {
        headers: { authorization: this.auth, accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return false;
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        heard();
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          let event;
          try {
            event = JSON.parse(data);
          } catch {
            continue;
          }
          if (event?.type === "server.connected") onConnected();
          else if (event && typeof event.type === "string") this.emit("event", event);
        }
      }
      return true;
    } finally {
      clearTimeout(silence);
      if (this.stream === controller) this.stream = null;
    }
  }

  async stop() {
    this.stopping = true;
    this.stream?.abort();
    if (!this.child || this.exited) return;
    try {
      this.child.stdin.end();
    } catch {}
    await killTree(this.child, { descendants: true });
  }
}

function realDirectory(directory) {
  try {
    return fs.realpathSync(directory);
  } catch {
    return directory;
  }
}

const servers = new Map();

const serverKey = (command, env) =>
  JSON.stringify([command, env.HOME, env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_STATE_HOME, env.OPENCODE_CONFIG_DIR, env.OPENCODE_DB]);

/**
 * The shared server for this `opencode` and profile, started on first use. `release` hands it back; it stops once
 * nothing has used it for 30 s. A server that exits is started again by the next lease.
 */
async function leaseOpenCodeServer({ command, env = process.env, create = (options) => new OpenCodeServer(options), idleMs = IDLE_MS }) {
  const key = serverKey(command, env);
  let entry = servers.get(key);
  if (!entry || entry.server.exited) {
    const server = create({ command, env });
    entry = { server, users: 0, idle: null, started: null };
    entry.started = server.start().catch((error) => {
      if (servers.get(key) === entry) servers.delete(key);
      throw error;
    });
    server.once("exit", () => {
      if (servers.get(key) === entry) servers.delete(key);
      clearTimeout(entry.idle);
    });
    servers.set(key, entry);
  }
  entry.users += 1;
  clearTimeout(entry.idle);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.users -= 1;
    if (entry.users > 0 || entry.server.exited) return;
    entry.idle = setTimeout(() => {
      if (entry.users > 0) return;
      if (servers.get(key) === entry) servers.delete(key);
      void entry.server.stop();
    }, idleMs);
    entry.idle.unref?.();
  };
  try {
    await entry.started;
  } catch (error) {
    release();
    throw error;
  }
  return { server: entry.server, release };
}

/** Runs `use` with a leased server and hands it back. */
async function withOpenCodeServer({ lease = leaseOpenCodeServer, ...options }, use) {
  const { server, release } = await lease(options);
  try {
    return await use(server);
  } finally {
    release();
  }
}

/** Stops every server this process started, for a host shutting down. */
async function stopOpenCodeServers() {
  const entries = [...servers.values()];
  servers.clear();
  await Promise.all(entries.map((entry) => entry.server.stop().catch(() => {})));
}

module.exports = { OpenCodeError, OpenCodeServer, leaseOpenCodeServer, locationQuery, realDirectory, stopOpenCodeServers, withOpenCodeServer };
