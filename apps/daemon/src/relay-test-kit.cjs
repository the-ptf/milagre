const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { WebSocket, WebSocketServer } = require("ws");
const { boxKeyPair, phoneHello, phoneFinish } = require("@milagre/shared/relay-crypto");
const { splitBody, createAssembler } = require("@milagre/shared/relay-rpc");
const { createFrameReader, createFrameWriter } = require("@milagre/shared/peer-frames");

const random = (n) => new Uint8Array(randomBytes(n));
const TOKEN = "a".repeat(64);
const LIVE_ORIGIN = "milagre-app://phone";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

async function until(check, label = "condition", ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await sleep(10);
  }
}

async function startFakeBridge(t) {
  const seen = { requests: [], liveHeaders: [], liveOpen: 0, uploads: [] };
  const held = [];
  const authorized = (request) => request.headers.authorization === `Bearer ${TOKEN}`;
  const server = http.createServer((request, response) => {
    seen.requests.push({
      method: request.method,
      url: request.url,
      origin: request.headers.origin,
      host: request.headers.host,
      authorization: request.headers.authorization,
    });
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      if (request.url === "/rpc") {
        seen.lastBody = Buffer.concat(chunks).toString();
        response.writeHead(200, { "content-type": "application/json", etag: '"abc"', "x-secret": "no", "set-cookie": "a=b" });
        response.end(JSON.stringify({ v: 1, result: "pong" }));
      } else if (request.url === "/attachments") {
        const body = Buffer.concat(chunks);
        seen.uploads.push({ body, type: request.headers["content-type"] });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ v: 1, result: { size: body.length } }));
      } else if (request.url === "/media") {
        response.writeHead(200, { "content-type": "application/octet-stream" });
        response.end(Buffer.alloc(600_000, 7));
      } else if (request.url === "/slow") {
        held.push(() => {
          response.writeHead(200, { "content-type": "text/plain" });
          response.end("late");
        });
      } else response.writeHead(404).end();
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  const lives = [];
  server.on("upgrade", (request, socket, head) => {
    seen.liveHeaders.push({ authorization: request.headers.authorization, origin: request.headers.origin, url: request.url });
    if (!authorized(request) || request.headers.origin !== LIVE_ORIGIN) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      seen.liveOpen += 1;
      lives.push(ws);
      ws.send(JSON.stringify({ v: 1, hello: seen.liveOpen }));
      ws.on("message", (data) => ws.send(`echo:${data}`));
    });
  });
  const port = await listen(server);
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    lives,
    waiting: () => held.length,
    release: () => {
      while (held.length) held.shift()();
    },
  };
}

/** What the phone app and a paired desktop do with the room's `gone` notice: hang up, here with the code it names. */
function hangUpOnNotice(ws, data) {
  let notice = null;
  try {
    notice = JSON.parse(data.toString());
  } catch {}
  if (notice?.t === "gone" && Number.isInteger(notice.code)) ws.close(notice.code, String(notice.reason ?? ""));
  else ws.close();
}

