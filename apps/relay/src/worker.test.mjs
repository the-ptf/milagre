import test from "node:test";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { b64url, hostIdOf } from "@milagre/shared/relay-crypto";
import worker, { FleetDirectory, Room } from "./worker.ts";

const REAL_RESPONSE = globalThis.Response;
class WorkersResponse extends REAL_RESPONSE {
  constructor(body, init = {}) {
    super(body, init.status === 101 ? { ...init, status: 200 } : init);
    if (init.status === 101) Object.defineProperty(this, "status", { value: 101 });
  }
}
class Socket {
  sent = [];
  send(data) {
    this.sent.push(data);
  }
  close(code, reason) {
    this.closed = { code, reason };
  }
  serializeAttachment(state) {
    this.attachment = structuredClone(state);
  }
  deserializeAttachment() {
    return this.attachment;
  }
}

function workersRuntime(t) {
  globalThis.Response = WorkersResponse;
  globalThis.WebSocketPair = function WebSocketPair() {
    return [new Socket(), new Socket()];
  };
  t.after(() => {
    globalThis.Response = REAL_RESPONSE;
    delete globalThis.WebSocketPair;
  });
  const saved = new Map();
  const tags = new Map();
  const state = {
    id: "0123456789abcdef",
    storage: {
      kv: { get: (key) => saved.get(key), put: (key, value) => void saved.set(key, value), delete: (key) => saved.delete(key) },
      sql: { exec: () => ({ toArray: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() }) },
    },
    acceptWebSocket: (socket, given) => void tags.set(socket, given),
    getWebSockets: () => [...tags.keys()],
    getTags: (socket) => tags.get(socket),
  };
  return { saved, sockets: () => [...tags.keys()], wake: () => new Room(state, {}) };
}

const dial = (room, role, id) => room.fetch(new Request(`https://relay.test/v1/${role}?id=${id}`, { headers: { "CF-Connecting-IP": "192.0.2.1" } }));

function computer() {
  const keys = nacl.sign.keyPair();
  const prove = (socket) => {
    const { nonce } = JSON.parse(socket.sent[0]);
    const sig = nacl.sign.detached(new Uint8Array(Buffer.from(nonce, "base64url")), keys.secretKey);
    return JSON.stringify({ t: "proof", key: b64url(keys.publicKey), sig: b64url(sig) });
  };
  return { id: hostIdOf(keys.publicKey), prove };
}

test("a dial to an id no computer has proven leaves nothing in storage", async (t) => {
  const runtime = workersRuntime(t);
  const room = runtime.wake();
  const { id } = computer();
  assert.equal((await dial(room, "phone", id)).headers.get("x-milagre-refusal"), "4404 host-offline");
  assert.equal((await dial(room, "host", id)).status, 101);
  await room.webSocketMessage(runtime.sockets()[0], "not a proof");
  assert.equal(runtime.sockets()[0].closed.code, 4403);
  assert.deepEqual([...runtime.saved], []);
});

test("a computer that proves itself after its room was evicted is still let in, and its id is kept from then on", async (t) => {
  const runtime = workersRuntime(t);
  const { id, prove } = computer();
  await dial(runtime.wake(), "host", id);
  const [host] = runtime.sockets();
  await runtime.wake().webSocketMessage(host, prove(host));
  assert.equal(host.sent.at(-1), JSON.stringify({ t: "ready" }));
  assert.deepEqual([...runtime.saved], [["id", id]]);
  assert.equal((await dial(runtime.wake(), "phone", id)).status, 101);
});

test("a Fleet request without a well-formed credential is refused before it reaches a Durable Object", async () => {
  let asked = 0;
  const env = { FLEETS: { idFromName: (name) => name, get: () => ({ fetch: async () => (asked++, new Response("{}")) }) } };
  const post = (headers) => worker.fetch(new Request(`https://relay.test/v1/fleet/${"a".repeat(43)}`, { method: "POST", headers, body: "{}" }), env);
  for (const headers of [{}, { authorization: "Bearer nope" }]) {
    const answer = await post(headers);
    assert.equal(answer.status, 401);
    assert.deepEqual(await answer.json(), { error: "Missing Fleet credential." });
  }
  assert.equal(asked, 0);
  assert.equal((await post({ authorization: `Bearer ${"0".repeat(64)}` })).status, 200);
  assert.equal(asked, 1);
});

test("a request in the clear or under a broken TLS version is refused before anything reads its secret", async () => {
  const untouched = new Proxy({}, { get: (_, name) => assert.fail(`${String(name)} was used`) });
  const ask = (url, tlsVersion) => {
    const request = new Request(url, { method: "POST", headers: { authorization: `Bearer ${"0".repeat(64)}` }, body: "{}" });
    return worker.fetch(Object.defineProperty(request, "cf", { value: { tlsVersion } }), untouched);
  };
  const paths = [`/hook/${"s".repeat(43)}`, `/v1/fleet/${"a".repeat(43)}`, "/v1/host", "/health"];
  for (const path of paths) {
    assert.equal((await ask(`http://relay.test${path}`, "")).status, 426);
    for (const version of ["TLSv1", "TLSv1.1"]) assert.equal((await ask(`https://relay.test${path}`, version)).status, 426);
  }
  for (const version of ["TLSv1.2", "TLSv1.3"]) assert.equal((await ask("https://relay.test/health", version)).status, 200);
});

const limitOf = (allowed) => {
  const keys = [];
  return { keys, limit: async ({ key }) => ({ success: keys.push(key) <= allowed }) };
};

test("webhook posts past the address's limit are told to wait, and reach no Durable Object", async () => {
  let asked = 0;
  const HOOK_POSTS = limitOf(1);
  const env = { HOOK_POSTS, HOOKS: { idFromName: (name) => name, get: () => ({ fetch: async () => (asked++, new Response("", { status: 404 })) }) } };
  const post = () =>
    worker.fetch(
      new Request(`https://relay.test/hook/${"s".repeat(43)}`, { method: "POST", headers: { "CF-Connecting-IP": "2001:db8:0:1::5" }, body: "{}" }),
      env,
    );
  assert.equal((await worker.fetch(new Request(`https://relay.test/hook/${"s".repeat(43)}`), env)).status, 405, "only posts are counted");
  assert.equal((await post()).status, 404);
  const refused = await post();
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), "60");
  assert.equal(asked, 1);
  assert.deepEqual(HOOK_POSTS.keys, ["2001:db8:0:1::/64", "2001:db8:0:1::/64"]);
});

test("one address can't fill storage with new fleets, and reading a fleet is never limited", async () => {
  const saved = new Map();
  const FLEET_CREATES = limitOf(0);
  const directory = new FleetDirectory(
    { storage: { kv: { get: (key) => saved.get(key), put: (key, value) => void saved.set(key, value) } } },
    { FLEET_CREATES },
  );
  const send = (op) =>
    directory.fetch(
      new Request(`https://relay.test/v1/fleet/${"a".repeat(43)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${"0".repeat(64)}` },
        body: JSON.stringify({ op }),
      }),
    );
  assert.equal((await send("create")).status, 429);
  assert.equal(saved.size, 0);
  assert.equal((await send("read")).status, 404);
  assert.equal(FLEET_CREATES.keys.length, 1);
});
