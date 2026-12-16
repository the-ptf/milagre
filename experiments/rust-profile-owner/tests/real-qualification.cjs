// The Node side of the CP4c real-provider qualification (tests/real_qualification.rs drives it).
//
//   node real-qualification.cjs serve <isolation> <launch.json>   this repo's Node daemon on the isolated profile, with
//                                                                 the real Claude and Codex CLIs the launch file names;
//                                                                 prints Node's ready line, stops at the end of stdin
//   node real-qualification.cjs reopen <isolation> <out>          the Node daemon reopens the profile with no agent CLI
//                                                                 and writes what it reads back
//
// The CLIs run with this process's HOME and the account folders the launch file names (CLAUDE_CONFIG_DIR, CODEX_HOME),
// as the Rust owner runs them, so both sides use the same sign-in. Nothing here reads, copies or prints a credential.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const repo = path.resolve(__dirname, "../../..");
const [command, rootArg, third] = process.argv.slice(2);

function layoutOf(rootArg) {
  const root = fs.realpathSync(rootArg);
  assert(fs.existsSync(path.join(root, "MILAGRE-ISOLATED-COPY")), "not an isolated copy");
  return {
    root,
    dataDir: path.join(root, "profile"),
    chatsHome: path.join(root, "chats"),
    worktreeRoot: path.join(root, "worktrees"),
    project: path.join(root, "scratch"),
  };
}

function cleanEnvironment() {
  for (const name of Object.keys(process.env))
    if (/^(ELECTRON_|MILAGRE_|CLAUDE|CODEX_|ANTHROPIC_|OPENAI_)/.test(name)) delete process.env[name];
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

async function start(layout, agentCli) {
  const { startDaemon } = require(path.join(repo, "apps/daemon/src/server.cjs"));
  return startDaemon({
    dataDir: layout.dataDir,
    version: "cp4c-qualification",
    runtimeOptions: {
      cwd: "/",
      chatsHome: layout.chatsHome,
      worktreeRoot: layout.worktreeRoot,
      registryRoots: [],
      titleModels: {},
      agentCli,
    },
    onStopped: () => process.exit(0),
  });
}

async function serve(layout, launchFile) {
  cleanEnvironment();
  const launch = JSON.parse(fs.readFileSync(launchFile, "utf8"));
  if (launch.claude) process.env.CLAUDE_CONFIG_DIR = launch.claude.configDirectory;
  if (launch.codex) process.env.CODEX_HOME = launch.codex.configDirectory;
  const daemon = await start(layout, async (provider) => ({ command: launch[provider]?.program ?? null }));
  process.stdout.write(`${JSON.stringify({ status: "ready", pid: process.pid, dataDir: layout.dataDir, socketPath: daemon.socketPath })}\n`);
  const input = readline.createInterface({ input: process.stdin });
  await new Promise((resolve) => input.on("close", resolve));
  await daemon.close();
}

async function reopen(layout, out) {
  cleanEnvironment();
  const daemon = await start(layout, async () => ({ command: null }));
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const project = await client.call("project:read", [layout.project, { state: true }]);
    const chats = {};
    for (const id of Object.keys(project.state.sessions ?? {})) {
      chats[id] = await client.call("chat:messages", [layout.project, Number(id), { turns: 50 }]);
    }
    fs.writeFileSync(out, JSON.stringify({ state: project.state, chats }, null, 2));
  } finally {
    client.close();
    await daemon.close();
  }
}

(async () => {
  if (command === "serve") return serve(layoutOf(rootArg), third);
  if (command === "reopen") return reopen(layoutOf(rootArg), third);
  throw new Error(`Unknown command ${command}`);
})().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
