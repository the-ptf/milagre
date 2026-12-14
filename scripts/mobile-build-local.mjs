#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { ANDROID_SIGNING_ENV, TEAM_ID, ascToken, exportOptionsPlist, latestBuildNumber, releaseGradle } from "./mobile-build/native.mjs";

const USAGE = `Usage: node scripts/mobile-build-local.mjs --platform <ios|android> [options]

Builds a release of apps/mobile on this Mac: expo prebuild --clean, then an App Store IPA (xcodebuild archive and
-exportArchive, automatic signing for team ${TEAM_ID}) or signed per-ABI APKs and an AAB (gradlew).

  --build-number <n>   default: one past the highest of App Store Connect's builds and --after
  --after <n>          a number already in use elsewhere, such as the update server's highest registered build
  --output <dir>       where the IPA, APKs and AAB go (default: a new temp directory)
  --summary <file>     write { platform, runtimeVersion, buildNumber, version, commit, files } as JSON
  --upload             iOS: upload the IPA to TestFlight with altool
  --number-only        print the build number this build would get and stop
  --keep               leave apps/mobile/ios, apps/mobile/android and the intermediate build files

iOS needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH (the .p8 file). Android needs ${ANDROID_SIGNING_ENV.join(", ")},
and the App Store Connect variables unless --build-number is given.`;

const root = resolve(import.meta.dirname, "..");
const mobile = join(root, "apps/mobile");