function connectPhone({ relayUrl, identity, token = TOKEN, key = boxKeyPair(random), name, kind, caps }) {
  const ws = new WebSocket(`${relayUrl}/v1/phone?id=${identity.hostId}`);
  const inbox = [];
  const waiters = [];
  const closed = new Promise((resolve) => ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() })));
  ws.on("message", (data, isBinary) => {
    if (!isBinary) return hangUpOnNotice(ws, data);
    phone.rawFrames += 1;
    const bytes = new Uint8Array(data);
    const waiter = waiters.shift();
    if (waiter) waiter(bytes);
    else inbox.push(bytes);
  });
  const nextRaw = (ms = 5000) =>
    new Promise((resolve, reject) => {
      if (inbox.length) return resolve(inbox.shift());
      const timer = setTimeout(() => reject(new Error("Timed out waiting for a frame")), ms);
      waiters.push((bytes) => {
        clearTimeout(timer);
        resolve(bytes);
      });
    });
  const phone = {
    ws,
    key,
    closed,
    nextRaw,
    rawFrames: 0,
    items: [],
    notices: [],
    channel: null,
    opened: new Promise((resolve, reject) => {
      ws.on("open", resolve);
      ws.on("error", reject);
    }),
    async hello() {
      await phone.opened;
      const { message, ephemeral } = phoneHello({ phone: key, host: identity.box.publicKey, token, random, name, kind, caps });
      ws.send(message);
      let reply = await nextRaw();
      while (reply[0] === 0x05) {
        phone.notices.push(JSON.parse(new TextDecoder().decode(reply.subarray(1))));
        reply = await nextRaw();
      }
      if (reply[0] === 0x04) return { error: JSON.parse(new TextDecoder().decode(reply.subarray(1))) };
      phone.channel = phoneFinish({ ephemeral, phone: key, host: identity.box.publicKey, reply });
      return { channel: phone.channel };
    },
    send(message) {
      ws.send(phone.channel.seal(message));
    },
    async next(ms) {
      if (phone.items.length) return phone.items.shift();
      const message = phone.channel.open(await nextRaw(ms));
      if (message.t !== "batch") return message;
      phone.items.push(...message.items);
      return phone.items.shift();
    },
    request(id, { method = "GET", path, headers = {}, body }, size) {
      const chunks = body ? splitBody(typeof body === "string" ? new TextEncoder().encode(body) : body, size) : [""];
      chunks.forEach((chunk, index) => phone.send({ t: "req", id, method, path, headers, chunk, more: index < chunks.length - 1 }));
    },
    async response(id, ms) {
      const assembler = createAssembler();
      for (;;) {
        const message = await phone.next(ms);
        if (message.t !== "res" || message.id !== id) continue;
        const result = assembler.add(message);
        if (result.done) return { ...result, parts: undefined };
      }
    },
    close() {
      ws.terminate();
    },
  };
  return phone;
}

/**
 * Plays the Cloudflare Worker: real sockets, the real room logic, and `POST /hook/<secret>` through the real hook logic
 * (apps/relay/src/hooks.mjs) on in-memory storage. `hooks.directory` is the hook directory every room shares.
 */
