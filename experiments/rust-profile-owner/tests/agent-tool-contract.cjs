// Writes src/agent_tools.json: the agent tools the Rust owner serves through command:list/describe/run, as Node's
// shared dispatcher describes them (name, description, inputSchema, annotations) and the Zod parsing each runs.
//
//   node tests/agent-tool-contract.cjs          print the contract
//   node tests/agent-tool-contract.cjs --check  fail when src/agent_tools.json differs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const core = path.resolve(__dirname, "../../../packages/core/src");
const { z } = require(require.resolve("zod", { paths: [core] }));
const { createCommandDispatcher } = require(path.join(core, "command-dispatcher.cjs"));
const { createChatPlanTools } = require(path.join(core, "chat-plan-tools.cjs"));
const { managementToolGroups } = require(path.join(core, "local-mcp-tools.cjs"));
const { linkedToolDefinitions } = require(path.join(core, "linked-tools.cjs"));

const SERVED = [
  "linked_overview",
  "read_linked_chat",
  "linked_git",
  "read_linked_file",
  "search_linked_files",
  "tasks_set",
  "task_update",
  "tasks_read",
  "phase_set",
  "project_list",
  "worktree_list",
  "chat_fork",
  "chat_list",
  "chat_read",
  "chat_search",
  "chat_create",
  "chat_start",
  "chat_stop",
  "chat_set_mode",
  "chat_respond",
  "chat_update",
];

function definitions() {
  const chatId = "/fixture#1";
  const scope = { projectPaths: ["/fixture"], capabilities: ["read", "create", "start"] };
  const management = managementToolGroups({ host: {}, operations: {} }).flatMap((group) =>
    group.tools({ scope, assertActive: () => {}, connectionId: `agent:${chatId}` }),
  );
  return [
    ...linkedToolDefinitions(chatId, { reads: {}, delegations: {} }),
    ...createChatPlanTools({ read: () => {}, update: () => {} }).definitions(chatId),
    ...management,
  ].filter((tool) => SERVED.includes(tool.name));
}

function parsing(tool) {
  return z.toJSONSchema(z.strictObject(tool.input), {
    io: "input",
    override: ({ zodSchema, jsonSchema }) => {
      const def = zodSchema._zod.def;
      if (def.type === "object") jsonSchema["x-object-mode"] = def.catchall?._zod.def.type === "never" ? "strict" : def.catchall ? "passthrough" : "strip";
      if (def.type === "string" && def.checks?.some((check) => check._zod.def.check === "overwrite")) {
        assert.equal(
          z
            .string()
            .check(...def.checks.filter((check) => check._zod.def.check === "overwrite"))
            .parse(" a \n"),
          "a",
        );
        jsonSchema["x-trim"] = true;
      }
    },
  });
}

const tools = definitions();
assert.deepEqual(
  tools.map((tool) => tool.name),
  SERVED,
);
const contract = {
  tools: createCommandDispatcher({ definitions: () => tools }).list({}),
  parsing: Object.fromEntries(tools.map((tool) => [tool.name, parsing(tool)])),
};
const text = `${JSON.stringify(contract, null, 2)}\n`;
const file = path.join(__dirname, "../src/agent_tools.json");
if (process.argv.includes("--check"))
  assert.equal(fs.readFileSync(file, "utf8"), text, "src/agent_tools.json is stale: run node tests/agent-tool-contract.cjs");
else process.stdout.write(text);
