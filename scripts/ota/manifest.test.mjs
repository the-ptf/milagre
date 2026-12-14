import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildManifest,
  contentTypeFor,
  directiveText,
  keyMatchesCertificate,
  nextPointer,
  republishManifest,
  sameContent,
  signText,
  verifyText,
} from "./manifest.mjs";
import { cloudflareBucket } from "./r2.mjs";
import { handleRequest, parseDictionary } from "../../apps/updates/src/protocol.mjs";
import { pointerKey } from "../../apps/updates/src/keys.mjs";

const RUNTIME = "3ba668989a604eca504f4c05ab137416a5bd2031";
const scratch = mkdtempSync(join(tmpdir(), "milagre-ota-test-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

function throwawaySigningPair(name) {
  const key = join(scratch, `${name}-key.pem`);
  const certificate = join(scratch, `${name}-certificate.pem`);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", certificate, "-days", "1", "-subj", `/CN=${name}`], {
    stdio: "ignore",
  });
  return { key: readFileSync(key, "utf8"), certificate: readFileSync(certificate, "utf8") };
}

function exportFixture() {
  const dist = join(scratch, "dist");
  mkdirSync(join(dist, "_expo/static/js/android"), { recursive: true });
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(dist, "_expo/static/js/android/index-1.hbc"), "bundle");
  writeFileSync(join(dist, "assets/icon"), "png bytes");
  writeFileSync(join(dist, "assets/font"), "ttf bytes");
  writeFileSync(join(dist, "assets/icon-copy"), "png bytes");
  writeFileSync(
    join(dist, "metadata.json"),
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        android: {
          bundle: "_expo/static/js/android/index-1.hbc",
          assets: [
            { path: "assets/icon", ext: "png" },
            { path: "assets/font", ext: "ttf" },
            { path: "assets/icon-copy", ext: "png" },
          ],
        },
      },
    }),
  );
  return dist;
}

const sha256 = (text) => createHash("sha256").update(text).digest();
const expoClient = { name: "Milagre", version: "0.2.4", extra: { eas: { projectId: "53a87eea-769e-4d7c-a818-b9e2440cc065" } } };

function build(overrides = {}) {
  return buildManifest({
    distDir: exportFixture(),
    platform: "android",
    runtimeVersion: RUNTIME,
    baseUrl: "https://updates.milagre.cloud/",
    expoClient,
    id: "4b8b7a1e-1f6e-4a5b-9c3d-2e1f0a9b8c7d",
    createdAt: "2026-12-14T12:00:00.000Z",
    ...overrides,
  });
}

test("the manifest lists the launch asset and every asset by base64url SHA-256, MD5 key and content-addressed URL", () => {
  const { manifest, text, uploads } = build();
  assert.equal(text, JSON.stringify(manifest));
  assert.equal(manifest.runtimeVersion, RUNTIME);
  assert.deepEqual(manifest.launchAsset, {
    hash: sha256("bundle").toString("base64url"),
    key: createHash("md5").update("bundle").digest("hex"),
    contentType: "application/javascript",
    url: `https://updates.milagre.cloud/assets/${sha256("bundle").toString("hex")}`,
  });
  assert.equal(manifest.launchAsset.fileExtension, undefined, "the spec ignores a launch asset's extension");
  assert.deepEqual(
    manifest.assets.map(({ contentType, fileExtension, hash }) => [contentType, fileExtension, hash]),
    [
      ["image/png", ".png", sha256("png bytes").toString("base64url")],
      ["font/ttf", ".ttf", sha256("ttf bytes").toString("base64url")],
      ["image/png", ".png", sha256("png bytes").toString("base64url")],
    ],
  );
  assert.ok(
    manifest.assets.every((asset) => !/[+/=]/.test(asset.hash)),
    "base64url, unpadded",
  );
  assert.deepEqual(manifest.metadata, {});
  assert.deepEqual(
    manifest.extra,
    { expoClient, eas: { projectId: expoClient.extra.eas.projectId } },
    "Constants.expoConfig and the push project id survive an OTA launch",
  );
  assert.equal(uploads.length, 3, "identical files upload once");
  assert.deepEqual(uploads.map((upload) => upload.contentType).sort(), ["application/javascript", "font/ttf", "image/png"]);
});

test("an export without the platform's bundle is refused", () => {
  assert.throws(() => build({ platform: "ios" }), /has no ios bundle/);
});

test("content types cover what expo export writes and fall back to octet-stream", () => {
  assert.equal(contentTypeFor("png"), "image/png");
  assert.equal(contentTypeFor(".WAV"), "audio/wav");
  assert.equal(contentTypeFor("xml"), "application/xml");
  assert.equal(contentTypeFor("bin"), "application/octet-stream");
});

test("a manifest signed with the code signing key verifies against its certificate and nothing else", () => {
  const ours = throwawaySigningPair("ours");
  const theirs = throwawaySigningPair("theirs");
  const { text } = build();
  const signature = signText(text, ours.key);
  assert.ok(verifyText(text, signature, ours.certificate));
  assert.ok(!verifyText(`${text} `, signature, ours.certificate), "any byte change breaks it");
  assert.ok(!verifyText(text, signature, theirs.certificate));
  assert.ok(keyMatchesCertificate(ours.key, ours.certificate));
  assert.ok(!keyMatchesCertificate(theirs.key, ours.certificate), "publishing refuses a key the app would reject");
});

