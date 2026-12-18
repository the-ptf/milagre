// Memory benchmark of the desktop app and its host: see README.md, "Memory".
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { parseArgs } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { connect, until, round } = require("./run.cjs");
const { FIXTURES, writeFixture } = require("./memory-fixtures.cjs");

const SCENARIOS = Object.keys(FIXTURES);
const WIDTH = 1440;
const HEIGHT = 900;
const SAMPLE_MS = 500;
const DESKTOP = ["main", "renderer", "gpu", "utility"];
const median = (values) => {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const mb = (bytes) => round(bytes / 1048576);

function electronPath(root) {
  const dist = path.join(root, "node_modules/electron/dist");
  if (process.platform === "darwin") return path.join(dist, "Electron.app/Contents/MacOS/Electron");
  return path.join(dist, process.platform === "win32" ? "electron.exe" : "electron");
}

function table() {
  return execFileSync("ps", ["-Ao", "pid=,ppid=,rss=,command="], { encoding: "utf8", maxBuffer: 1e8 })
    .split("\n")
    .flatMap((row) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(row);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), rss: Number(match[3]) * 1024, command: match[4] }] : [];
    });
}

function descendants(rows, roots) {
  const children = new Map();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const out = [];
  const queue = rows.filter((row) => roots.includes(row.pid));
  while (queue.length) {
    const row = queue.shift();
    out.push(row);
    queue.push(...(children.get(row.pid) ?? []));
  }
  return out;
}

const desktopKind = (command) => {
  if (/--type=renderer/.test(command)) return "renderer";
  if (/--type=gpu/.test(command)) return "gpu";
  if (/--type=/.test(command)) return "utility";
  return "main";
};

/** The app's process tree and the host's, each process tagged with its kind. */
function tree(appPid, work) {
  const rows = table();
  const host = rows.find((row) => row.command.includes(work) && /cli\.cjs serve/.test(row.command));
  const hostRows = host ? descendants(rows, [host.pid]) : [];
  const hostPids = new Set(hostRows.map((row) => row.pid));
  const app = descendants(rows, [appPid]).filter((row) => !hostPids.has(row.pid));
  return [
    ...app.map((row) => ({ ...row, kind: row.pid === appPid ? "main" : /--type=/.test(row.command) ? desktopKind(row.command) : "child" })),
    ...hostRows.map((row) => ({ ...row, kind: row.pid === host.pid ? "host" : "hostChild" })),
  ];
}

/** phys_footprint (Activity Monitor's Memory column) and its lifetime peak for each pid. */
function footprints(pids) {
  if (!pids.length) return new Map();
  let out = "";
  try {
    out = execFileSync("footprint", ["-f", "bytes", "--noCategories", ...pids.flatMap((pid) => ["-p", String(pid)])], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1e8,
    });
  } catch (error) {
    out = String(error.stdout ?? "");
  }
  const result = new Map();
  for (const block of out.split(/={10,}\n(?=\S.*\[\d+\])/)) {
    const pid = /\[(\d+)\]:/.exec(block)?.[1];
    const now = /phys_footprint: (\d+) B/.exec(block)?.[1];
    const peak = /phys_footprint_peak: (\d+) B/.exec(block)?.[1];
    if (pid && now) result.set(Number(pid), { now: Number(now), peak: Number(peak ?? now) });
  }
  return result;
}

function sample(appPid, work, owned) {
  const rows = tree(appPid, work);
  for (const row of rows) owned.set(row.pid, row.command);
  const sizes = process.platform === "darwin" ? footprints(rows.map((row) => row.pid)) : new Map();
  const kinds = {};
  const peaks = {};
  for (const row of rows) {
    const size = sizes.get(row.pid) ?? { now: row.rss, peak: row.rss };
    kinds[row.kind] = (kinds[row.kind] ?? 0) + size.now;
    peaks[row.pid] = { kind: row.kind, peak: size.peak };
  }
  const desktop = [...DESKTOP, "child"].reduce((sum, kind) => sum + (kinds[kind] ?? 0), 0);
  const host = (kinds.host ?? 0) + (kinds.hostChild ?? 0);
  return { at: Date.now(), kinds, desktop, host, total: desktop + host, peaks, renderers: rows.filter((row) => row.kind === "renderer").length };
}

