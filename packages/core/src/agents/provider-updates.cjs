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
  const latest = (provider, channel, refresh) => {
    const key = `${provider}:${channel.kind}:${channel.token ?? ""}`;
    const cached = cache.get(key);
    if (!refresh && cached && now() < cached.until) return cached.promise;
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
  return async ({ refresh } = {}) => {
    await ready();
    const updates = await Promise.all(
      PROVIDERS.map(async (provider) => {
        const current = await inspect(provider).catch(() => null);
        if (!current?.command || !releaseVersion(current.version)) return null;
        const channel = channelOf(provider, current.command);
        const version = await latest(provider, channel, refresh === provider);
        if (!version || isAtLeast(parseVersion(current.version), version)) return null;
        return { provider, installedVersion: current.version, version, channel: channel.kind, command: updateCommand(provider, channel, version) };
      }),
    );
    const current = antigravity?.resolve();
    const pinned = antigravity?.pinned();
    if (current && pinned && antigravity.updateAvailable())
      updates.push({ provider: "antigravity", installedVersion: current.version, version: pinned.version, channel: "milagre", command: null });
    return updates.filter(Boolean);
  };
}

function createCliUpdateQueue({ install, progress, changed, providerUpdates }) {
  const pending = new Map();
  const failures = new Map();
  let offers = new Map();
  let tail = Promise.resolve();
  let checkingOffers = 0;
  const outcomes = new Map();
  async function addOffer(provider, version, requestId) {
    if (requestId == null) return installOffer(provider, version);
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId) || outcomes.has(requestId)) throw new Error("Invalid CLI update request.");
    if (outcomes.size >= 256) {
      for (const [id, result] of outcomes) {
        if (result.status !== "pending") {
          outcomes.delete(id);
          break;
        }
      }
      if (outcomes.size >= 256) throw new Error("Too many pending CLI updates.");
    }
    outcomes.set(requestId, { status: "pending" });
    try {
      const result = await installOffer(provider, version);
      outcomes.set(requestId, result.ok ? { status: "installed", version: result.version } : { status: "failed", error: result.error });
      return result;
    } catch (error) {
      outcomes.set(requestId, { status: "failed", error: error.message });
      throw error;
    }
  }
  async function installOffer(provider, version) {
    if (!["claude", "antigravity"].includes(provider) || !releaseVersion(version)) throw new Error("Select a CLI update offered by this computer.");
    const validate = async (refresh) => {
      const available = await providerUpdates({ refresh });
      if (!available.some((offer) => offer.provider === provider && offer.version === version))
        throw new Error("The selected CLI update is no longer available. Check for updates again.");
    };
    checkingOffers++;
    try {
      await validate();
      return add(provider, version, () => validate(provider));
    } finally {
      checkingOffers--;
    }
  }
  function add(provider, version, validate) {
    const exact = Boolean(validate);
    const key = `${provider}:${version ?? ""}:${exact ? "exact" : "minimum"}`;
    const existing = pending.get(key);
    if (existing) return existing.result;
    failures.delete(provider);
    const offer = offers.get(provider);
    const update = version ? { installedVersion: "unknown", ...offer, provider, version } : offer;
    const entry = { provider, update, progress: undefined, result: null };
    const report = (value) => {
      entry.progress = value;
      progress(provider, value);
      changed();
    };
    entry.result = tail.then(async () => {
      try {
        if (validate) await validate();
        report({ phase: "install" });
        const result = await install(provider, version, report, exact);
        if (!result.ok) failures.set(provider, { version, error: result.error, log: result.log });
        return result;
      } catch (reason) {
        const error = reason instanceof Error ? reason.message : String(reason);
        failures.set(provider, { version, error });
        return { ok: false, error };
      } finally {
        pending.delete(key);
        changed();
      }
    });
    pending.set(key, entry);
    tail = entry.result.then(
      () => {},
      () => {},
    );
    changed();
    return entry.result;
  }
  function snapshot(updates) {
    offers = new Map(updates.map((update) => [update.provider, update]));
    const rows = new Map();
    for (const entry of pending.values()) {
      entry.update ??= offers.get(entry.provider);
      if (!entry.update || rows.has(entry.provider)) continue;
      rows.set(entry.provider, { ...entry.update, queueState: entry.progress ? "updating" : "queued", progress: entry.progress });
    }
    for (const update of updates) {
      if (rows.has(update.provider)) continue;
      const failure = failures.get(update.provider);
      const state = failure?.version === update.version ? { queueState: "failed", error: failure.error, log: failure.log } : { queueState: "available" };
      rows.set(update.provider, { ...update, ...state });
    }
    return [...rows.values()];
  }
  return { add, addOffer, snapshot, outcome: (id) => outcomes.get(id) ?? null, busy: () => checkingOffers > 0 || pending.size > 0 };
}

module.exports = { createProviderUpdates, createCliUpdateQueue, releaseVersion };
