import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  JOIN_PREFIX,
  LOAD_AGENT,
  leavePaths,
  registeredName,
  serviceLogs,
  checkDownload,
  consoleEnv,
  decodeJoinCode,
  fetchOk,
  loadAgentPlist,
  missingTools,
  runnerAsset,
  runnerEnvironment,
  runnerName,
} from "./steps.mjs";

const NOW = Date.UTC(2026, 11, 15, 12);
const fields = {
  repository: "the-ptf/milagre",
  console: "https://console.milagre.cloud",
  runnerToken: "AREG",
  expiresAt: "2026-12-15T13:00:00Z",
  clientId: "id.access",
  clientSecret: "secret",
};
const encode = (value) => JOIN_PREFIX + Buffer.from(JSON.stringify(value)).toString("base64");

test("a join code carries the repository, the runner token and the load token until it expires", () => {
  assert.deepEqual(decodeJoinCode(`  ${encode(fields)}\n`, NOW), fields);
  assert.throws(() => decodeJoinCode("hello", NOW), /isn't a join code/);
  assert.throws(() => decodeJoinCode(`${JOIN_PREFIX}e30`, NOW), /no repository/);
  assert.throws(() => decodeJoinCode(`${JOIN_PREFIX}%%%`, NOW), /cut off/);
  assert.throws(() => decodeJoinCode(encode({ ...fields, repository: "../x" }), NOW), /names no repository/);
  assert.throws(() => decodeJoinCode(encode(fields), Date.parse(fields.expiresAt)), /expired/);
});

test("the runner is named after the Mac", () => {
  assert.equal(runnerName("Victors-Mac-mini.local"), "victors-mac-mini");
  assert.equal(runnerName("Mac Studio (2)"), "mac-studio-2");
  assert.equal(runnerName("…"), "mac");
});

test("every missing build tool is named with how to get it", () => {
  const ready = { node: "24.13.0", xcode: "Xcode 26.1", pod: "1.16.2", javaHome: "/jdk", androidHome: "/sdk", hasAapt2: true };
  assert.deepEqual(missingTools(ready), []);
  const missing = missingTools({ node: "22.4.0", xcode: "", pod: "", javaHome: "", androidHome: "", hasAapt2: false });
  assert.equal(missing.length, 5);
  assert.match(missingTools({ ...ready, hasAapt2: false })[0], /build-tools/);
  assert.deepEqual(missingTools({ ...ready, node: "24.2.0" }), []);
});

test("the runner's environment is written out, never copied from the shell that joined", () => {
  const { env, path } = runnerEnvironment({ nodePath: "/n/bin/node", podPath: "/opt/homebrew/bin/pod", javaHome: "/jdk", androidHome: "/sdk" });
  assert.match(env, /^JAVA_HOME=\/jdk$/m);
  assert.match(env, /^ANDROID_HOME=\/sdk$/m);
  assert.equal(path, "/n/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin\n");
});

test("the runner download is GitHub's macOS arm64 build and must match its checksum", () => {
  const bytes = Buffer.from("runner");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const release = {
    tag_name: "v2.330.0",
    assets: [
      { name: "actions-runner-osx-x64-2.330.0.tar.gz", digest: `sha256:${"0".repeat(64)}`, browser_download_url: "x64" },
      { name: "actions-runner-osx-arm64-2.330.0.tar.gz", digest: `sha256:${sha256}`, browser_download_url: "arm64" },
    ],
  };
  assert.deepEqual(runnerAsset(release), { url: "arm64", name: "actions-runner-osx-arm64-2.330.0.tar.gz", sha256 });
  assert.throws(() => runnerAsset({ assets: [{ ...release.assets[1], digest: null }] }), /no checksum/);
  assert.throws(() => runnerAsset({ assets: [] }), /no macOS arm64/);
  checkDownload(bytes, sha256);
  assert.throws(() => checkDownload(Buffer.from("other"), sha256), /doesn't match/);
});

test("a refused GitHub request says what GitHub answered instead of reading the error as a release", async () => {
  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });
  const ok = await fetchOk("u", "the runner lookup", { fetcher: answer(200, { tag_name: "v2.339.1" }) });
  assert.equal((await ok.json()).tag_name, "v2.339.1");
  await assert.rejects(fetchOk("u", "the runner lookup", { fetcher: answer(403, { message: "API rate limit exceeded for 1.2.3.4." }) }), {
    message: "GitHub refused the runner lookup (403: API rate limit exceeded for 1.2.3.4.). Try again in a few minutes.",
  });
  await assert.rejects(fetchOk("u", "the download", { fetcher: async () => new Response("<html>", { status: 502 }) }), {
    message: "GitHub refused the download (502).",
  });
  let sent;
  await fetchOk("u", "x", { headers: { authorization: "Bearer t" }, fetcher: async (_url, init) => ((sent = init), new Response("{}")) });
  assert.equal(sent.headers.authorization, "Bearer t");
});

test("the load reporter is a LaunchAgent every 30 seconds with the console's service token in a private file", () => {
  assert.equal(consoleEnv({ computer: "mini", clientId: "id", clientSecret: "s" }), "CONSOLE_COMPUTER=mini\nCONSOLE_CLIENT_ID=id\nCONSOLE_CLIENT_SECRET=s\n");
  const plist = loadAgentPlist({ nodePath: "/n/node", script: "/a & b/report-load.mjs", log: "/log" });
  assert.match(plist, new RegExp(`<string>${LOAD_AGENT}</string>`));
  assert.match(plist, /<key>StartInterval<\/key>\n {2}<integer>30<\/integer>/);
  assert.match(plist, /\/a &amp; b\/report-load\.mjs/);
  assert.doesNotMatch(plist, /secret/i);
});

test("leaving removes the runner folder, the load reporter, its key and every log, and names the runner to remove in the console", () => {
  assert.deepEqual(leavePaths("/Users/mini"), {
    runner: "/Users/mini/actions-runner-milagre",
    loadAgent: `/Users/mini/Library/LaunchAgents/${LOAD_AGENT}.plist`,
    loadAgentDir: "/Users/mini/.milagre-console-agent",
    loadLog: "/Users/mini/Library/Logs/milagre-console-load.log",
    consoleEnv: "/Users/mini/.private_keys/milagre-console.env",
  });
  assert.equal(
    serviceLogs("/Users/mini/Library/LaunchAgents/actions.runner.the-ptf-milagre.mac-mini.plist\n", "/Users/mini"),
    "/Users/mini/Library/Logs/actions.runner.the-ptf-milagre.mac-mini",
  );
  assert.equal(serviceLogs("/Users/mini/Library/LaunchAgents/com.example.plist", "/Users/mini"), null);
  assert.equal(serviceLogs("", "/Users/mini"), null);
  assert.equal(registeredName('\uFEFF{"agentId":3,"agentName":"mac-mini"}'), "mac-mini");
  assert.equal(registeredName("not json"), null);
});
