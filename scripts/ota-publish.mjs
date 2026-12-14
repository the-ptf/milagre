#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HIGHEST_BUILD_KEY, PLATFORMS, assetKey, buildKey, pointerKey, updateKey, validSegment } from "../apps/updates/src/keys.mjs";
import { buildManifest, directiveText, keyMatchesCertificate, nextPointer, republishManifest, sameContent, signText, verifyText } from "./ota/manifest.mjs";
import { cloudflareBucket } from "./ota/r2.mjs";

const USAGE = `Usage: node scripts/ota-publish.mjs <command> [--platform <ios|android>] [options]

  publish         export apps/mobile, sign the manifest and make it the channel's latest update
  republish       --update <id>: publish an earlier update again as the newest one (roll back to it)
  rollback        point phones on this runtime back at the update embedded in their build
  register-build  --runtime-version <hash> --build-number <n>: record a shipped build so publish accepts its runtime
  highest-build   print the highest build number reserved or registered on either platform
  reserve-build   --build-number <n>: claim a build number before the build ships, so no later build takes it
  status          print what the channel serves for this checkout's runtime

  --channel <name>            default testflight
  --message <text>            what changed (publish, republish, rollback)
  --private-key-path <file>   code signing key (/dev/stdin reads it from a pipe); or EXPO_UPDATES_PRIVATE_KEY_PATH
  --base-url <url>            asset URL origin, default https://updates.milagre.cloud
  --bucket <name>             R2 bucket, default milagre-updates
  --dry-run --out <dir>       write the objects to <dir> instead of R2

Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, except a dry run.`;

const root = resolve(import.meta.dirname, "..");
const mobile = join(root, "apps/mobile");
const JSON_TYPE = "application/json";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    platform: { type: "string" },
    channel: { type: "string", default: "testflight" },
    message: { type: "string", default: "" },
    "private-key-path": { type: "string" },
    "base-url": { type: "string", default: "https://updates.milagre.cloud" },
    bucket: { type: "string", default: "milagre-updates" },
    "runtime-version": { type: "string" },
    "build-number": { type: "string" },
    update: { type: "string" },
    commit: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

const fail = (message) => {
  throw new Error(message);
};

const output = (command, commandArgs, options = {}) =>
  execFileSync(command, commandArgs, { cwd: mobile, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024, ...options });

const fingerprint = (platform) => JSON.parse(output("npx", ["expo-updates", "fingerprint:generate", "--platform", platform])).hash;

function signing() {
  const updates = JSON.parse(readFileSync(join(mobile, "app.json"), "utf8")).expo.updates ?? {};
  if (!updates.codeSigningCertificate) {
    if (!args["dry-run"])
      fail("app.json sets no updates.codeSigningCertificate. updates.milagre.cloud serves signed updates only, to builds that embed the certificate.");
    return { keyId: null, sign: () => null, verify: () => true, note: "unsigned dry run" };
  }
  const path = args["private-key-path"] ?? process.env.EXPO_UPDATES_PRIVATE_KEY_PATH;
  delete process.env.EXPO_UPDATES_PRIVATE_KEY_PATH;
  if (!path) fail(`app.json signs updates with ${updates.codeSigningCertificate}: pass --private-key-path or set EXPO_UPDATES_PRIVATE_KEY_PATH.`);
  const key = readFileSync(path, "utf8");
  const certificate = readFileSync(resolve(mobile, updates.codeSigningCertificate), "utf8");
  if (!keyMatchesCertificate(key, certificate)) fail(`The private key at ${path} does not match ${updates.codeSigningCertificate}.`);
  const keyId = updates.codeSigningMetadata?.keyid ?? "root";
  return {
    keyId,
    sign: (text) => signText(text, key),
    verify: (text, signature) => Boolean(signature) && verifyText(text, signature, certificate),
    note: `signed with key ${keyId}`,
  };
}

