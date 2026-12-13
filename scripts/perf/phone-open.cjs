const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");
const { pathToFileURL } = require("node:url");
const { parseArgs } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { PROFILES, startThrottleProxy } = require("./phone-throttle.cjs");

const root = path.resolve(__dirname, "../..");
const DEFAULT_PROFILES = ["good", "poor", "bad"];
const CLIENT_TIMEOUT_MS = 180_000;
const RELAY_PLACEHOLDER_URL = "wss://relay.local";
const round = (value, digits = 1) => Number(value.toFixed(digits));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

function summarize(samples) {
  const times = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  const downs = samples.map((sample) => sample.wireDown).sort((a, b) => a - b);
  const ups = samples.map((sample) => sample.wireUp).sort((a, b) => a - b);
  const replies = samples.map((sample) => sample.replyBytes).sort((a, b) => a - b);
  return {
    medianMs: round(percentile(times, 0.5)),
    p90Ms: round(percentile(times, 0.9)),
    wireDownBytes: Math.round(percentile(downs, 0.5)),
    wireUpBytes: Math.round(percentile(ups, 0.5)),
    replyBytes: Math.round(percentile(replies, 0.5)),
    samples,
  };
}

function formatBytes(bytes) {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function formatMs(ms) {
  return `${ms.toFixed(1)} ms`;
}

function formatPercent(before, after) {
  if (before === 0) return after === 0 ? "0.0%" : "n/a";
  const pct = ((after - before) / before) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function git(cwd, ...args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function gitHeadShort() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function seedRepo(work, stateDir) {
  const repo = path.join(work, "repo");
  const data = path.join(repo, ".milagre");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, ".gitignore"), ".milagre\n");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=perf", "-c", "user.email=perf@example.com", "commit", "-q", "-m", "init");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  fs.mkdirSync(data, { recursive: true });
  for (const name of ["chats.db", "coordination.json", "details", "subagents", "images"]) {
    const from = path.join(stateDir, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(data, name), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  }
  const file = path.join(data, "coordination.json");
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const worktrees = Object.values(state.worktrees ?? {});
  for (const [index, worktree] of worktrees.entries()) {
    if (index === 0) {
      worktree.path = repo;
    } else {
      const dir = path.join(work, "worktrees", String(worktree.id));
      const meta = path.join(repo, ".git", "worktrees", `wt-${worktree.id}`);
      const branch = `perf-${worktree.id}`;
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(meta, { recursive: true });
      fs.writeFileSync(path.join(repo, ".git", "refs", "heads", branch), `${head}\n`);
      fs.writeFileSync(path.join(meta, "HEAD"), `ref: refs/heads/${branch}\n`);
      fs.writeFileSync(path.join(meta, "commondir"), "../..\n");
      fs.writeFileSync(path.join(meta, "gitdir"), `${path.join(dir, ".git")}\n`);
      fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${meta}\n`);
      worktree.path = dir;
    }
  }
  for (const session of Object.values(state.sessions ?? {})) {
    delete session.native_session_id;
    delete session.native_sessions;
  }
  fs.writeFileSync(file, JSON.stringify(state));
  return repo;
}

async function until(read, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function loadPhoneModules() {
  const clientMod = await import(pathToFileURL(path.join(root, "apps/mobile/src/client.ts")).href);
  const transportMod = await import(pathToFileURL(path.join(root, "apps/mobile/src/relay-transport.ts")).href);
  const cryptoMod = await import(pathToFileURL(path.join(root, "packages/shared/src/relay-crypto.mjs")).href);
  return {
    createClient: clientMod.createClient,
    createRelayTransport: transportMod.createRelayTransport,
    boxKeyPair: cryptoMod.boxKeyPair,
    b64url: cryptoMod.b64url,
  };
}

async function startEnvironment(work, stateDir, phoneModules) {
  const cleanups = [];
  const close = async () => {
    for (const cleanup of cleanups.toReversed()) {
      await Promise.resolve(cleanup()).catch(() => {});
    }
  };
  try {
    const repo = seedRepo(work, stateDir);
    const dataDir = path.join(work, "profile");
    const { startLocalRelay, allowPendingDevices } = require(path.join(root, "apps/daemon/src/relay-test-kit.cjs"));
    const { startDaemon } = require(path.join(root, "apps/daemon/src/server.cjs"));
    const { connect } = require(path.join(root, "apps/daemon/src/client.cjs"));
    const relay = await startLocalRelay({ after: (fn) => cleanups.push(fn) });
    const daemon = await startDaemon({
      dataDir,
      homeDir: work,
      version: "0.1.0-perf",
      runtimeOptions: {
        cwd: repo,
        worktreeRoot: path.join(work, "worktrees"),
        environmentReady: Promise.resolve(),
        titleModels: {},
        readPullRequests: async (_worktree, refs) => refs,
      },
      phoneOptions: {
        relayUrl: relay.url,
        localPort: 0,
        lanPort: 0,
        lanHostname: "127.0.0.1",
        addresses: () => ["127.0.0.1"],
      },
    });
    cleanups.push(() => daemon.close());
    const daemonClient = await connect({ dataDir });
    cleanups.push(() => daemonClient.close());
    allowPendingDevices(daemonClient);
    await daemonClient.call("phone:set-enabled", [true]);
    const status = await until(async () => {
      const current = await daemonClient.call("phone:status");
      return current.state === "on" && current.relay === "online" ? current : null;
    }, "phone access and relay online");
    const mobileConfig = JSON.parse(await fsp.readFile(path.join(dataDir, "mobile.json"), "utf8"));
    const token = mobileConfig.token;
    const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
    const identity = phoneModules.boxKeyPair(random);
    const routesReply = await fetch(`${status.localUrl}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ v: 1, method: "phone:routes", args: [{ phoneKey: phoneModules.b64url(identity.publicKey) }] }),
      signal: AbortSignal.timeout(10_000),
    }).then((response) => response.json());
    if (routesReply.error) throw new Error(`phone:routes failed: ${JSON.stringify(routesReply.error)}`);
    const relayPort = Number(new URL(relay.url).port);
    const proxy = await startThrottleProxy({ targetPort: relayPort });
    cleanups.push(() => proxy.close());
    return {
      repo,
      localUrl: status.localUrl,
      token,
      identity,
      random,
      hostId: routesReply.result.hostId,
      key: routesReply.result.key,
      proxy,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function discoverChats(env, createClient) {
  let lastReplyBytes = 0;
  const measuredFetch = async (input, init) => {
    const response = await fetch(input, init);
    const bodyText = await response.text();
    lastReplyBytes = Buffer.byteLength(bodyText, "utf8");
    return {
      status: response.status,
      ok: response.ok,
      redirected: response.redirected,
      url: response.url,
      headers: response.headers,
      text: async () => bodyText,
    };
  };
  const localClient = createClient({ address: env.localUrl, token: env.token }, measuredFetch, 60_000);
  try {
    const opened = await localClient.open(env.repo);
    const sessions = Object.values(opened.project.state.sessions ?? {});
    const inspected = [];
    for (const session of sessions) {
      lastReplyBytes = 0;
      const page = await localClient.chatMessages(env.repo, session.id, { turns: 20 });
      const title = String(session.generatedTitle || session.title || session.summary?.titleLine || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      inspected.push({
        id: session.id,
        archived: Boolean(session.archived),
        pageMessages: page.messages.length,
        totalMessages: page.total,
        pageBytes: lastReplyBytes,
        lastAt: session.summary?.lastAt ?? 0,
        lastId: session.summary?.lastId ?? session.id,
        title,
      });
    }
    const largest = [...inspected].sort((a, b) => b.pageBytes - a.pageBytes || b.id - a.id).slice(0, 3);
    const recent = inspected
      .filter((chat) => !chat.archived)
      .sort((a, b) => b.lastAt - a.lastAt || b.lastId - a.lastId || b.id - a.id)
      .slice(0, 3);
    const byId = new Map();
    for (const chat of largest) {
      byId.set(chat.id, { ...chat, reasons: ["largest"] });
    }
    for (const chat of recent) {
      const existing = byId.get(chat.id);
      if (existing) existing.reasons.push("recent");
      else byId.set(chat.id, { ...chat, reasons: ["recent"] });
    }
    return {
      totalChats: inspected.length,
      nonArchivedChats: inspected.filter((chat) => !chat.archived).length,
      chosen: [...byId.values()],
    };
  } finally {
    localClient.retire();
  }
}

function createPhoneHarness(env, phoneModules) {
  const host = {
    address: "http://127.0.0.1:1",
    token: env.token,
    relay: { url: RELAY_PLACEHOLDER_URL, hostId: env.hostId, key: env.key },
  };
  const files = {
    find: async () => null,
    write: async () => "/dev/null",
  };
  return {
    openTransport(replyCounter) {
      const raw = phoneModules.createRelayTransport({
        relay: env.proxy.url,
        hostId: env.hostId,
        key: env.key,
        token: env.token,
        identity: env.identity,
        name: "Perf phone",
        random: env.random,
      });
      return {
        ready: () => raw.ready(),
        close: () => raw.close(),
        live: (livePath, onData, onStatus) => raw.live(livePath, onData, onStatus),
        async request(method, route, headers, body) {
          const response = await raw.request(method, route, headers, body);
          replyCounter.bytes += response.body.byteLength;
          return response;
        },
      };
    },
    createClient(transport) {
      return phoneModules.createClient(host, fetch, CLIENT_TIMEOUT_MS, {
        transport: async () => transport,
        files,
      });
    },
  };
}

async function runSampled(runs, step) {
  const samples = [];
  for (let index = 0; index < runs; index++) {
    samples.push(await step(index));
  }
  return summarize(samples);
}

async function runProfile(env, harness, chats, profileName, runs) {
  env.proxy.setProfile(profileName);
  const results = {};

  results.connect = await runSampled(runs, async () => {
    env.proxy.dropConnections();
    env.proxy.resetCounters();
    const replyCounter = { bytes: 0 };
    const transport = harness.openTransport(replyCounter);
    try {
      const started = performance.now();
      await transport.ready();
      const ms = round(performance.now() - started);
      const wire = env.proxy.counters();
      return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: 0 };
    } finally {
      transport.close();
      env.proxy.dropConnections();
    }
  });

  results.openProject = await runSampled(runs, async () => {
    env.proxy.dropConnections();
    env.proxy.resetCounters();
    const replyCounter = { bytes: 0 };
    const transport = harness.openTransport(replyCounter);
    const client = harness.createClient(transport);
    try {
      const started = performance.now();
      await client.open(env.repo);
      const ms = round(performance.now() - started);
      const wire = env.proxy.counters();
      return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: replyCounter.bytes };
    } finally {
      client.retire();
      transport.close();
      env.proxy.dropConnections();
    }
  });

  results.openProjectWarm = await runSampled(runs, async () => {
    env.proxy.dropConnections();
    env.proxy.resetCounters();
    const replyCounter = { bytes: 0 };
    const transport = harness.openTransport(replyCounter);
    try {
      await transport.ready();
      const client = harness.createClient(transport);
      try {
        env.proxy.resetCounters();
        replyCounter.bytes = 0;
        const started = performance.now();
        await client.open(env.repo);
        const ms = round(performance.now() - started);
        const wire = env.proxy.counters();
        return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: replyCounter.bytes };
      } finally {
        client.retire();
      }
    } finally {
      transport.close();
      env.proxy.dropConnections();
    }
  });

  for (const chat of chats) {
    env.proxy.dropConnections();
    env.proxy.resetCounters();
    const replyCounter = { bytes: 0 };
    const warmTransport = harness.openTransport(replyCounter);
    try {
      await warmTransport.ready();
      results[`firstPaint.${chat.id}`] = await runSampled(runs, async () => {
        const client = harness.createClient(warmTransport);
        try {
          env.proxy.resetCounters();
          replyCounter.bytes = 0;
          const started = performance.now();
          await client.chatMessages(env.repo, chat.id, { turns: 6 });
          const ms = round(performance.now() - started);
          const wire = env.proxy.counters();
          return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: replyCounter.bytes };
        } finally {
          client.retire();
        }
      });
      results[`pageWarm.${chat.id}`] = await runSampled(runs, async () => {
        const client = harness.createClient(warmTransport);
        try {
          env.proxy.resetCounters();
          replyCounter.bytes = 0;
          const started = performance.now();
          await client.chatMessages(env.repo, chat.id, { turns: 20 });
          const ms = round(performance.now() - started);
          const wire = env.proxy.counters();
          return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: replyCounter.bytes };
        } finally {
          client.retire();
        }
      });
    } finally {
      warmTransport.close();
      env.proxy.dropConnections();
    }
  }

  for (const chat of chats) {
    results[`chatCold.${chat.id}`] = await runSampled(runs, async () => {
      env.proxy.dropConnections();
      env.proxy.resetCounters();
      const replyCounter = { bytes: 0 };
      const transport = harness.openTransport(replyCounter);
      const client = harness.createClient(transport);
      try {
        const started = performance.now();
        await client.chatMessages(env.repo, chat.id, { turns: 20 });
        const ms = round(performance.now() - started);
        const wire = env.proxy.counters();
        return { ms, wireDown: wire.down, wireUp: wire.up, replyBytes: replyCounter.bytes };
      } finally {
        client.retire();
        transport.close();
        env.proxy.dropConnections();
      }
    });
  }

  return results;
}