test("what the publisher signs is what the Worker serves, byte for byte", async () => {
  const pair = throwawaySigningPair("served");
  const { manifest, text } = build();
  const noUpdate = directiveText("noUpdateAvailable");
  const pointer = nextPointer(null, {
    channel: "testflight",
    platform: "android",
    runtimeVersion: RUNTIME,
    keyId: "main",
    current: { type: "update", id: manifest.id, createdAt: manifest.createdAt, manifest: text, signature: signText(text, pair.key) },
    noUpdate: { directive: noUpdate, signature: signText(noUpdate, pair.key) },
    entry: { type: "update", id: manifest.id, createdAt: manifest.createdAt },
  });
  const objects = { [pointerKey("testflight", "android", RUNTIME)]: JSON.stringify(pointer) };
  const response = await handleRequest(
    new Request("https://updates.milagre.cloud/manifest", {
      headers: {
        "expo-protocol-version": "1",
        "expo-platform": "android",
        "expo-runtime-version": RUNTIME,
        accept: "multipart/mixed",
        "expo-expect-signature": 'sig, keyid="main", alg="rsa-v1_5-sha256"',
      },
    }),
    { bucket: { getText: async (key) => objects[key] ?? null, getObject: async () => null }, defaultChannel: "testflight", boundary: "b" },
  );
  const body = await response.text();
  const [head, rest] = body.split("\r\n\r\n");
  const served = rest.slice(0, rest.indexOf("\r\n--b"));
  assert.equal(served, text);
  const sig = parseDictionary(/expo-signature: (.+)/.exec(head)[1]).sig;
  assert.ok(verifyText(served, sig, pair.certificate));
});

test("republishing keeps the assets and gets a new id and creation time, so phones take it as newer", () => {
  const { manifest, text } = build();
  const again = republishManifest(text, { id: "5c9c8b2f-2a7f-4b6c-8d4e-3f2a1b0c9d8e", createdAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(again.manifest.id, "5c9c8b2f-2a7f-4b6c-8d4e-3f2a1b0c9d8e");
  assert.equal(again.manifest.createdAt, "2026-12-15T00:00:00.000Z");
  assert.deepEqual(again.manifest.assets, manifest.assets);
  assert.ok(sameContent(manifest, again.manifest), "same bundle and assets");
  const other = buildManifest({
    distDir: exportFixture(),
    platform: "android",
    runtimeVersion: RUNTIME,
    baseUrl: "https://x",
    expoClient: { name: "changed" },
  });
  assert.ok(!sameContent(manifest, other.manifest), "a config change is new content");
  assert.ok(!sameContent(manifest, build({ baseUrl: "https://updates.example.test/" }).manifest), "a new host serves different URLs");
});

test("directives serialize to the exact bodies the client verifies", () => {
  assert.equal(directiveText("noUpdateAvailable"), '{"type":"noUpdateAvailable"}');
  assert.equal(
    directiveText("rollBackToEmbedded", { commitTime: "2026-12-14T00:00:00.000Z" }),
    '{"type":"rollBackToEmbedded","parameters":{"commitTime":"2026-12-14T00:00:00.000Z"}}',
  );
});

test("the pointer keeps the newest 50 publishes as history, newest first", () => {
  let pointer = null;
  for (let index = 0; index < 55; index++)
    pointer = nextPointer(pointer, {
      channel: "testflight",
      platform: "ios",
      runtimeVersion: RUNTIME,
      keyId: null,
      current: { type: "update", id: `u${index}`, createdAt: String(index), manifest: "{}", signature: null },
      noUpdate: null,
      entry: { type: "update", id: `u${index}` },
    });
  assert.equal(pointer.history.length, 50);
  assert.equal(pointer.history[0].id, "u54");
  assert.equal(pointer.history.at(-1).id, "u5");
  assert.equal(pointer.current.id, "u54");
});

test("the R2 client talks to the Cloudflare API, retries server errors and never puts the token in an error", async () => {
  const calls = [];
  const replies = [new Response("busy", { status: 503 }), new Response("{}", { status: 200 }), new Response("{}", { status: 404 })];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return replies.shift() ?? new Response(JSON.stringify({ errors: [{ code: 10000, message: "Authentication error" }] }), { status: 403 });
  };
  const bucket = cloudflareBucket({ accountId: "acct", token: "secret-token", bucket: "milagre-updates", fetch, wait: async () => {} });
  await bucket.put("channels/testflight/ios/abc.json", "{}", "application/json");
  assert.equal(calls.length, 2, "the 503 was retried");
  assert.equal(calls[1].url, "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/milagre-updates/objects/channels/testflight/ios/abc.json");
  assert.equal(calls[1].init.method, "PUT");
  assert.equal(calls[1].init.headers.authorization, "Bearer secret-token");
  assert.equal(calls[1].init.headers["content-type"], "application/json");
  assert.equal(await bucket.getText("missing"), null, "a missing object reads as null");
  const error = await bucket.getText("forbidden").catch((caught) => caught);
  assert.match(error.message, /HTTP 403 10000 Authentication error/);
  assert.ok(!error.message.includes("secret-token"));
  assert.throws(() => cloudflareBucket({ bucket: "b" }), /CLOUDFLARE_ACCOUNT_ID/);
});