async function startLocalRelay(t, { autoPong = true, hostBehavior } = {}) {
  const { createRoom } = await import("../../relay/src/room.mjs");
  const { createHookRoom, memoryHookStorage, memoryHookDirectory, handleHookRequest, hookResponse, unpackHookRequest } =
    await import("../../relay/src/hooks.mjs");
  const rooms = new Map();
  const hookRooms = new Map();
  const directory = memoryHookDirectory();
  const hookRoomFor = (id) => {
    if (!hookRooms.has(id)) {
      const storage = memoryHookStorage();
      hookRooms.set(id, { storage, hooks: createHookRoom({ storage, directory, roomId: id, send: (bytes) => roomFor(id).sendHost(bytes) }) });
    }
    return hookRooms.get(id);
  };
  const roomFor = (id) => {
    if (!rooms.has(id))
      rooms.set(
        id,
        createRoom({
          id,
          onHostReady: () => hookRoomFor(id).hooks.onHostReady(),
          onHostFrame: (type, payload) => hookRoomFor(id).hooks.onFrame(type, payload),
        }),
      );
    return rooms.get(id);
  };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      try {
        const url = new URL(request.url, "http://relay");
        if (!url.pathname.startsWith("/hook/")) {
          response.writeHead(404).end();
          return;
        }
        const headers = Object.entries(request.headers).flatMap(([name, value]) =>
          Array.isArray(value) ? value.map((item) => [name, item]) : [[name, value]],
        );
        const body = request.method === "GET" || request.method === "HEAD" ? undefined : Buffer.concat(chunks);
        const answer = await handleHookRequest(new Request(`http://relay${request.url}`, { method: request.method, headers, body }), {
          lookupRoom: (hookId) => directory.owner(hookId),
          forwardToRoom: (roomId, hookId, packed) => hookResponse(hookRoomFor(roomId).hooks.receive(hookId, unpackHookRequest(packed))),
        });
        response.writeHead(answer.status, Object.fromEntries(answer.headers.entries()));
        response.end(Buffer.from(await answer.arrayBuffer()));
      } catch {
        response.writeHead(500).end();
      }
    });
  });
  const wss = new WebSocketServer({ noServer: true, autoPong });
  const hostSockets = [];
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://relay");
    const id = url.searchParams.get("id");
    wss.handleUpgrade(request, socket, head, (ws) => {
      const room = roomFor(id);
      const payload = (data, isBinary) => (isBinary ? data : data.toString());
      if (url.pathname === "/v1/host") {
        const index = hostSockets.length;
        hostSockets.push(ws);
        if (hostBehavior?.(ws, index, id)) return;
        ws.on("message", (data, isBinary) => room.hostMessage(ws, payload(data, isBinary)));
        ws.on("close", () => room.hostClosed(ws));
        room.hostOpened(ws);
      } else {
        ws.on("message", (data, isBinary) => room.phoneMessage(ws, payload(data, isBinary)));
        ws.on("close", () => room.phoneClosed(ws));
        room.phoneOpened(ws);
      }
    });
  });
  const port = await listen(server);
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    server.close();
  });
  const postHook = async (hookUrl, body, headers = {}) => {
    const response = await fetch(hookUrl, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  return { url: `ws://127.0.0.1:${port}`, hostSockets, hooks: { directory, rooms: hookRooms }, postHook };
}

function connectDesktop({ relayUrl, identity, token = TOKEN, key = boxKeyPair(random), name = "studio", caps }) {
  const ws = new WebSocket(`${relayUrl}/v1/phone?id=${identity.hostId}`);
  const reader = createFrameReader("evt");
  const writer = createFrameWriter("rpc");
  const messages = [];
  const frames = [];
  const watchers = new Set();
  const early = [];
  let channel = null;
  let onReply = null;
  let nextId = 0;
  const closed = new Promise((resolve) => ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() })));
  const opened = new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  function take(bytes) {
    try {
      const message = channel.open(bytes);
      desktop.rawFrames += 1;
      for (const item of message.t === "batch" ? message.items : [message]) {
        messages.push(item);
        if (item.t === "pong") continue;
        const read = reader.read(item);
        if (!read) continue;
        frames.push(read.frame);
        for (const watcher of Array.from(watchers)) watcher(read.frame);
      }
    } catch (error) {
      desktop.error ??= error;
      ws.terminate();
    }
  }
  ws.on("message", (data, isBinary) => {
    if (!isBinary) return hangUpOnNotice(ws, data);
    const bytes = new Uint8Array(data);
    if (channel) take(bytes);
    else if (onReply) onReply(bytes);
    else early.push(bytes);
  });
  function waitFrame(match, ms = 5000) {
    const found = frames.find(match);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      let timer;
      const watch = (frame) => {
        if (!match(frame)) return;
        clearTimeout(timer);
        watchers.delete(watch);
        resolve(frame);
      };
      timer = setTimeout(() => {
        watchers.delete(watch);
        reject(new Error("Timed out waiting for a daemon frame"));
      }, ms);
      watchers.add(watch);
    });
  }
  const desktop = {
    ws,
    key,
    closed,
    messages,
    frames,
    rawFrames: 0,
    error: null,
    notices: [],
    async hello({ ms = 5000 } = {}) {
      await opened;
      const { message, ephemeral } = phoneHello({ phone: key, host: identity.box.publicKey, token, random, name, kind: "desktop", caps });
      const reply = await new Promise((resolve, reject) => {
        let timer;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => reject(new Error("Timed out waiting for the hello's reply")), ms);
        };
        arm();
        onReply = (bytes) => {
          if (bytes[0] === 0x05) {
            desktop.notices.push(JSON.parse(new TextDecoder().decode(bytes.subarray(1))));
            arm();
            return;
          }
          clearTimeout(timer);
          onReply = null;
          resolve(bytes);
        };
        ws.send(message);
      });
      if (reply[0] === 0x04) return { error: JSON.parse(new TextDecoder().decode(reply.subarray(1))) };
      channel = phoneFinish({ ephemeral, phone: key, host: identity.box.publicKey, reply });
      for (const bytes of early.splice(0)) take(bytes);
      return { channel };
    },
    sendFrame(frame) {
      for (const text of writer.write(JSON.stringify(frame))) ws.send(channel.sealEncoded(text));
    },
    sendMessage(message) {
      ws.send(channel.seal(message));
    },
    call(method, args = [], ms) {
      const id = ++nextId;
      desktop.sendFrame({ v: 1, id, method, args });
      return waitFrame((frame) => frame.id === id, ms);
    },
    event(name, match = () => true, ms) {
      return waitFrame((frame) => frame.event?.channel === name && match(frame.event.payload), ms);
    },
    close() {
      ws.terminate();
    },
  };
  return desktop;
}