const { values: args } = parseArgs({
  options: {
    platform: { type: "string" },
    "build-number": { type: "string" },
    after: { type: "string" },
    output: { type: "string" },
    summary: { type: "string" },
    upload: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    "number-only": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

function stop(message) {
  throw new Error(message);
}

const run = (command, commandArgs, options = {}) => execFileSync(command, commandArgs, { cwd: mobile, stdio: "inherit", ...options });
const output = (command, commandArgs, options = {}) =>
  execFileSync(command, commandArgs, { cwd: mobile, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }).trim();

function wholeNumber(flag, value, least) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < least) stop(`${flag} must be a whole number of at least ${least}.`);
  return number;
}

function absoluteEnv(names) {
  for (const name of names) if (process.env[name]) process.env[name] = resolve(process.env[name]);
}

function outsideGenerated(flag, path) {
  const full = resolve(path);
  const generated = ["ios", "android", "modules"].map((dir) => join(mobile, dir));
  if (generated.some((dir) => full === dir || full.startsWith(`${dir}${sep}`)))
    stop(`${flag} ${full} is inside a folder the build regenerates or cleans. Pick a path outside apps/mobile/ios, android and modules.`);
  return full;
}

function asc() {
  const { ASC_KEY_ID: keyId, ASC_ISSUER_ID: issuerId, ASC_KEY_PATH: keyPath } = process.env;
  if (!keyId || !issuerId || !keyPath) return null;
  if (!existsSync(keyPath)) stop(`ASC_KEY_PATH points at ${keyPath}, which does not exist.`);
  return { keyId, issuerId, keyPath };
}

async function buildNumber(credentials) {
  const after = args.after === undefined ? 0 : wholeNumber("--after", args.after, 0);
  if (args["build-number"]) {
    const number = wholeNumber("--build-number", args["build-number"], 1);
    if (number <= after) stop(`--build-number ${number} is not above ${after}, which is already in use.`);
    return number;
  }
  if (!credentials) {
    if (args.after === undefined)
      stop("Set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH to number the build after TestFlight's highest, or pass --build-number or --after.");
    console.error(`No App Store Connect key; numbering the build after ${after}.`);
    return after + 1;
  }
  const token = ascToken({ keyId: credentials.keyId, issuerId: credentials.issuerId, privateKeyPem: readFileSync(credentials.keyPath, "utf8") });
  const latest = await latestBuildNumber({ token });
  const number = Math.max(latest, after) + 1;
  console.error(`App Store Connect's highest build is ${latest} and --after is ${after}; this one is ${number}.`);
  return number;
}

function prebuild(platform) {
  run("npx", ["expo", "prebuild", "--clean", "--no-install", "--platform", platform]);
}

function buildIos({ number, version, work, out, credentials }) {
  const ios = join(mobile, "ios");
  run("pod", ["install"], { cwd: ios });
  const workspace = readdirSync(ios).find((name) => name.endsWith(".xcworkspace"));
  if (!workspace) stop("expo prebuild made no .xcworkspace in apps/mobile/ios.");
  const scheme = basename(workspace, ".xcworkspace");
  run("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleVersion ${number}`, join(ios, scheme, "Info.plist")]);
  const authentication = credentials
    ? [
        "-allowProvisioningUpdates",
        "-authenticationKeyPath",
        credentials.keyPath,
        "-authenticationKeyID",
        credentials.keyId,
        "-authenticationKeyIssuerID",
        credentials.issuerId,
      ]
    : ["-allowProvisioningUpdates"];
  const archive = join(work, `${scheme}.xcarchive`);
  run("xcodebuild", [
    "-workspace",
    join(ios, workspace),
    "-scheme",
    scheme,
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=iOS",
    "-archivePath",
    archive,
    "-derivedDataPath",
    join(work, "DerivedData"),
    ...authentication,
    `DEVELOPMENT_TEAM=${TEAM_ID}`,
    `CURRENT_PROJECT_VERSION=${number}`,
    `MARKETING_VERSION=${version}`,
    "archive",
  ]);
  const options = join(work, "ExportOptions.plist");
  writeFileSync(options, exportOptionsPlist());
  const exported = join(work, "export");
  run("xcodebuild", ["-exportArchive", "-archivePath", archive, "-exportPath", exported, "-exportOptionsPlist", options, ...authentication]);
  const ipa = readdirSync(exported).find((name) => name.endsWith(".ipa"));
  if (!ipa) stop(`xcodebuild -exportArchive wrote no IPA to ${exported}.`);
  const file = join(out, `Milagre-${version}-${number}.ipa`);
  copyFileSync(join(exported, ipa), file);
  if (args.upload) upload(file, credentials, work);
  return [file];
}

function upload(ipa, credentials, work) {
  if (!credentials) stop("--upload needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH.");
  const keys = join(work, "private_keys");
  mkdirSync(keys, { mode: 0o700 });
  const key = join(keys, `AuthKey_${credentials.keyId}.p8`);
  copyFileSync(credentials.keyPath, key);
  chmodSync(key, 0o600);
  run("xcrun", ["altool", "--upload-app", "--type", "ios", "--file", ipa, "--apiKey", credentials.keyId, "--apiIssuer", credentials.issuerId], {
    env: { ...process.env, API_PRIVATE_KEYS_DIR: keys },
  });
  rmSync(keys, { recursive: true, force: true });
  console.log(`Uploaded ${basename(ipa)} to App Store Connect; it reaches TestFlight once Apple finishes processing it.`);
}

function buildAndroid({ number, version, out }) {
  const android = join(mobile, "android");
  const gradle = join(android, "app", "build.gradle");
  writeFileSync(gradle, releaseGradle(readFileSync(gradle, "utf8"), number));
  run("./gradlew", ["app:assembleRelease", "app:bundleRelease", "--no-daemon"], { cwd: android });
  const apks = join(android, "app/build/outputs/apk/release");
  const files = readdirSync(apks)
    .filter((name) => name.endsWith(".apk"))
    .map((name) => {
      const file = join(out, name.replace(/^app-/, `Milagre-${version}-${number}-`));
      copyFileSync(join(apks, name), file);
      return file;
    });
  const bundle = join(out, `Milagre-${version}-${number}.aab`);
  copyFileSync(join(android, "app/build/outputs/bundle/release/app-release.aab"), bundle);
  return [...files, bundle];
}

async function main() {
  if (args.help) return console.log(USAGE);
  if (args["number-only"]) {
    absoluteEnv(["ASC_KEY_PATH"]);
    return console.log(await buildNumber(asc()));
  }
  const platform = args.platform;
  if (platform !== "ios" && platform !== "android") stop(USAGE);
  if (process.platform !== "darwin") stop("Local phone builds run on macOS.");
  absoluteEnv(["ASC_KEY_PATH", "ANDROID_KEYSTORE_PATH"]);
  const outputDir = args.output && outsideGenerated("--output", args.output);
  const summaryFile = args.summary && outsideGenerated("--summary", args.summary);
  for (const dir of ["ios", "android"])
    if (existsSync(join(mobile, dir)))
      stop(`apps/mobile/${dir} exists. Move it aside: the build regenerates it with expo prebuild --clean and removes it afterwards.`);

  if (platform === "android") {
    const missing = ANDROID_SIGNING_ENV.filter((name) => !process.env[name]);
    if (missing.length) stop(`Set ${missing.join(", ")} to sign the Android build.`);
    if (!existsSync(process.env.ANDROID_KEYSTORE_PATH)) stop(`ANDROID_KEYSTORE_PATH points at ${process.env.ANDROID_KEYSTORE_PATH}, which does not exist.`);
  }
  const credentials = asc();
  if (platform === "ios" && !credentials) stop("Set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH: xcodebuild signs and uploads with that App Store Connect key.");
  const runtimeVersion = JSON.parse(output("npx", ["expo-updates", "fingerprint:generate", "--platform", platform])).hash;
  const version = JSON.parse(readFileSync(join(mobile, "app.json"), "utf8")).expo.version;
  const commit = output("git", ["rev-parse", "HEAD"]);
  const number = await buildNumber(credentials);
  const out = outputDir || mkdtempSync(join(tmpdir(), "milagre-mobile-build-"));
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "milagre-mobile-work-"));
  console.log(`Building ${platform} ${version} (${number}), runtime ${runtimeVersion}, commit ${commit.slice(0, 8)}.`);
  try {
    prebuild(platform);
    const files = platform === "ios" ? buildIos({ number, version, work, out, credentials }) : buildAndroid({ number, version, out });
    const summary = { platform, runtimeVersion, buildNumber: number, version, commit, files };
    if (summaryFile) writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (!args.keep) {
      rmSync(work, { recursive: true, force: true });
      for (const dir of ["ios", "android"]) rmSync(join(mobile, dir), { recursive: true, force: true });
      for (const module of readdirSync(join(mobile, "modules")))
        for (const dir of ["android/build", "android/.cxx"]) rmSync(join(mobile, "modules", module, dir), { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
