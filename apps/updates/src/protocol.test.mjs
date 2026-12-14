import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { handleRequest, multipart, negotiate, parseDictionary, signatureHeader } from "./protocol.mjs";
import { assetKey, buildKey, pointerKey, updateKey } from "./keys.mjs";

const RUNTIME = "8e55197639b0f673ffc77c64b220cc3852a3b7c6";
const UPDATE_ID = "0f8d3c5e-2c1b-4c8e-9a54-1d2f3a4b5c6d";
const BOUNDARY = "test-boundary";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const signed = (text) => sign("sha256", Buffer.from(text), privateKey).toString("base64");

const manifest = JSON.stringify({
  id: UPDATE_ID,
  createdAt: "2026-12-14T10:00:00.000Z",
  runtimeVersion: RUNTIME,
  launchAsset: { hash: "abc", key: "bundle", contentType: "application/javascript", url: "https://updates.milagre.cloud/assets/x" },
  assets: [],
  metadata: {},
  extra: {},
});
const noUpdate = JSON.stringify({ type: "noUpdateAvailable" });
const rollback = JSON.stringify({ type: "rollBackToEmbedded", parameters: { commitTime: "2026-12-14T11:00:00.000Z" } });

function pointer(current, { sign: shouldSign = true } = {}) {
  return {
    version: 1,
    channel: "testflight",
    platform: "ios",
    runtimeVersion: RUNTIME,
    keyId: "main",
    current: { ...current, signature: shouldSign ? signed(current.manifest ?? current.directive) : null },
    noUpdate: { directive: noUpdate, signature: shouldSign ? signed(noUpdate) : null },
    history: [],
  };
}
const updatePointer = (options) => pointer({ type: "update", id: UPDATE_ID, createdAt: "2026-12-14T10:00:00.000Z", manifest }, options);

function memoryBucket(objects = {}) {
  return {
    getText: async (key) => (key in objects ? objects[key] : null),
    getObject: async (key) => (key in objects ? { body: objects[key].body, contentType: objects[key].contentType, etag: '"e1"' } : null),
  };
}

const HEADERS = {
  "expo-protocol-version": "1",
  "expo-platform": "ios",
  "expo-runtime-version": RUNTIME,
  "expo-channel-name": "testflight",
  accept: "multipart/mixed,application/expo+json,application/json",
};

function ask(objects, headers = {}, { path = "/manifest", method = "GET" } = {}) {
  const merged = Object.fromEntries(Object.entries({ ...HEADERS, ...headers }).filter(([, value]) => value !== null));
  return handleRequest(new Request(`https://updates.milagre.cloud${path}`, { method, headers: merged }), {
    bucket: memoryBucket(objects),
    defaultChannel: "testflight",
    boundary: BOUNDARY,
  });
}

const withPointer = (value) => ({ [pointerKey("testflight", "ios", RUNTIME)]: JSON.stringify(value) });

function parts(body, contentType) {
  const boundary = /boundary=(.+)$/.exec(contentType)[1];
  assert.ok(body.endsWith(`\r\n--${boundary}--\r\n`), "closes with the final boundary");
  return body
    .slice(0, body.lastIndexOf(`\r\n--${boundary}--`))
    .split(`--${boundary}\r\n`)
    .slice(1)
    .map((section) => {
      const [head, ...rest] = section.split("\r\n\r\n");
      const headers = Object.fromEntries(
        head.split("\r\n").map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]),
      );
      return { headers, body: rest.join("\r\n\r\n").replace(/\r\n$/, ""), name: /name="([^"]+)"/.exec(headers["content-disposition"])[1] };
    });
}

function assertProtocolHeaders(response) {
  assert.equal(response.headers.get("expo-protocol-version"), "1");
  assert.equal(response.headers.get("expo-sfv-version"), "0");
  assert.equal(response.headers.get("cache-control"), "private, max-age=0");
}

