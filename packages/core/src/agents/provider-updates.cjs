const { inspectCli, parseVersion, isAtLeast } = require("./cli.cjs");
const { installChannel, channelRelease, updateCommand } = require("./cli-channel.cjs");

const PROVIDERS = ["claude", "codex"];
const CHECK_MS = 30 * 60_000;
const RETRY_MS = 60_000;
const releaseVersion = (value) => typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value);

function createProviderUpdates({
  inspect = inspectCli,
  fetchImpl = fetch,
  now = Date.now,
  ready = () => {},
  antigravity,
  channelOf = installChannel,
  release = (provider, channel) => channelRelease(provider, channel, { fetchImpl }),
} = {}) {
  const cache = new Map();
  const latest = (provider, channel) => {
    const key = `${provider}:${channel.kind}:${channel.token ?? ""}`;
    const cached = cache.get(key);
    if (cached && now() < cached.until) return cached.promise;
    const entry = { until: now() + CHECK_MS, promise: null };
    entry.promise = Promise.resolve().then(async () => {
      try {
        const { version } = await release(provider, channel);
        if (!releaseVersion(version)) throw new Error("Invalid release version");
        return version;
      } catch {
        entry.until = now() + RETRY_MS;
        return null;
      }
    });
    cache.set(key, entry);
    return entry.promise;
  };
  return async () => {
    await ready();
    const updates = await Promise.all(
      PROVIDERS.map(async (provider) => {
        const current = await inspect(provider).catch(() => null);
        if (!current?.command || !releaseVersion(current.version)) return null;
        const channel = channelOf(provider, current.command);
        const version = await latest(provider, channel);
        if (!version || isAtLeast(parseVersion(current.version), version)) return null;
        return { provider, installedVersion: current.version, version, channel: channel.kind, command: updateCommand(provider, channel) };
      }),
    );
    const current = antigravity?.resolve();
    const pinned = antigravity?.pinned();
    if (current && pinned && antigravity.updateAvailable())
      updates.push({ provider: "antigravity", installedVersion: current.version, version: pinned.version, channel: "milagre", command: null });
    return updates.filter(Boolean);
  };
}

function createCliUpdateQueue({ install, progress, changed }) {
  const pending = new Map();
  const failures = new Map();
  let tail = Promise.resolve();
  function add(provider, version) {
    const existing = pending.get(provider);
    if (existing) return existing.result;
    failures.delete(provider);
    const entry = { progress: undefined, result: null };
    const report = (value) => {
      entry.progress = value;
      progress(provider, value);
      changed();
    };
    entry.result = tail.then(async () => {
      try {
        report({ phase: "install" });
        const result = await install(provider, version, report);
        if (!result.ok) failures.set(provider, { version, error: result.error, log: result.log });
        return result;
      } catch (reason) {
        const error = reason instanceof Error ? reason.message : String(reason);
        failures.set(provider, { version, error });
        return { ok: false, error };
      } finally {
        pending.delete(provider);
        changed();
      }
    });
    pending.set(provider, entry);
    tail = entry.result.then(
      () => {},
      () => {},
    );
    changed();
    return entry.result;
  }
  function snapshot(update) {
    const entry = pending.get(update.provider);
    const failure = failures.get(update.provider);
    if (failure && failure.version === update.version) return { ...update, queueState: "failed", error: failure.error, log: failure.log };
    if (!entry) return { ...update, queueState: "available" };
    return { ...update, queueState: entry.progress ? "updating" : "queued", progress: entry.progress };
  }
  return { add, snapshot };
}

module.exports = { createProviderUpdates, createCliUpdateQueue, releaseVersion };
