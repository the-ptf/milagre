#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import {
  LOAD_AGENT,
  RUNNER_LABEL,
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

const HELP = `npm run runner:join -- [--name <runner name>] [--replace]

Makes this Mac a build computer for Milagre's phone releases. Make a join code in the console
(Runners › Add computer) and paste it when asked. It checks the build tools, installs GitHub's runner in
~/actions-runner-milagre with the label ${RUNNER_LABEL} as a LaunchAgent of this user, and reports this Mac's
load to the console every 30 seconds. To stop being a build computer, run npm run runner:leave.`;

const home = os.homedir();
const RUNNER_DIR = join(home, "actions-runner-milagre");
const AGENTS = join(home, "Library", "LaunchAgents");
const RELEASE = "https://api.github.com/repos/actions/runner/releases/latest";

const stop = (message) => {
  console.error(`\n${message}`);
  process.exit(1);
};
const say = (message) => console.log(`• ${message}`);
const output = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) stop(`${command} ${args[0] ?? ""} failed.`);
};

function tools() {
  const androidHome =
    [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(home, "Library", "Android", "sdk")].find((dir) => dir && existsSync(dir)) ?? "";
  const buildTools = androidHome ? join(androidHome, "build-tools") : "";
  return {
    node: process.versions.node,
    nodePath: process.execPath,
    xcode: output("xcodebuild", ["-version"]).split("\n")[0] ?? "",
    pod: output("pod", ["--version"]),
    podPath: output("/usr/bin/which", ["pod"]),
    javaHome: process.env.JAVA_HOME || output("/usr/libexec/java_home", ["-v", "17"]),
    androidHome,
    hasAapt2: !!buildTools && existsSync(buildTools) && readdirSync(buildTools).some((version) => existsSync(join(buildTools, version, "aapt2"))),
  };
}

async function installRunner(code, name, environment, replace) {
  if (existsSync(join(RUNNER_DIR, ".runner")) && !replace) stop(`${RUNNER_DIR} already holds a runner. Run again with -- --replace to set it up anew.`);
  const token = process.env.GITHUB_TOKEN || output("gh", ["auth", "token"]);
  const headers = token ? { accept: "application/vnd.github+json", authorization: `Bearer ${token}` } : { accept: "application/vnd.github+json" };
  const release = await (await fetchOk(RELEASE, "the runner lookup", { headers })).json();
  const asset = runnerAsset(release);
  say(`Downloading ${asset.name}`);
  const bytes = Buffer.from(await (await fetchOk(asset.url, `the ${asset.name} download`)).arrayBuffer());
  checkDownload(bytes, asset.sha256);
  mkdirSync(RUNNER_DIR, { recursive: true });
  const archive = join(os.tmpdir(), asset.name);
  writeFileSync(archive, bytes);
  run("tar", ["-xzf", archive, "-C", RUNNER_DIR]);
  if (existsSync(join(RUNNER_DIR, ".service"))) run("./svc.sh", ["uninstall"], { cwd: RUNNER_DIR });
  run(
    "./config.sh",
    [
      "--unattended",
      "--url",
      `https://github.com/${code.repository}`,
      "--token",
      code.runnerToken,
      "--name",
      name,
      "--labels",
      RUNNER_LABEL,
      "--work",
      "_work",
      "--replace",
    ],
    { cwd: RUNNER_DIR },
  );
  writeFileSync(join(RUNNER_DIR, ".env"), environment.env);
  writeFileSync(join(RUNNER_DIR, ".path"), environment.path);
  run("./svc.sh", ["install"], { cwd: RUNNER_DIR });
  const plist = join(AGENTS, `actions.runner.${code.repository.replace("/", "-")}.${name}.plist`);
  spawnSync("plutil", ["-remove", "SessionCreate", plist], { stdio: "ignore" });
  run("./svc.sh", ["start"], { cwd: RUNNER_DIR });
}

function installLoadReporter(code, name, nodePath) {
  const agentDir = join(home, ".milagre-console-agent");
  const keys = join(home, ".private_keys");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(keys, { recursive: true, mode: 0o700 });
  const script = join(agentDir, "report-load.mjs");
  copyFileSync(new URL("../../apps/console/agent/report-load.mjs", import.meta.url), script);
  const envFile = join(keys, "milagre-console.env");
  writeFileSync(envFile, consoleEnv({ computer: name, clientId: code.clientId, clientSecret: code.clientSecret }), { mode: 0o600 });
  chmodSync(envFile, 0o600);
  const plist = join(AGENTS, `${LOAD_AGENT}.plist`);
  const domain = `gui/${process.getuid()}`;
  spawnSync("launchctl", ["bootout", `${domain}/${LOAD_AGENT}`], { stdio: "ignore" });
  writeFileSync(plist, loadAgentPlist({ nodePath, script, log: join(home, "Library", "Logs", "milagre-console-load.log") }));
  run("launchctl", ["bootstrap", domain, plist]);
}

async function main() {
  const { values } = parseArgs({ options: { name: { type: "string" }, replace: { type: "boolean" }, help: { type: "boolean" } } });
  if (values.help) return console.log(HELP);
  if (process.platform !== "darwin" || process.arch !== "arm64") stop("A build computer is a Mac with Apple silicon.");
  const found = tools();
  const missing = missingTools(found);
  if (missing.length) stop(`Install these first, then run npm run runner:join again:\n${missing.map((line) => `  - ${line}`).join("\n")}`);
  say(`${found.xcode}, Node ${found.node}, CocoaPods ${found.pod}, Java at ${found.javaHome}, Android SDK at ${found.androidHome}`);
  if (!process.stdin.isTTY) stop("The build tools are ready. Run npm run runner:join in Terminal to paste the join code.");
  process.stdout.write("Paste the join code from the console (Runners › Add computer). It won't show as you paste; press Return once: ");
  const prompt = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true });
  const text = await prompt.question("");
  prompt.close();
  process.stdout.write("\n");
  let code;
  try {
    code = decodeJoinCode(text);
  } catch (error) {
    stop(error.message);
  }
  const name = values.name ? runnerName(values.name) : runnerName(output("scutil", ["--get", "LocalHostName"]) || os.hostname());
  say(`Joining ${code.repository} as ${name}`);
  await installRunner(code, name, runnerEnvironment(found), values.replace);
  installLoadReporter(code, name, found.nodePath);
  console.log(`\n${name} is a build computer. It shows on ${code.console}/#runners within a minute.
Keep it awake on power (System Settings › Energy › Prevent automatic sleeping). iOS builds sign with the Apple
Distribution certificate in this user's login keychain, or a cloud-managed one when the App Store Connect key is an
Admin key: import the certificate first if the key isn't.`);
}

await main().catch((error) => stop(error.message));