function fakePeerDaemon() {
  const connections = [];
  return {
    connections,
    openPeer(carrier) {
      const connection = { carrier, frames: [], closed: false };
      connections.push(connection);
      return {
        receive(frame) {
          connection.frames.push(frame);
          carrier.send({ v: 1, id: frame.id, result: { echo: frame.args } });
        },
        invalid(error) {
          carrier.send({ v: 1, id: null, error: { code: error.code, message: error.message } });
          carrier.end();
        },
        close() {
          connection.closed = true;
        },
      };
    },
  };
}
async function startTestMac(
  t,
  { autoAllow = true, lan = true, runtime: runtimeExtra = {}, relay: relayOptions = {}, fleetOptions = {}, computerOptions = {} } = {},
) {
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const { startDaemon } = require("./server.cjs");
  const { connect } = require("./client.cjs");
  const { readIdentity } = require("./relay-identity.cjs");
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "peer-e2e-")));
  const dataDir = path.join(directory, "profile");
  const project = path.join(directory, "project");
  await fs.mkdir(project);
  const clock = { now: 1_000_000 };
  const sockets = [];
  let daemon;
  let client;
  t.after(async () => {
    for (const socket of sockets) socket.close();
    client?.close();
    try {
      await daemon?.close();
    } finally {
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const relay = await startLocalRelay(t, relayOptions);
  daemon = await startDaemon({
    dataDir,
    homeDir: directory,
    version: "9.8.7",
    runtimeOptions: { cwd: project, environmentReady: Promise.resolve(), titleModels: {}, readPullRequests: async (_worktree, refs) => refs, ...runtimeExtra },
    fleetOptions,
    computerOptions,
    phoneOptions: {
      relayUrl: relay.url,
      localPort: 0,
      lanPort: lan ? 0 : null,
      lanHostname: "127.0.0.1",
      addresses: () => ["127.0.0.1"],
      now: () => clock.now,
    },
  });
  client = await connect({ dataDir });
  if (autoAllow) allowPendingDevices(client);
  await client.call("phone:set-enabled", [true]);
  await until(async () => {
    const status = await client.call("phone:status");
    return status.state === "on" && status.relay === "online";
  }, "phone access on and the relay online");
  const identity = await readIdentity(dataDir);
  const token = JSON.parse(await fs.readFile(path.join(dataDir, "mobile.json"), "utf8")).token;
  const dial = (connectTo, options = {}) => {
    const socket = connectTo({ relayUrl: relay.url, identity, token, ...options });
    sockets.push(socket);
    return socket;
  };
  return { clock, client, project, identity, token, dial, relay, dataDir, home: directory, stop: () => daemon.close() };
}

function allowPendingDevices(client, onAsk = (_request) => {}) {
  client.on("event", ({ channel, payload }) => {
    if (channel !== "devices:pending") return;
    for (const request of payload?.requests ?? []) {
      onAsk(request);
      void client.call("devices:allow", [request.key]).catch(() => {});
    }
  });
}

module.exports = {
  random,
  allowPendingDevices,
  TOKEN,
  LIVE_ORIGIN,
  sleep,
  listen,
  until,
  startFakeBridge,
  connectPhone,
  startLocalRelay,
  connectDesktop,
  fakePeerDaemon,
  startTestMac,
};
