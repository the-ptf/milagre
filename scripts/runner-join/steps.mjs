import { createHash } from "node:crypto";
import { dirname } from "node:path";

export const JOIN_PREFIX = "milagre-join-";
export const RUNNER_LABEL = "milagre-build";
export const LOAD_AGENT = "com.milagre.console-load";
const RUNNER_ASSET = /^actions-runner-osx-arm64-[\d.]+\.tar\.gz$/;

export function decodeJoinCode(text, now = Date.now()) {
  const trimmed = text.trim();
  if (!trimmed.startsWith(JOIN_PREFIX)) throw new Error("That isn't a join code. Copy it from Runners › Add computer in the console.");
  let code;
  try {
    code = JSON.parse(Buffer.from(trimmed.slice(JOIN_PREFIX.length), "base64").toString("utf8"));
  } catch {
    throw new Error("The join code is cut off. Copy the whole code again.");
  }
  for (const name of ["repository", "console", "runnerToken", "expiresAt", "clientId", "clientSecret"])
    if (typeof code[name] !== "string" || !code[name]) throw new Error(`The join code has no ${name}. Make a new one in the console.`);
  if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(code.repository)) throw new Error("The join code names no repository. Make a new one in the console.");
  if (Date.parse(code.expiresAt) <= now) throw new Error("The join code has expired. Make a new one in the console.");
  return code;
}

export function runnerName(hostname) {
  const name = hostname
    .replace(/\.local$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name || "mac";
}

const at = (major, minor, version) => {
  const [a, b] = version.split(".").map(Number);
  return a > major || (a === major && b >= minor);
};

export function missingTools({ node, xcode, pod, javaHome, androidHome, hasAapt2 }) {
  const missing = [];
  if (!at(24, 2, node)) missing.push("Node 24.2 or newer: install it with nvm or Homebrew, then run this again with it.");
  if (!xcode) missing.push("Xcode: install it from the App Store (or with xcodes), open it once, then run sudo xcode-select -s /Applications/Xcode.app.");
  if (!pod) missing.push("CocoaPods: brew install cocoapods.");
  if (!javaHome) missing.push("Java 17: brew install --cask zulu@17.");
  if (!androidHome) missing.push("The Android SDK: install Android Studio and its SDK, or set ANDROID_HOME to an SDK.");
  else if (!hasAapt2) missing.push(`Android build tools: run sdkmanager "build-tools;35.0.0" for ${androidHome}.`);
  return missing;
}

export function runnerEnvironment({ nodePath, podPath, javaHome, androidHome }) {
  const path = [
    ...new Set([dirname(nodePath), podPath && dirname(podPath), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]),
  ].filter(Boolean);
  return {
    env: ["LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8", `JAVA_HOME=${javaHome}`, `ANDROID_HOME=${androidHome}`, ""].join("\n"),
    path: `${path.join(":")}\n`,
  };
}

export function runnerAsset(release) {
  const asset = release.assets?.find((candidate) => RUNNER_ASSET.test(candidate.name));
  if (!asset) throw new Error(`GitHub's runner release ${release.tag_name ?? ""} has no macOS arm64 download.`);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "")?.[1];
  if (!sha256) throw new Error(`GitHub gave no checksum for ${asset.name}.`);
  return { url: asset.browser_download_url, name: asset.name, sha256 };
}

export async function fetchOk(url, what, { headers = {}, fetcher = fetch } = {}) {
  const response = await fetcher(url, { headers });
  if (response.ok) return response;
  const { message } = await response.json().catch(() => ({}));
  const reason = typeof message === "string" && message ? `${response.status}: ${message}` : `${response.status}`;
  const later = response.status === 403 || response.status === 429 ? " Try again in a few minutes." : "";
  throw new Error(`GitHub refused ${what} (${reason}).${later}`);
}

export function checkDownload(bytes, sha256) {
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("The runner download doesn't match GitHub's checksum.");
}

export const consoleEnv = ({ computer, clientId, clientSecret }) =>
  `CONSOLE_COMPUTER=${computer}\nCONSOLE_CLIENT_ID=${clientId}\nCONSOLE_CLIENT_SECRET=${clientSecret}\n`;

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function loadAgentPlist({ nodePath, script, log }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LOAD_AGENT}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escape(nodePath)}</string>
    <string>${escape(script)}</string>
  </array>
  <key>StartInterval</key>
  <integer>30</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escape(log)}</string>
  <key>StandardErrorPath</key>
  <string>${escape(log)}</string>
</dict>
</plist>
`;
}

export function leavePaths(home) {
  return {
    runner: `${home}/actions-runner-milagre`,
    loadAgent: `${home}/Library/LaunchAgents/${LOAD_AGENT}.plist`,
    loadAgentDir: `${home}/.milagre-console-agent`,
    loadLog: `${home}/Library/Logs/milagre-console-load.log`,
    consoleEnv: `${home}/.private_keys/milagre-console.env`,
  };
}

export function serviceLogs(serviceFile, home) {
  const service = /([^/]+)\.plist\s*$/.exec(serviceFile)?.[1];
  return service?.startsWith("actions.runner.") ? `${home}/Library/Logs/${service}` : null;
}

export function registeredName(runnerFile) {
  try {
    return JSON.parse(runnerFile.replace(/^﻿/, "")).agentName ?? null;
  } catch {
    return null;
  }
}
