const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("../runtime.cjs");
const { ALWAYS_LOADED, SEARCH_HINTS } = require("./claude-tool-loading.cjs");

const ALWAYS_LOADED_BUDGET_TOKENS = 5000;
const CHARS_PER_TOKEN = 3.2;

async function chatTools(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-tool-loading-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const runtime = createRuntime({
    dataDir: path.join(dir, "profile"),
    cwd: project,
    chatsHome: path.join(dir, "chats"),
    version: "9.8.7",
    environmentReady: Promise.resolve(),
    emit: () => {},
  });
  t.after(async () => {
    try {
      await runtime.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    }
  });
  const opened = await runtime.invoke("project:current");
  const chatId = `${project}#${Object.values(opened.state.sessions)[0].id}`;
  return new Map((await runtime.invoke("command:list", [{ chatId }])).map((tool) => [tool.name, tool]));
}

test("the milagre tools Claude loads up front stay within their token budget, and every listed tool exists", async (t) => {
  const tools = await chatTools(t);
  const missing = [...ALWAYS_LOADED.map((entry) => entry.tool), ...Object.keys(SEARCH_HINTS)].filter((name) => !tools.has(name));
  assert.deepEqual(missing, [], "ALWAYS_LOADED and SEARCH_HINTS name tools a Chat has");
  const sizes = ALWAYS_LOADED.map(({ tool: name }) => {
    const tool = tools.get(name);
    return { name, tokens: Math.ceil((name.length + tool.description.length + JSON.stringify(tool.inputSchema).length) / CHARS_PER_TOKEN) };
  });
  const total = sizes.reduce((sum, size) => sum + size.tokens, 0);
  assert.ok(
    total <= ALWAYS_LOADED_BUDGET_TOKENS,
    `Always-loaded milagre tools cost about ${total} tokens in every Claude prompt, over the ${ALWAYS_LOADED_BUDGET_TOKENS} budget: ${sizes.map((size) => `${size.name} ${size.tokens}`).join(", ")}. Shorten them or defer one.`,
  );
});
