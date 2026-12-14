import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { RELEASE_SIGNING_GRADLE, ascToken, exportOptionsPlist, latestBuildNumber, releaseGradle } from "./native.mjs";

const prebuilt = readFileSync(new URL("./fixtures/build.gradle", import.meta.url), "utf8");

test("the prebuilt Gradle file gets the build's versionCode and a release signing config read from the environment", () => {
  const gradle = releaseGradle(prebuilt, 57);
  assert.match(gradle, /^ {8}versionCode 57$/m);
  assert.doesNotMatch(gradle, /versionCode 1$/m);
  assert.ok(gradle.endsWith(RELEASE_SIGNING_GRADLE), "a later android block overrides the template's debug signing for release");
  for (const name of ["ANDROID_KEYSTORE_PATH", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD"])
    assert.ok(RELEASE_SIGNING_GRADLE.includes(`System.getenv("${name}")`), `${name} comes from the environment, never the command line`);
  assert.throws(() => releaseGradle("android {}", 57), /no versionCode/);
});

test("the export options ask for an App Store Connect IPA, signed automatically for the team, keeping our build number", () => {
  const plist = exportOptionsPlist();
  assert.match(plist, /<key>method<\/key>\n {2}<string>app-store-connect<\/string>/);
  assert.match(plist, /<key>teamID<\/key>\n {2}<string>9J2K2AFDLJ<\/string>/);
  assert.match(plist, /<key>signingStyle<\/key>\n {2}<string>automatic<\/string>/);
  assert.match(plist, /<key>manageAppVersionAndBuildNumber<\/key>\n {2}<false\/>/);
});

test("the App Store Connect token is an ES256 JWT for the key and issuer, valid ten minutes", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const token = ascToken({
    keyId: "KEY123",
    issuerId: "issuer-uuid",
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    now: 1_700_000_000_000,
  });
  const [header, payload, signature] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "ES256", kid: "KEY123", typ: "JWT" });
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), { iss: "issuer-uuid", iat: 1_700_000_000, exp: 1_700_000_600, aud: "appstoreconnect-v1" });
  assert.ok(verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
});

test("the next build number follows the highest one App Store Connect has, not the newest upload", async () => {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    return Response.json({
      data: [{ attributes: { version: "55" } }, { attributes: { version: "56" } }, { attributes: { version: "1.0" } }, { attributes: {} }],
    });
  };
  assert.equal(await latestBuildNumber({ token: "t", fetch }), 56);
  assert.match(requests[0].url, /filter\[app\]=6818804252/);
  assert.equal(requests[0].init.headers.authorization, "Bearer t");
  assert.equal(await latestBuildNumber({ token: "t", fetch: async () => Response.json({ data: [] }) }), 0);
  const pages = {
    first: { data: [{ attributes: { version: "40" } }], links: { next: "https://api.appstoreconnect.apple.com/v1/builds?cursor=2" } },
    "https://api.appstoreconnect.apple.com/v1/builds?cursor=2": { data: [{ attributes: { version: "61" } }], links: {} },
  };
  const paged = async (url) => Response.json(pages[url] ?? pages.first);
  assert.equal(await latestBuildNumber({ token: "t", fetch: paged }), 61, "older uploads on later pages can hold a higher number");
  const endless = async () => Response.json({ data: [], links: { next: "https://api.appstoreconnect.apple.com/v1/builds?cursor=again" } });
  await assert.rejects(latestBuildNumber({ token: "t", fetch: endless, maxPages: 3 }), /more than 3 pages/);
  await assert.rejects(latestBuildNumber({ token: "t", fetch: async () => new Response("no", { status: 401 }) }), /HTTP 401/);
});