function startSampler(appPid, work, owned) {
  const samples = [];
  const lifetime = new Map();
  let phase = "launch";
  const stopped = new AbortController();
  const loop = (async () => {
    while (!stopped.signal.aborted) {
      const started = Date.now();
      try {
        const taken = sample(appPid, work, owned);
        taken.phase = phase;
        samples.push(taken);
        for (const [pid, value] of Object.entries(taken.peaks)) lifetime.set(pid, value);
        delete taken.peaks;
      } catch {}
      await delay(Math.max(0, SAMPLE_MS - (Date.now() - started)));
    }
  })();
  return {
    samples,
    lifetime,
    setPhase: (next) => (phase = next),
    stop: async () => {
      stopped.abort();
      await loop;
    },
  };
}

async function key(page, key, code, keyCode, modifiers = 0) {
  await page.call("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, modifiers });
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, modifiers });
}

const SCROLLER = `(() => {
  const root = document.querySelector('[data-slot="message-scroller"]');
  if (!root) return null;
  return [root, ...root.querySelectorAll("*")].find((el) => el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) ?? null;
})()`;

async function openFirstChat(page) {
  await until(
    () => page.evaluate(`(() => { const row = document.querySelector('button[data-inbox-row]'); row?.click(); return !!row; })()`),
    "a Chat row",
    120000,
  );
  await until(() => page.evaluate(`!!document.querySelector('[contenteditable=true][aria-label="Prompt"]')`), "the composer", 60000);
}

/** Scrolls the open Chat to its first message, loading every older page, then back to the end. */
async function walkChat(page) {
  const read = () =>
    page.evaluate(
      `(() => { const el = ${SCROLLER}; return el ? { top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight, messages: document.querySelectorAll('[data-slot="message"]').length } : null; })()`,
    );
  await until(read, "a scrollable Chat", 60000);
  const earlierLeft = `[...document.querySelectorAll('[aria-label="Conversation"] button')].some((button) => /earlier messages/.test(button.textContent))`;
  let unchanged = 0;
  let last = 0;
  for (let step = 0; step < 400 && unchanged < 6; step++) {
    await page.evaluate(`(() => { const el = ${SCROLLER}; el.scrollTop = Math.max(0, el.scrollTop - el.clientHeight * 3); })()`);
    await delay(150);
    const now = await read();
    if (now.top === 0 && now.height === last && !(await page.evaluate(earlierLeft))) unchanged++;
    else unchanged = 0;
    last = now.height;
  }
  if (unchanged < 6) throw new Error("large-chat: earlier messages were still loading after 400 scrolls up");
  const top = await read();
  for (let step = 0; step < 2000; step++) {
    const now = await page.evaluate(
      `(() => { const el = ${SCROLLER}; el.scrollTop += el.clientHeight; return el.scrollTop + el.clientHeight >= el.scrollHeight - 2; })()`,
    );
    await delay(40);
    if (now) break;
  }
  return { messagesAtTop: top.messages, heightAtTop: top.height };
}