function printChats(chats) {
  console.log("\nChosen Chats:");
  console.log(`${"ID".padEnd(8)} ${"Tags".padEnd(16)} ${"Arch".padEnd(5)} ${"Msgs (20t/tot)".padEnd(16)} ${"Page bytes".padStart(12)}  Title`);
  for (const chat of chats) {
    const msgs = `${chat.pageMessages}/${chat.totalMessages}`;
    console.log(
      `${String(chat.id).padEnd(8)} ${chat.reasons.join(",").padEnd(16)} ${(chat.archived ? "yes" : "no").padEnd(5)} ${msgs.padEnd(16)} ${formatBytes(chat.pageBytes).padStart(12)}  ${chat.title}`,
    );
  }
}

function printResults(output) {
  console.log(`\nPhone Chat open benchmark (${output.commit}, Node ${output.node}, runs=${output.runs}, load=${output.loadAverage.join("/")})`);
  console.log(
    `${"Profile".padEnd(8)} ${"Scenario".padEnd(20)} ${"Median".padStart(11)} ${"p90".padStart(11)} ${"Wire down".padStart(12)} ${"Wire up".padStart(11)} ${"Reply".padStart(12)}`,
  );
  for (const profile of output.profiles) {
    const entries = Object.entries(output.results[profile] ?? {});
    for (const [scenario, stats] of entries) {
      console.log(
        `${profile.padEnd(8)} ${scenario.padEnd(20)} ${formatMs(stats.medianMs).padStart(11)} ${formatMs(stats.p90Ms).padStart(11)} ${formatBytes(stats.wireDownBytes).padStart(12)} ${formatBytes(stats.wireUpBytes).padStart(11)} ${formatBytes(stats.replyBytes).padStart(12)}`,
      );
    }
  }
}

