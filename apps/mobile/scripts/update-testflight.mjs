import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const certificate = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8")).expo.updates?.codeSigningCertificate;
const args = process.argv.slice(2);
const signing = [];
if (certificate && !args.some((arg) => arg === "--private-key-path" || arg.startsWith("--private-key-path="))) {
  const key = join(homedir(), ".private_keys", "milagre-ota-signing", "private-key.pem");
  if (!existsSync(key)) {
    console.error(`app.json signs updates with ${certificate}, but the private key is not at ${key}.`);
    process.exit(1);
  }
  signing.push("--private-key-path", key);
}

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const command = [
  "eas-cli@latest",
  "update",
  "--channel",
  "testflight",
  "--environment",
  "production",
  "--platform",
  "all",
  "--non-interactive",
  ...signing,
  ...args,
];
const { status, error } = spawnSync("npx", command, { stdio: "inherit", env: { ...process.env, EXPO_PUBLIC_GIT_COMMIT: commit } });
if (error) throw error;
process.exit(status ?? 1);