/** Opens `count` different Chats from the sidebar, one after another, scrolling the list as it goes. */
async function walkProject(page, count) {
  const opened = [];
  const openMs = [];
  for (let index = 0; opened.length < count && index < count * 3; index++) {
    const id = await page.evaluate(`(() => {
      const rows = [...document.querySelectorAll("aside [data-chat-id]")];
      const row = rows[${index} % Math.max(1, rows.length)];
      row?.scrollIntoView({ block: "center" });
      return row?.dataset.chatId ?? null;
    })()`);
    if (!id) break;
    const button = `document.querySelector('aside [data-chat-id="${id}"] button[data-inbox-row]')`;
    await until(() => page.evaluate(`!!${button}`), `the sidebar row of Chat ${id}`, 30000);
    if (await page.evaluate(`${button}.getAttribute("aria-current") === "page"`)) continue;
    const elapsed = await page.evaluate(`new Promise((done) => {
      for (const message of document.querySelectorAll('[data-slot="message"]')) message.dataset.perfSeen = "";
      const clicked = performance.now();
      ${button}.click();
      const fresh = () => document.querySelector('[data-slot="message"]:not([data-perf-seen])');
      const finish = (value) => {
        observer.disconnect();
        clearTimeout(timer);
        done(value);
      };
      const observer = new MutationObserver(() => fresh() && finish(performance.now() - clicked));
      const timer = setTimeout(() => finish(null), 30000);
      observer.observe(document.body, { childList: true, subtree: true });
      if (fresh()) finish(performance.now() - clicked);
    })`);
    if (elapsed === null) throw new Error(`Timed out: the messages of Chat ${id}`);
    await until(() => page.evaluate(`!!document.querySelector('[contenteditable=true][aria-label="Prompt"]')`), "the composer", 60000);
    openMs.push(elapsed);
    await delay(700);
    opened.push(id);
  }
  const sorted = openMs.toSorted((a, b) => a - b);
  return {
    chatsOpened: opened.length,
    openMs: { p50: round(sorted[Math.floor(sorted.length / 2)] ?? 0), p90: round(sorted[Math.floor(sorted.length * 0.9)] ?? 0) },
  };
}

async function workload(name, page) {
  await openFirstChat(page);
  if (name === "new-chat") {
    await key(page, "n", "KeyN", 78, process.platform === "darwin" ? 4 : 2);
    await until(() => page.evaluate(`!document.querySelector('[data-slot="message"]')`), "a new Chat", 30000);
    return {};
  }
  if (name === "large-chat") return walkChat(page);
  return walkProject(page, 20);
}

/**
 * Stops only processes this run saw as its desktop or its host, each still running the command it had then, and waits
 * for them to exit. Returns the ones still running.
 */
async function stopAll(browser, app, work, owned) {
  void browser?.call("Browser.close").catch(() => {});
  const alive = () => {
    if (app?.pid) for (const row of tree(app.pid, work)) owned.set(row.pid, row.command);
    return table().filter((row) => owned.get(row.pid) === row.command);
  };
  const running = () => app?.exitCode === null;
  for (let wait = 0; wait < 50 && running(); wait++) {
    alive();
    await delay(100);
  }
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    for (const row of alive()) {
      try {
        process.kill(row.pid, signal);
      } catch {}
    }
    for (let wait = 0; wait < 20 && alive().length; wait++) await delay(100);
  }
  return alive();
}