function compareFiles(beforeFile, afterFile) {
  const before = JSON.parse(fs.readFileSync(beforeFile, "utf8"));
  const after = JSON.parse(fs.readFileSync(afterFile, "utf8"));
  const profiles = (before.profiles ?? Object.keys(before.results ?? {})).filter((name) => after.results?.[name]);
  console.log(`Compare ${before.commit ?? beforeFile} -> ${after.commit ?? afterFile}`);
  console.log(
    `${"Profile".padEnd(8)} ${"Scenario".padEnd(20)} ${"Before ms".padStart(11)} ${"After ms".padStart(11)} ${"Delta".padStart(9)} ${"Before down".padStart(12)} ${"After down".padStart(12)} ${"Delta".padStart(9)}`,
  );
  for (const profile of profiles) {
    const beforeScenarios = before.results[profile] ?? {};
    const afterScenarios = after.results[profile] ?? {};
    for (const scenario of Object.keys(beforeScenarios)) {
      if (!afterScenarios[scenario]) continue;
      const a = beforeScenarios[scenario];
      const b = afterScenarios[scenario];
      console.log(
        `${profile.padEnd(8)} ${scenario.padEnd(20)} ${formatMs(a.medianMs).padStart(11)} ${formatMs(b.medianMs).padStart(11)} ${formatPercent(a.medianMs, b.medianMs).padStart(9)} ${formatBytes(a.wireDownBytes).padStart(12)} ${formatBytes(b.wireDownBytes).padStart(12)} ${formatPercent(a.wireDownBytes, b.wireDownBytes).padStart(9)}`,
      );
    }
  }
}