function bucket() {
  const credentials = { accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, bucket: args.bucket };
  delete process.env.CLOUDFLARE_API_TOKEN;
  if (!args["dry-run"]) return cloudflareBucket(credentials);
  if (!args.out) fail("--dry-run needs --out <dir>.");
  const remote = credentials.accountId && credentials.token ? cloudflareBucket(credentials) : null;
  const indexFile = join(args.out, "index.json");
  const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : {};
  return {
    remote: Boolean(remote),
    getText: async (key) => (remote ? remote.getText(key) : null),
    async put(key, body, contentType) {
      const file = join(args.out, key);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
      index[key] = contentType;
      writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`);
    },
  };
}

const readJson = async (store, key) => {
  const text = await store.getText(key);
  return text ? JSON.parse(text) : null;
};

async function requireBuild(store, platform, runtimeVersion) {
  if (store.remote === false)
    return console.log(`Dry run without Cloudflare credentials: not checking that a ${platform} build has runtime ${runtimeVersion}.`);
  const build = await readJson(store, buildKey(platform, runtimeVersion));
  if (!build)
    fail(
      `No shipped ${platform} build has runtime ${runtimeVersion}, so this update would reach no phone. Run Mobile release (local) for ${platform} from the branch whose native change made this fingerprint first.`,
    );
  const [latest] = build.builds;
  console.log(
    `${platform} build ${latest.buildNumber} (commit ${latest.commit?.slice(0, 8) ?? "unknown"}) has runtime ${runtimeVersion} and takes this update.`,
  );
}

async function putAll(store, uploads) {
  const queue = [...uploads];
  const worker = async () => {
    for (let upload = queue.shift(); upload; upload = queue.shift()) await store.put(assetKey(upload.sha256Hex), upload.bytes, upload.contentType);
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

const gitCommit = () => process.env.GITHUB_SHA ?? output("git", ["rev-parse", "HEAD"]).trim();
const gitRef = () => process.env.GITHUB_REF_NAME ?? output("git", ["rev-parse", "--abbrev-ref", "HEAD"]).trim();

function report(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function flip(store, { platform, runtimeVersion, keyId, sign, current, entry, before }) {
  const key = pointerKey(args.channel, platform, runtimeVersion);
  const latest = await store.getText(key);
  if (latest !== before) fail(`Another publish changed ${key} while this one ran; nothing was flipped. Run it again.`);
  const noUpdate = directiveText("noUpdateAvailable");
  const pointer = nextPointer(latest ? JSON.parse(latest) : null, {
    channel: args.channel,
    platform,
    runtimeVersion,
    keyId,
    current,
    noUpdate: { directive: noUpdate, signature: sign(noUpdate) },
    entry: { ...entry, createdAt: current.createdAt, commit: gitCommit(), ref: gitRef(), message: args.message },
  });
  await store.put(key, JSON.stringify(pointer), JSON_TYPE);
}

async function publish(store, platform, signer) {
  const runtimeVersion = fingerprint(platform);
  await requireBuild(store, platform, runtimeVersion);
  const commit = gitCommit();
  const dist = mkdtempSync(join(tmpdir(), "milagre-ota-"));
  try {
    output("npx", ["expo", "export", "--platform", platform, "--output-dir", dist], {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, EXPO_PUBLIC_GIT_COMMIT: commit.slice(0, 7) },
    });
    const expoClient = JSON.parse(output("npx", ["expo", "config", "--type", "public", "--json"]));
    const built = buildManifest({ distDir: dist, platform, runtimeVersion, baseUrl: args["base-url"], expoClient });
    const before = await store.getText(pointerKey(args.channel, platform, runtimeVersion));
    const previous = before ? JSON.parse(before) : null;
    if (previous?.current?.type === "update" && sameContent(JSON.parse(previous.current.manifest), built.manifest))
      return report(`${platform}: ${args.channel} already serves this bundle as update ${previous.current.id}; nothing to publish.`);
    await putAll(store, built.uploads);
    const { id, createdAt } = built.manifest;
    const signature = signer.sign(built.text);
    const record = {
      id,
      channel: args.channel,
      platform,
      runtimeVersion,
      createdAt,
      commit,
      ref: gitRef(),
      message: args.message,
      keyId: signer.keyId,
      manifest: built.text,
      signature,
    };
    await store.put(updateKey(id), JSON.stringify(record), JSON_TYPE);
    await flip(store, {
      platform,
      runtimeVersion,
      ...signer,
      current: { type: "update", id, createdAt, manifest: built.text, signature },
      entry: { type: "update", id },
      before,
    });
    report(`${platform} OTA update ${id}, runtime ${runtimeVersion}, ${gitRef()} ${commit.slice(0, 8)}, ${built.uploads.length} assets, ${signer.note}`);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
}

async function republish(store, platform, signer) {
  if (!validSegment(args.update)) fail("republish needs --update <id> from status's history.");
  const record = await readJson(store, updateKey(args.update));
  if (!record) fail(`No update ${args.update} in ${args.bucket}.`);
  if (record.platform !== platform || record.channel !== args.channel) fail(`Update ${args.update} is a ${record.platform} update on ${record.channel}.`);
  if (JSON.parse(record.manifest).id !== record.id || !signer.verify(record.manifest, record.signature))
    fail(`Update ${record.id}'s stored manifest does not carry a valid signature from ${signer.keyId}; refusing to sign it again.`);
  await requireBuild(store, platform, record.runtimeVersion);
  const before = await store.getText(pointerKey(args.channel, platform, record.runtimeVersion));
  const { manifest, text } = republishManifest(record.manifest);
  const signature = signer.sign(text);
  const copy = {
    ...record,
    id: manifest.id,
    createdAt: manifest.createdAt,
    message: args.message,
    republishedFrom: record.id,
    keyId: signer.keyId,
    manifest: text,
    signature,
  };
  await store.put(updateKey(manifest.id), JSON.stringify(copy), JSON_TYPE);
  await flip(store, {
    platform,
    runtimeVersion: record.runtimeVersion,
    ...signer,
    current: { type: "update", id: manifest.id, createdAt: manifest.createdAt, manifest: text, signature },
    entry: { type: "update", id: manifest.id, republishedFrom: record.id },
    before,
  });
  report(`${platform}: republished ${record.id} as ${manifest.id} on runtime ${record.runtimeVersion}, ${signer.note}`);
}

async function rollback(store, platform, signer) {
  const runtimeVersion = args["runtime-version"] ?? fingerprint(platform);
  const createdAt = new Date().toISOString();
  const directive = directiveText("rollBackToEmbedded", { commitTime: createdAt });
  const before = await store.getText(pointerKey(args.channel, platform, runtimeVersion));
  await flip(store, {
    platform,
    runtimeVersion,
    ...signer,
    current: { type: "rollBackToEmbedded", createdAt, directive, signature: signer.sign(directive) },
    entry: { type: "rollBackToEmbedded" },
    before,
  });
  report(`${platform}: runtime ${runtimeVersion} on ${args.channel} rolls back to the embedded update, ${signer.note}`);
}

async function registerBuild(store, platform) {
  const runtimeVersion = args["runtime-version"];
  const buildNumber = Number(args["build-number"]);
  if (!validSegment(runtimeVersion) || !Number.isInteger(buildNumber) || buildNumber < 1)
    fail("register-build needs --runtime-version <hash> and --build-number <n>.");
  const key = buildKey(platform, runtimeVersion);
  const previous = (await readJson(store, key))?.builds ?? [];
  const build = { buildNumber, commit: args.commit ?? gitCommit(), ref: gitRef(), registeredAt: new Date().toISOString() };
  await store.put(
    key,
    JSON.stringify({ platform, runtimeVersion, builds: [build, ...previous.filter((entry) => entry.buildNumber !== buildNumber)].slice(0, 20) }),
    JSON_TYPE,
  );
  if (buildNumber > (await highest(store))) await store.put(HIGHEST_BUILD_KEY, JSON.stringify({ buildNumber }), JSON_TYPE);
  report(`${platform} build ${buildNumber} registered for runtime ${runtimeVersion}; OTA updates for it can publish now.`);
}

const highest = async (store) => (await readJson(store, HIGHEST_BUILD_KEY))?.buildNumber ?? 0;

async function highestBuild(store) {
  console.log(await highest(store));
}

async function reserveBuild(store) {
  const buildNumber = Number(args["build-number"]);
  if (!Number.isInteger(buildNumber) || buildNumber < 1) fail("reserve-build needs --build-number <n>.");
  const taken = await highest(store);
  if (buildNumber <= taken) fail(`Build number ${buildNumber} is not above ${taken}, the highest already reserved or registered.`);
  await store.put(HIGHEST_BUILD_KEY, JSON.stringify({ buildNumber }), JSON_TYPE);
  report(`Build number ${buildNumber} reserved.`);
}

async function status(store, platform) {
  const runtimeVersion = args["runtime-version"] ?? fingerprint(platform);
  const pointer = await readJson(store, pointerKey(args.channel, platform, runtimeVersion));
  const builds = (await readJson(store, buildKey(platform, runtimeVersion)))?.builds ?? [];
  console.log(`${platform} runtime ${runtimeVersion} on ${args.channel}`);
  console.log(`  builds: ${builds.map((build) => build.buildNumber).join(", ") || "none registered"}`);
  if (!pointer) return console.log("  serves: nothing (phones keep their embedded update)");
  console.log(`  serves: ${pointer.current.type === "update" ? `update ${pointer.current.id}` : "rollback to embedded"} since ${pointer.current.createdAt}`);
  for (const entry of pointer.history)
    console.log(
      `  ${entry.createdAt}  ${entry.type === "update" ? entry.id : "rollBackToEmbedded"}  ${entry.ref ?? ""} ${entry.commit?.slice(0, 8) ?? ""}  ${entry.message ?? ""}`,
    );
}

const COMMANDS = { publish, republish, rollback, "register-build": registerBuild, "highest-build": highestBuild, "reserve-build": reserveBuild, status };

async function main() {
  const command = COMMANDS[positionals[0]];
  if (args.help || !command) {
    console.log(USAGE);
    process.exit(args.help ? 0 : 2);
  }
  if (command !== highestBuild && command !== reserveBuild && !PLATFORMS.includes(args.platform)) fail("--platform must be ios or android.");
  if (!validSegment(args.channel)) fail("--channel must be letters, digits, dots, dashes or underscores.");
  const store = bucket();
  const signer = ["publish", "republish", "rollback"].includes(positionals[0]) ? signing() : null;
  await command(store, args.platform, signer);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
