const test = require("node:test");
const assert = require("node:assert/strict");
const { createProviderUpdates, createCliUpdateQueue } = require("./provider-updates.cjs");

test("release cards compare installed versions numerically, skip missing providers, and share cached lookups", async () => {
  let requests = 0;
  let installed = "0.9.0";
  const read = createProviderUpdates({
    inspect: async (provider) => (provider === "codex" ? { command: "/bin/codex", version: installed } : { command: null }),
    fetchImpl: async () => {
      requests++;
      return { ok: true, json: async () => ({ version: "0.10.0" }) };
    },
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual(first, [{ provider: "codex", installedVersion: "0.9.0", version: "0.10.0", channel: "other", command: "codex update" }]);
  assert.deepEqual(second, first);
  assert.equal(requests, 1);
  installed = "0.10.0";
  assert.deepEqual(await read(), []);
  installed = "0.11.0";
  assert.deepEqual(await read(), []);
});

test("offline and malformed release responses are advisory, then retry after a minute", async () => {
  let clock = 0;
  let requests = 0;
  const read = createProviderUpdates({
    now: () => clock,
    inspect: async (provider) => (provider === "claude" ? { command: "/bin/claude", version: "2.1.288" } : {}),
    fetchImpl: async () => {
      requests++;
      if (requests === 1) throw new Error("offline");
      return { ok: true, json: async () => ({ version: requests === 2 ? "3.0.0-beta" : "3.0.0" }) };
    },
  });
  assert.deepEqual(await read(), []);
  assert.deepEqual(await read(), []);
  assert.equal(requests, 1);
  clock += 60001;
  assert.deepEqual(await read(), []);
  clock += 60001;
  assert.equal((await read())[0].version, "3.0.0");
});

test("Antigravity advertises only Milagre's pinned release", async () => {
  const read = createProviderUpdates({
    inspect: async () => ({}),
    antigravity: {
      resolve: () => ({ version: "1.0.0" }),
      pinned: () => ({ version: "1.1.0" }),
      updateAvailable: () => true,
    },
  });
  assert.deepEqual(await read(), [{ provider: "antigravity", installedVersion: "1.0.0", version: "1.1.0", channel: "milagre", command: null }]);
});

test("a Homebrew install is offered Homebrew's release, so a version npm has first never shows", async () => {
  let brewVersion = "0.170.0";
  const asked = [];
  const read = createProviderUpdates({
    now: (() => {
      let clock = 0;
      return () => (clock += 31 * 60_000);
    })(),
    inspect: async (provider) => (provider === "codex" ? { command: "/opt/homebrew/bin/codex", version: "0.170.0" } : {}),
    channelOf: () => ({ kind: "homebrew-cask", token: "codex", brew: "/opt/homebrew/bin/brew" }),
    release: async (provider, channel) => {
      asked.push(channel.kind);
      return { version: brewVersion };
    },
  });
  assert.deepEqual(await read(), []);
  brewVersion = "0.171.0";
  assert.deepEqual(await read(), [
    { provider: "codex", installedVersion: "0.170.0", version: "0.171.0", channel: "homebrew-cask", command: "brew upgrade --cask codex" },
  ]);
  assert.deepEqual(asked, ["homebrew-cask", "homebrew-cask"]);
});

test("an offer rechecks the channel at installation and replaces a stale cached release", async () => {
  let version = "2.1.300";
  const providerUpdates = createProviderUpdates({
    inspect: async (name) => (name === "claude" ? { command: "/bin/claude", version: "2.1.299" } : {}),
    channelOf: () => ({ kind: "homebrew-cask", token: "claude-code" }),
    release: async () => ({ version }),
  });
  const [offer] = await providerUpdates();
  version = "2.1.301";
  let installs = 0;
  const queue = createCliUpdateQueue({
    providerUpdates,
    progress() {},
    changed() {},
    install: async () => {
      installs++;
      return { ok: true, version };
    },
  });
  const id = crypto.randomUUID();
  const result = await queue.addOffer("claude", offer.version, id);
  assert.equal(installs, 0);
  assert.match(result.error, /no longer available/);
  assert.equal(queue.outcome(id).status, "failed");
  assert.equal((await providerUpdates())[0].version, version);
});

test("one computer serializes requests from multiple clients, joins duplicates and keeps working after a failure", async () => {
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const cli = { provider: "claude", version: "2.1.337" };
  const codex = { provider: "codex", version: "0.174.0" };
  const queue = createCliUpdateQueue({
    changed() {},
    progress() {},
    async install(provider, version, report) {
      calls.push([provider, version]);
      if (calls.length === 1) {
        report({ phase: "download", received: 15, total: 100 });
        started.resolve();
        return first.promise;
      }
      return { ok: true };
    },
  });
  const snapshot = (offer) => queue.snapshot([offer]).find((row) => row.provider === offer.provider);
  queue.snapshot([cli, codex]);
  const a = queue.add(cli.provider, cli.version);
  await started.promise;
  const b = queue.add(codex.provider, codex.version);
  assert.equal(queue.add(codex.provider, codex.version), b);
  assert.equal(snapshot(codex).queueState, "queued");
  assert.equal(snapshot(cli).progress.received, 15);
  assert.equal(calls.length, 1);
  first.resolve({ ok: false, error: "Download failed", log: "Timed out" });
  assert.equal((await a).ok, false);
  assert.equal((await b).ok, true);
  assert.equal(snapshot(cli).log, "Timed out");
  assert.equal(snapshot({ ...cli, version: "2.2.0" }).queueState, "available");
  assert.equal((await queue.add(cli.provider, cli.version)).ok, true);
  assert.equal(snapshot(cli).queueState, "available");
  assert.deepEqual(calls, [
    [cli.provider, cli.version],
    [codex.provider, codex.version],
    [cli.provider, cli.version],
  ]);
});

test("a pending target stays visible until settled and a newer target gets its own installer", async () => {
  const oldOffer = { provider: "codex", installedVersion: "1.0.0", version: "2.0.0" };
  const newOffer = { ...oldOffer, version: "2.1.0" };
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const started = Promise.withResolvers();
  const nextStarted = Promise.withResolvers();
  const queue = createCliUpdateQueue({
    changed() {},
    progress() {},
    install(_provider, version) {
      if (version === oldOffer.version) {
        started.resolve();
        return first.promise;
      }
      assert.equal(version, newOffer.version);
      nextStarted.resolve();
      return second.promise;
    },
  });
  queue.snapshot([oldOffer]);
  const early = queue.add(oldOffer.provider, oldOffer.version);
  await started.promise;
  assert.deepEqual(queue.snapshot([])[0], { ...oldOffer, queueState: "updating", progress: { phase: "install" } });
  assert.equal(queue.snapshot([newOffer])[0].version, oldOffer.version);
  const later = queue.add(newOffer.provider, newOffer.version);
  assert.notEqual(early, later);
  first.resolve({ ok: true });
  await nextStarted.promise;
  assert.deepEqual(queue.snapshot([])[0], { ...newOffer, queueState: "updating", progress: { phase: "install" } });
  second.resolve({ ok: true });
  await later;
  assert.deepEqual(queue.snapshot([]), []);
});

test("install outcomes track validation and completion by request even for the same release", async () => {
  const offer = { provider: "claude", version: "1.2.3", installedVersion: "1.2.2" };
  const gate = Promise.withResolvers();
  const queue = createCliUpdateQueue({
    changed() {},
    progress() {},
    providerUpdates: () => gate.promise,
    install: async () => ({ ok: true, version: "1.2.4" }),
  });
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const updating = queue.addOffer("claude", offer.version, first);
  assert.deepEqual(queue.outcome(first), { status: "pending" });
  assert.equal(queue.outcome(second), null);
  assert.equal(queue.busy(), true);
  gate.resolve([offer]);
  await updating;
  await assert.rejects(queue.addOffer("claude", offer.version, first), /Invalid CLI update request/);
  await assert.rejects(queue.addOffer("claude", "1.2.2", second), /no longer available/);
  assert.equal(queue.outcome(second).status, "failed");
  assert.deepEqual(queue.outcome(first), { status: "installed", version: "1.2.4" });
  assert.equal(queue.busy(), false);
});