test("the latest update comes back as a multipart manifest part plus extensions, framed per RFC 2046", async () => {
  const response = await ask(withPointer(updatePointer()));
  assert.equal(response.status, 200);
  assertProtocolHeaders(response);
  assert.equal(response.headers.get("content-type"), `multipart/mixed; boundary=${BOUNDARY}`);
  const [first, second, ...rest] = parts(await response.text(), response.headers.get("content-type"));
  assert.equal(rest.length, 0);
  assert.equal(first.name, "manifest");
  assert.equal(first.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(first.body, manifest, "the manifest bytes are exactly what was signed");
  assert.equal(first.headers["expo-signature"], undefined, "no signature unless the app asks for one");
  assert.equal(second.name, "extensions");
  assert.deepEqual(JSON.parse(second.body), { assetRequestHeaders: {} });
});

test("an app that expects a signature gets the pre-signed one, which verifies against the manifest part's bytes", async () => {
  const response = await ask(withPointer(updatePointer()), { "expo-expect-signature": 'sig, keyid="main", alg="rsa-v1_5-sha256"' });
  const [part] = parts(await response.text(), response.headers.get("content-type"));
  const header = parseDictionary(part.headers["expo-signature"]);
  assert.equal(header.keyid, "main");
  assert.equal(header.alg, "rsa-v1_5-sha256");
  assert.ok(verify("sha256", Buffer.from(part.body), publicKey, Buffer.from(header.sig, "base64")));
});

test("a signature request for another key, or for an update published unsigned, is refused instead of served", async () => {
  const otherKey = await ask(withPointer(updatePointer()), { "expo-expect-signature": 'sig, keyid="rotated"' });
  assert.equal(otherKey.status, 400);
  const unsigned = await ask(withPointer(updatePointer({ sign: false })), { "expo-expect-signature": 'sig, keyid="main"' });
  assert.equal(unsigned.status, 409);
});

test("no update for the runtime is a 204 with the protocol headers and no body", async () => {
  const response = await ask({});
  assert.equal(response.status, 204);
  assertProtocolHeaders(response);
  assert.equal(response.headers.get("content-type"), null);
  assert.equal(await response.text(), "");
  assert.equal((await ask(withPointer(updatePointer()), { "expo-runtime-version": "another-runtime" })).status, 204, "pointers are per runtime");
  assert.equal((await ask(withPointer(updatePointer()), { "expo-platform": "android" })).status, 204, "and per platform");
});

test("a phone already running the latest update gets the signed noUpdateAvailable directive", async () => {
  const response = await ask(withPointer(updatePointer()), { "expo-current-update-id": UPDATE_ID.toUpperCase(), "expo-expect-signature": 'sig, keyid="main"' });
  assert.equal(response.status, 200);
  const [part, ...rest] = parts(await response.text(), response.headers.get("content-type"));
  assert.equal(rest.length, 0, "a directive comes without extensions");
  assert.equal(part.name, "directive");
  assert.deepEqual(JSON.parse(part.body), { type: "noUpdateAvailable" });
  assert.ok(verify("sha256", Buffer.from(part.body), publicKey, Buffer.from(parseDictionary(part.headers["expo-signature"]).sig, "base64")));
  const unsigned = await ask(withPointer(updatePointer({ sign: false })), { "expo-current-update-id": UPDATE_ID, "expo-expect-signature": "sig" });
  assert.equal(unsigned.status, 204, "an unsigned no-update directive falls back to an empty response");
});

test("a rollback serves the signed rollBackToEmbedded directive, and refuses a JSON-only client", async () => {
  const value = pointer({ type: "rollBackToEmbedded", createdAt: "2026-12-14T11:00:00.000Z", directive: rollback });
  const response = await ask(withPointer(value), { "expo-expect-signature": 'sig, keyid="main"' });
  const [part] = parts(await response.text(), response.headers.get("content-type"));
  assert.equal(part.name, "directive");
  assert.deepEqual(JSON.parse(part.body), { type: "rollBackToEmbedded", parameters: { commitTime: "2026-12-14T11:00:00.000Z" } });
  assert.ok(verify("sha256", Buffer.from(part.body), publicKey, Buffer.from(parseDictionary(part.headers["expo-signature"]).sig, "base64")));
  assert.equal((await ask(withPointer(value), { accept: "application/json" })).status, 406);
});

test("a JSON-only client gets the manifest as the body with the signature as a response header", async () => {
  const response = await ask(withPointer(updatePointer()), { accept: "application/expo+json", "expo-expect-signature": "sig" });
  assert.equal(response.headers.get("content-type"), "application/expo+json; charset=utf-8");
  assertProtocolHeaders(response);
  const body = await response.text();
  assert.equal(body, manifest);
  assert.ok(verify("sha256", Buffer.from(body), publicKey, Buffer.from(parseDictionary(response.headers.get("expo-signature")).sig, "base64")));
});

test("requests the protocol can't answer fail with the status the spec names", async () => {
  const objects = withPointer(updatePointer());
  assert.equal((await ask(objects, { "expo-protocol-version": null })).status, 406);
  assert.equal((await ask(objects, { "expo-protocol-version": "0" })).status, 406);
  assert.equal((await ask(objects, { "expo-platform": "web" })).status, 400);
  assert.equal((await ask(objects, { "expo-runtime-version": null })).status, 400);
  assert.equal((await ask(objects, { "expo-runtime-version": "../channels/x" })).status, 400);
  assert.equal((await ask(objects, { "expo-channel-name": "a/b" })).status, 400);
  assert.equal((await ask(objects, { accept: "text/html" })).status, 406);
  assert.equal((await ask(objects, {}, { method: "POST" })).status, 405);
  assert.equal((await ask(objects, {}, { path: "/" })).status, 404);
});

test("without expo-channel-name the default channel answers", async () => {
  const response = await ask(withPointer(updatePointer()), { "expo-channel-name": null });
  assert.equal(response.status, 200);
  assert.equal((await ask(withPointer(updatePointer()), { "expo-channel-name": "preview" })).status, 204);
});

test("assets are served immutable with their stored content type, and revalidate by etag", async () => {
  const hash = "a".repeat(64);
  const objects = { [assetKey(hash)]: { body: "bundle bytes", contentType: "application/javascript" } };
  const response = await ask(objects, {}, { path: `/assets/${hash}` });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/javascript");
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("etag"), '"e1"');
  assert.equal(await response.text(), "bundle bytes");
  assert.equal((await ask(objects, { "if-none-match": '"e1"' }, { path: `/assets/${hash}` })).status, 304);
  assert.equal((await ask(objects, {}, { path: `/assets/${"b".repeat(64)}` })).status, 404);
  assert.equal((await ask(objects, {}, { path: "/assets/not-a-hash" })).status, 404);
});