async function runOnce(name, options) {
  const root = options.root;
  const dist = path.join(root, "apps/desktop/dist/index.html");
  if (!fs.existsSync(dist)) throw new Error(`No built renderer in ${root}: run \`npm run build:renderer --workspace milagre\` there first.`);
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-mem-")));
  let app;
  let browser;
  let sampler;
  const owned = new Map();
  let cleaning;
  const cleanup = () => (cleaning ??= stopRun());
  const stopRun = async () => {
    await sampler?.stop();
    const left = await stopAll(browser, app, work, owned);
    browser?.close();
    if (left.length) console.error(`Kept ${work}: processes ${left.map((row) => row.pid).join(", ")} did not stop`);
    else if (options.keepWork) console.log(`Kept ${work}`);
    else fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  };
  const release = () => {
    process.off("SIGINT", interrupted);
    process.off("SIGTERM", interrupted);
  };
  const interrupted = (signal) =>
    void cleanup().finally(() => {
      release();
      process.kill(process.pid, signal);
    });
  process.on("SIGINT", interrupted);
  process.on("SIGTERM", interrupted);
  try {
    const fixture = writeFixture(name, work);
    for (const dir of ["home", "profile", "chats", "tmp", "bin"]) fs.mkdirSync(path.join(work, dir));
    const stub = path.join(work, "bin", "claude");
    fs.writeFileSync(stub, `#!/bin/sh\nexec "${process.execPath}" "${path.join(__dirname, "fake-claude.cjs")}" "$@"\n`);
    fs.chmodSync(stub, 0o755);
    fs.writeFileSync(path.join(work, "profile", "window-state.json"), JSON.stringify({ x: 40, y: 40, width: WIDTH, height: HEIGHT }));
    const env = {
      HOME: path.join(work, "home"),
      PATH: `${path.join(work, "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
      TMPDIR: path.join(work, "tmp"),
      LANG: "en_US.UTF-8",
      MILAGRE_CHATS_HOME: path.join(work, "chats"),
      MILAGRE_WORKTREE_ROOT: path.join(work, "worktrees"),
      MILAGRE_DEV_SERVER_URL: `file://${dist}`,
      ...(options.hostNodeOptions ? { NODE_OPTIONS: options.hostNodeOptions } : {}),
    };
    const flags = [
      `--user-data-dir=${path.join(work, "profile")}`,
      "--remote-debugging-port=0",
      "--use-mock-keychain",
      "--proxy-server=http://127.0.0.1:9",
      ...(options.flag ?? []),
    ];
    app = spawn(electronPath(root), [path.join(root, "apps/desktop"), ...flags], { cwd: fixture.repo, env, stdio: ["ignore", "ignore", "pipe"] });
    sampler = startSampler(app.pid, work, owned);
    let port;
    app.stderr.on("data", (data) => {
      port ??= /ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(data))?.[1];
    });
    const target = await until(async () => {
      if (!port) return null;
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(
        (reply) => reply.json(),
        () => [],
      );
      return list.find((item) => item.type === "page" && item.url.includes("index.html") && !item.url.includes("floating"));
    }, "the app window");
    const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${port}/json/version`).then((reply) => reply.json());
    browser = await connect(webSocketDebuggerUrl);
    const page = await connect(target.webSocketDebuggerUrl);
    await page.call("Runtime.enable");
    const viewport = await page.evaluate(`[innerWidth, innerHeight, devicePixelRatio]`);
    sampler.setPhase("workload");
    const started = Date.now();
    const steps = await workload(name, page);
    const workloadMs = Date.now() - started;
    if (options.eval) console.log("eval:", JSON.stringify(await page.evaluate(options.eval)));
    sampler.setPhase("settle");
    await delay(options.settle * 1000);
    const settleEnd = Date.now();
    await sampler.stop();
    const heap = await page.call("Runtime.getHeapUsage");
    const dom = await page.evaluate(`document.getElementsByTagName("*").length`);
    if (options.profile) await profile(page, browser, app.pid, work, `${options.profile}-${name}`);
    const steady = sampler.samples.filter((taken) => taken.phase === "settle" && taken.at >= settleEnd - options.window * 1000);
    if (!steady.length) throw new Error(`${name}: no samples in the last ${options.window} s of the settle`);
    const pick = (list, read) => round(mb(median(list.map(read))));
    const peakOf = (read) => mb(Math.max(...sampler.samples.map(read)));
    const kinds = [...new Set(sampler.samples.flatMap((taken) => Object.keys(taken.kinds)))];
    const lifetime = {};
    for (const { kind, peak } of sampler.lifetime.values()) lifetime[kind] = mb((lifetime[kind] ?? 0) * 1048576 + peak);
    page.close();
    return {
      fixture: { chats: fixture.chats, messages: fixture.messages, chatsDbMb: mb(fixture.bytes) },
      workloadMs,
      ...steps,
      steady: {
        desktop: pick(steady, (taken) => taken.desktop),
        host: pick(steady, (taken) => taken.host),
        total: pick(steady, (taken) => taken.total),
        byKind: Object.fromEntries(kinds.map((kind) => [kind, pick(steady, (taken) => taken.kinds[kind] ?? 0)])),
      },
      peak: {
        desktop: peakOf((taken) => taken.desktop),
        host: peakOf((taken) => taken.host),
        total: peakOf((taken) => taken.total),
        byKind: Object.fromEntries(kinds.map((kind) => [kind, peakOf((taken) => taken.kinds[kind] ?? 0)])),
        lifetimeByKind: lifetime,
      },
      viewport,
      renderers: Math.max(...sampler.samples.map((taken) => taken.renderers)),
      rendererJsHeapMb: mb(heap.usedSize),
      domElements: dom,
      samples: options.keepSamples ? sampler.samples : undefined,
    };
  } finally {
    await cleanup();
    release();
  }
}

/** Evidence for where the memory sits: footprint categories per process and a renderer heap snapshot. */
async function profile(page, browser, appPid, work, prefix) {
  const rows = tree(appPid, work);
  fs.writeFileSync(`${prefix}-allocators.json`, JSON.stringify(await allocators(browser, rows), null, 2));
  fs.writeFileSync(`${prefix}-layers.txt`, await layerList(page));
  const { data } = await page.call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${prefix}-screen.png`, Buffer.from(data, "base64"));
  fs.writeFileSync(
    `${prefix}-dom.json`,
    JSON.stringify(
      await page.evaluate(`(() => {
        const count = (selector) => [...document.querySelectorAll(selector)].reduce((sum, el) => sum + el.getElementsByTagName("*").length + 1, 0);
        return {
          elements: document.getElementsByTagName("*").length,
          sidebar: count("aside"),
          sidebarRows: document.querySelectorAll("button[data-inbox-row]").length,
          messages: document.querySelectorAll('[data-slot="message"]').length,
          transcriptSlots: document.querySelectorAll("[data-transcript-slot]").length,
          main: count("main"),
        };
      })()`),
      null,
      2,
    ),
  );
  const lines = [];
  for (const row of rows) {
    if (row.kind === "child" || row.kind === "hostChild") continue;
    try {
      lines.push(`### ${row.kind} [${row.pid}]`, execFileSync("footprint", ["-p", String(row.pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    } catch {}
  }
  fs.writeFileSync(`${prefix}-footprint.txt`, lines.join("\n"));
  await page.call("HeapProfiler.enable");
  const out = fs.createWriteStream(`${prefix}-renderer.heapsnapshot`);
  page.onEvent("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => out.write(chunk));
  await page.call("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  await new Promise((resolve) => out.end(resolve));
  console.log(`Saved ${prefix}-footprint.txt and ${prefix}-renderer.heapsnapshot`);
}

/** The renderer's composited layers that draw, largest first, with the element and the reasons each has its own layer. */
async function layerList(page) {
  let tree = null;
  page.onEvent("LayerTree.layerTreeDidChange", (params) => {
    if (params.layers) tree = params.layers;
  });
  await page.call("DOM.getDocument", { depth: 0 });
  await page.call("LayerTree.enable");
  await page.evaluate(
    `(() => { const probe = document.createElement("div"); document.body.append(probe); requestAnimationFrame(() => requestAnimationFrame(() => probe.remove())); })()`,
  );
  await until(async () => tree, "the layer tree", 5000).catch(() => null);
  const lines = [];
  for (const layer of (tree ?? []).filter((item) => item.drawsContent).sort((a, b) => b.width * b.height - a.width * a.height)) {
    let name = "";
    if (layer.backendNodeId) {
      const { node } = await page.call("DOM.describeNode", { backendNodeId: layer.backendNodeId }).catch(() => ({}));
      if (node) name = `${node.localName}.${String(node.attributes?.[node.attributes.indexOf("class") + 1] ?? "").slice(0, 80)}`;
    }
    const reasons = await page.call("LayerTree.compositingReasons", { layerId: layer.layerId }).catch(() => ({}));
    lines.push(`${layer.width}x${layer.height} ${name} [${(reasons.compositingReasonIds ?? []).join(",")}]`);
  }
  await page.call("LayerTree.disable");
  return lines.join("\n") + "\n";
}

/** Chromium's memory-infra dump: each process's allocators (Blink's DOM heap, V8, PartitionAlloc, malloc, GPU, Skia, cc). */
async function allocators(browser, rows) {
  const events = [];
  browser.onEvent("Tracing.dataCollected", ({ value }) => events.push(...value));
  const done = new Promise((resolve) => browser.onEvent("Tracing.tracingComplete", resolve));
  await browser.call("Tracing.start", {
    traceConfig: { includedCategories: ["disabled-by-default-memory-infra"], memoryDumpConfig: { triggers: [] } },
    transferMode: "ReportEvents",
  });
  await delay(500);
  await browser.call("Tracing.requestMemoryDump", { deterministic: true, levelOfDetail: "detailed" }).catch(() => null);
  await browser.call("Tracing.end");
  await done;
  const kindOf = new Map(rows.map((row) => [row.pid, row.kind]));
  const out = {};
  for (const event of events) {
    const dumps = event.ph === "v" ? event.args?.dumps : null;
    if (!dumps?.allocators) continue;
    const label = `${kindOf.get(event.pid) ?? "other"} [${event.pid}]`;
    const totals = {};
    for (const [name, value] of Object.entries(dumps.allocators)) {
      const size = value.attrs?.size?.value;
      if (!size) continue;
      const parts = name.split("/");
      const top = parts[0] === "partition_alloc" || parts[0] === "gpu" || parts[0] === "cc" ? parts.slice(0, 3).join("/") : parts[0];
      if (parts.length > top.split("/").length) continue;
      totals[top] = round((totals[top] ?? 0) + parseInt(size, 16) / 1048576);
    }
    out[label] = Object.fromEntries(
      Object.entries(totals)
        .sort((a, b) => b[1] - a[1])
        .filter(([, size]) => size >= 0.5),
    );
  }
  return out;
}

function summarize(runs) {
  const at = (read) => round(median(runs.map(read)));
  const range = (read) => {
    const values = runs.map(read);
    return [round(Math.min(...values)), round(Math.max(...values))];
  };
  const kinds = [...new Set(runs.flatMap((run) => Object.keys(run.steady.byKind)))];
  return {
    steady: {
      desktop: at((run) => run.steady.desktop),
      host: at((run) => run.steady.host),
      total: at((run) => run.steady.total),
      desktopRange: range((run) => run.steady.desktop),
      byKind: Object.fromEntries(kinds.map((kind) => [kind, at((run) => run.steady.byKind[kind] ?? 0)])),
    },
    peak: {
      desktop: at((run) => run.peak.desktop),
      host: at((run) => run.peak.host),
      total: at((run) => run.peak.total),
      byKind: Object.fromEntries(kinds.map((kind) => [kind, at((run) => run.peak.byKind[kind] ?? 0)])),
    },
    renderers: at((run) => run.renderers),
    rendererJsHeapMb: at((run) => run.rendererJsHeapMb),
    domElements: at((run) => run.domElements),
    workloadMs: at((run) => run.workloadMs),
    ...(runs.every((run) => run.openMs) ? { openMs: { p50: at((run) => run.openMs.p50), p90: at((run) => run.openMs.p90) } } : {}),
  };
}

function commitOf(root) {
  const marker = path.join(root, ".perf-commit");
  if (fs.existsSync(marker)) return fs.readFileSync(marker, "utf8").trim();
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

async function bench(options) {
  const result = {
    date: new Date().toISOString(),
    root: options.root,
    commit: commitOf(options.root),
    machine: { cpus: os.cpus().length, memoryGb: round(os.totalmem() / 1073741824), os: `${os.type()} ${os.release()}` },
    window: { width: WIDTH, height: HEIGHT },
    settleSeconds: options.settle,
    steadyWindowSeconds: options.window,
    scenarios: {},
  };
  for (const name of options.scenarios) {
    const runs = [];
    for (let index = 0; index < options.runs; index++) {
      const run = await runOnce(name, options);
      runs.push(run);
      console.log(
        `${name} ${index + 1}/${options.runs}: steady desktop ${run.steady.desktop} MB, host ${run.steady.host} MB; peak desktop ${run.peak.desktop} MB, host ${run.peak.host} MB (load ${round(os.loadavg()[0])})`,
      );
    }
    result.scenarios[name] = { ...summarize(runs), runs };
  }
  return result;
}

function compare(beforeFile, afterFile) {
  const [before, after] = [beforeFile, afterFile].map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  const line = (label, was, now) => {
    const change = was ? `${now >= was ? "+" : ""}${round(((now - was) / was) * 100)}%` : "";
    return `| ${label} | ${was} | ${now} | ${round(now - was)} | ${change} |`;
  };
  const out = ["| Scenario · metric (MB) | Before | After | Δ MB | Δ % |", "| --- | ---: | ---: | ---: | ---: |"];
  for (const name of Object.keys(after.scenarios)) {
    const [b, a] = [before.scenarios[name], after.scenarios[name]];
    if (!b) continue;
    for (const part of ["steady", "peak"])
      for (const metric of ["desktop", "host", "total"]) out.push(line(`${name} · ${part} ${metric}`, b[part][metric], a[part][metric]));
  }
  console.log(out.join("\n"));
  for (const name of Object.keys(after.scenarios)) {
    const [b, a] = [before.scenarios[name], after.scenarios[name]];
    if (!b) continue;
    const kinds = [...new Set([...Object.keys(b.steady.byKind), ...Object.keys(a.steady.byKind)])];
    console.log(`\n${name}, steady by process (MB):`);
    for (const kind of kinds)
      console.log(`  ${kind.padEnd(10)} ${String(b.steady.byKind[kind] ?? 0).padStart(8)} → ${String(a.steady.byKind[kind] ?? 0).padStart(8)}`);
    const reduction = 1 - a.steady.desktop / b.steady.desktop;
    console.log(`  desktop steady reduction: ${round(reduction * 100)}% ${reduction >= 0.5 ? "(meets 50%)" : "(misses 50%)"}`);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      runs: { type: "string", default: "5" },
      settle: { type: "string", default: "50" },
      window: { type: "string", default: "10" },
      root: { type: "string" },
      out: { type: "string" },
      profile: { type: "string" },
      flag: { type: "string", multiple: true },
      eval: { type: "string" },
      "host-node-options": { type: "string" },
      "keep-samples": { type: "boolean", default: false },
      "keep-work": { type: "boolean", default: false },
    },
  });
  const [name, ...files] = positionals;
  if (name === "compare" && files.length === 2) return compare(...files);
  const scenarios = !name || name === "all" ? SCENARIOS : name.split(",");
  for (const scenario of scenarios)
    if (!SCENARIOS.includes(scenario))
      throw new Error(`Usage: memory.cjs [all|${SCENARIOS.join("|")}] [options], or memory.cjs compare before.json after.json`);
  const root = path.resolve(values.root ?? path.join(__dirname, "../.."));
  const [runs, settle, window] = [values.runs, values.settle, values.window].map(Number);
  if (!(Number.isInteger(runs) && runs > 0 && window > 0 && settle >= window))
    throw new Error("--runs must be a whole number above 0, and --settle at least --window, which must be above 0");
  const result = await bench({
    scenarios,
    root,
    runs,
    settle,
    window,
    profile: values.profile && path.resolve(values.profile),
    flag: values.flag,
    eval: values.eval,
    hostNodeOptions: values["host-node-options"],
    keepSamples: values["keep-samples"],
    keepWork: values["keep-work"],
  });
  const out = values.out ?? path.join(os.tmpdir(), `milagre-memory-${result.commit}-${Date.now()}.json`);
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  for (const [scenario, summary] of Object.entries(result.scenarios)) console.log(scenario, JSON.stringify({ steady: summary.steady, peak: summary.peak }));
  console.log(`Saved ${out}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
