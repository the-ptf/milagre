#!/usr/bin/env node
// Actual Node instruction builders over explicit synthetic bundled-skills directories.
// The real bundled-skills.cjs source is compiled with a synthetic __dirname, so its
// directory and events.cjs run unchanged. No provider, credential, profile, host discovery or network is used.
//   NODE_PATH=<checkout>/node_modules node experiments/rust-runtime/fixtures/instructions-node.cjs [--check]
// --check writes nothing and fails if the committed JSON differs from fresh output.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const repo = path.resolve(__dirname, "../../..");
const bundledPath = path.join(repo, "packages/core/src/bundled-skills.cjs");
const eventsPath = path.join(repo, "packages/core/src/agents/events.cjs");
const { SessionManager } = require(path.join(repo, "packages/core/src/agents/session-manager.cjs"));
// --check: build fresh actual Node output and compare it with the committed file without writing.
// The comparison is compact JSON (structure, values and key order; whitespace/formatting ignored).
// `node` is informational: it is excluded from the comparison and both values are printed.
function record(file, output, pretty) {
  if (!process.argv.includes("--check")) {
    fs.writeFileSync(file, JSON.stringify(output, null, pretty) + "\n");
    return "wrote";
  }
  const committed = JSON.parse(fs.readFileSync(file, "utf8"));
  const fresh = JSON.parse(JSON.stringify(output));
  if ("node" in committed || "node" in fresh)
    console.log(`${path.basename(file)}: node version excluded (committed ${committed.node ?? "absent"}, fresh ${fresh.node ?? "absent"})`);
  delete committed.node;
  delete fresh.node;
  if (JSON.stringify(committed) !== JSON.stringify(fresh)) {
    const a = JSON.stringify(committed);
    const b = JSON.stringify(fresh);
    let at = 0;
    while (at < a.length && a[at] === b[at]) at++;
    throw Error(`${path.basename(file)} drifted from fresh Node output at offset ${at}: committed ${JSON.stringify(a.slice(at, at + 80))}, fresh ${JSON.stringify(b.slice(at, at + 80))}`);
  }
  return "matched";
}
// A fixed root keeps the recorded skill paths stable; it must not already exist.
const root = "/tmp/milagre-instructions-oracle";
fs.mkdirSync(root, { mode: 0o700 });

function load(name) {
  const base = path.join(root, name);
  fs.mkdirSync(path.join(base, "bundled-skills"), { recursive: true });
  const filename = path.join(base, "bundled-skills.cjs");
  const fake = new Module(filename, module);
  fake.filename = filename;
  fake.paths = Module._nodeModulePaths(base);
  fake._compile(fs.readFileSync(bundledPath, "utf8"), filename);
  fake.loaded = true;
  require.cache[bundledPath] = fake;
  delete require.cache[eventsPath];
  const events = require(eventsPath);
  delete require.cache[eventsPath];
  delete require.cache[bundledPath];
  return { events, bundled: fake.exports };
}

const bundles = ["synthetic"];
const hosts = [
  {},
  { name: "box", addresses: [] },
  { name: 'Victor\'s "Mac"', addresses: ["192.0.2.10", "100.64.0.7"] },
  { name: "", addresses: ["10.0.0.2"] },
  { addresses: ["fe80::1"] },
];
const workspaces = [undefined, "", "Workspace: synthetic \u{1F600} text"];

(async () => {
  const output = { generatedBy: "fixtures/instructions-node.cjs", node: process.version, bundles: [] };
  try {
    for (const name of bundles) {
      const { events, bundled } = load(name);
      const record = {
        name,
        skillsDir: bundled.BUNDLED_SKILLS_DIRECTORY,
        subagentPlan: events.SUBAGENT_PLAN_INSTRUCTIONS,
        subagentDesign: events.SUBAGENT_DESIGN_INSTRUCTIONS,
        instructions: [],
        sessions: [],
      };
      for (const workspace of workspaces)
        for (const sharedLink of [false, true])
          record.instructions.push({ workspace: workspace ?? null, sharedLink, text: events.milagreInstructions(workspace, { sharedLink }) });
      // The actual SessionManager composition of request workspace and host instructions.
      for (const host of hosts)
        for (const workspace of workspaces) {
          const hostText = events.hostNetworkInstructions(host);
          let captured;
          const manager = new SessionManager({
            createSession: (_provider, options) => {
              captured = options;
              return { closed: false, turnActive: false, close: async () => {} };
            },
            send: () => {},
            hostInstructions: () => hostText,
          });
          await manager.currentEntry({ chatId: "/fixture#1", provider: "claude", cwd: "/fixture", workspaceInstructions: workspace });
          const composed = captured.workspaceInstructions;
          record.sessions.push({
            host,
            hostText,
            workspace: workspace ?? null,
            composed: composed ?? null,
            text: events.sessionInstructions({ ...captured, analysisOnly: false, executionAdvisor: false }),
          });
        }
      output.bundles.push(record);
    }
    // The inputs of rust-claude's recorded ordinary trace, run through today's events.cjs.
    const trace = JSON.parse(fs.readFileSync(path.join(repo, "experiments/rust-claude/tests/fixtures/conformance/claude-ordinary.json"), "utf8"));
    const { events: ordinaryEvents } = load("ordinary");
    const ordinaryWorkspace = ordinaryEvents.hostNetworkInstructions(trace.host);
    output.ordinaryTrace = {
      host: trace.host,
      text: ordinaryEvents.milagreInstructions(ordinaryWorkspace),
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  if (fs.existsSync(root)) throw Error(`temporary oracle root ${root} was not removed`);
  // Long texts repeat across cases: store each once and refer to it by index.
  const texts = [];
  const intern = (text) => {
    const at = texts.indexOf(text);
    return at === -1 ? texts.push(text) - 1 : at;
  };
  for (const bundle of output.bundles) {
    for (const entry of [...bundle.instructions, ...bundle.sessions]) entry.text = intern(entry.text);
  }
  output.texts = texts;
  const file = path.join(__dirname, "instructions-node.json");
  const verb = record(file, output);
  console.log(`${verb} ${output.bundles.length} bundles, ${output.bundles.reduce((n, b) => n + b.instructions.length + b.sessions.length, 0)} instruction texts; temporary root removed`);
})().catch((error) => {
  fs.rmSync(root, { recursive: true, force: true });
  console.error(error);
  process.exitCode = 1;
});