test("Accept negotiation honours q-values and wildcards, preferring multipart on a tie", () => {
  assert.equal(negotiate(null), "multipart/mixed");
  assert.equal(negotiate("multipart/mixed,application/expo+json,application/json"), "multipart/mixed");
  assert.equal(negotiate("application/json;q=0.9, multipart/mixed;q=0.5"), "application/json");
  assert.equal(negotiate("multipart/mixed;q=0, application/expo+json"), "application/expo+json");
  assert.equal(negotiate("*/*"), "multipart/mixed");
  assert.equal(negotiate("text/plain"), null);
  assert.equal(negotiate("multipart/mixed;q=0, */*;q=1"), "application/expo+json", "an explicit exclusion beats a wildcard");
  assert.equal(negotiate("application/*;q=0.2, application/json;q=0.8, multipart/*;q=0.5"), "application/json");
});

test("signature headers are structured-field dictionaries that parse back to what was signed", () => {
  const header = signatureHeader("ab+/c==", "main");
  assert.equal(header, 'sig="ab+/c==", keyid="main", alg="rsa-v1_5-sha256"');
  assert.deepEqual(parseDictionary(header), { sig: "ab+/c==", keyid: "main", alg: "rsa-v1_5-sha256" });
  assert.deepEqual(parseDictionary('sig, keyid="main"'), { sig: true, keyid: "main" });
  assert.deepEqual(parseDictionary("sig=?1;x=1, n=42"), { sig: true, n: 42 });
  assert.equal(signatureHeader("s", null), 'sig="s", alg="rsa-v1_5-sha256"');
});

test("multipart bodies frame each part with its headers and a closing boundary", () => {
  const body = new TextDecoder().decode(
    multipart([{ name: "manifest", contentType: "application/json", body: "{}", headers: { "expo-signature": 'sig="x"' } }], "b"),
  );
  assert.equal(
    body,
    '--b\r\ncontent-type: application/json\r\ncontent-disposition: form-data; name="manifest"\r\nexpo-signature: sig="x"\r\n\r\n{}\r\n--b--\r\n',
  );
});

test("R2 keys stay inside their prefix whatever a client sends", () => {
  assert.equal(pointerKey("testflight", "ios", RUNTIME), `channels/testflight/ios/${RUNTIME}.json`);
  assert.equal(updateKey(UPDATE_ID), `updates/${UPDATE_ID}.json`);
  assert.equal(buildKey("android", RUNTIME), `builds/android/${RUNTIME}.json`);
  assert.throws(() => pointerKey("..", "ios", RUNTIME));
  assert.throws(() => pointerKey("testflight", "web", RUNTIME));
  assert.throws(() => assetKey("../../x"));
});