function parseCli() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      state: { type: "string", default: ".research/state" },
      profiles: { type: "string", default: DEFAULT_PROFILES.join(",") },
      runs: { type: "string", default: "5" },
      out: { type: "string" },
    },
  });
  if (positionals[0] === "compare") {
    if (positionals.length !== 3) throw new Error("Usage: phone-open.cjs compare before.json after.json");
    return { command: "compare", before: positionals[1], after: positionals[2] };
  }
  if (positionals.length > 0) throw new Error(`Unknown argument: ${positionals[0]}`);
  const profiles = values.profiles.split(",").filter(Boolean);
  if (!profiles.length) throw new Error("Choose at least one profile.");
  for (const name of profiles) {
    if (!PROFILES[name]) throw new Error(`Unknown profile ${name}. Use ${Object.keys(PROFILES).join(", ")}.`);
  }
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs must be a positive integer.");
  const statePath = fs.existsSync(path.resolve(values.state)) ? path.resolve(values.state) : path.resolve(root, values.state);
  if (!fs.existsSync(statePath)) throw new Error(`State directory not found: ${values.state}`);
  return { command: "run", stateDir: statePath, stateInput: values.state, profiles, runs, out: values.out };
}

async function runBenchmark(cli) {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-phone-open-")));
  let env;
  const onSignal = async () => {
    await env?.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    const phoneModules = await loadPhoneModules();
    env = await startEnvironment(work, cli.stateDir, phoneModules);
    const discovered = await discoverChats(env, phoneModules.createClient);
    printChats(discovered.chosen);
    const harness = createPhoneHarness(env, phoneModules);
    const results = {};
    for (const profile of cli.profiles) {
      results[profile] = await runProfile(env, harness, discovered.chosen, profile, cli.runs);
    }
    const commit = gitHeadShort();
    const outPath = cli.out ? path.resolve(cli.out) : path.join(os.tmpdir(), `phone-open-${commit}-${Date.now()}.json`);
    const output = {
      date: new Date().toISOString(),
      commit,
      node: process.version,
      loadAverage: os.loadavg().map((value) => round(value, 2)),
      runs: cli.runs,
      state: cli.stateInput,
      totalChats: discovered.totalChats,
      nonArchivedChats: discovered.nonArchivedChats,
      profiles: cli.profiles,
      chats: discovered.chosen,
      results,
    };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
    printResults(output);
    console.log(`\nSaved ${outPath}`);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await env?.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function main() {
  const cli = parseCli();
  if (cli.command === "compare") {
    compareFiles(cli.before, cli.after);
    return;
  }
  await runBenchmark(cli);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { compareFiles, discoverChats, percentile, seedRepo, summarize };
