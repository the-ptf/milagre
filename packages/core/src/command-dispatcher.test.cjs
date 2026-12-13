const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCommandDispatcher, createRuntimeCommands } = require("./command-dispatcher.cjs");
const { TOOL_RESULT_LIMIT, fitToolResult } = require("./tool-result-limit.cjs");

test("runtime registration supplies discovery and invokes the original handler with its client context", () => {
  const registry = createRuntimeCommands();
  const context = { clientId: "viewer" };
  registry.handle("browser:status", (caller, input) => ({ caller, input }));
  assert.deepEqual(registry.methods(), ["browser:status"]);
  assert.equal(registry.list()[0].command, "browser status");
  assert.deepEqual(registry.invoke("browser:status", [{ chatId: "p#1" }], context), { caller: context, input: { chatId: "p#1" } });
  assert.throws(() => registry.handle("browser:status", () => {}), /Duplicate command/);
  assert.throws(() => registry.invoke("browser:status", {}), /array/);
  assert.throws(() => registry.invoke("unknown"), /Unknown command/);
});

test("discovery and execution resolve the current caller's definitions, without retaining grants", async () => {
  let allowed = true;
  let calls = 0;
  const dispatcher = createCommandDispatcher({
    definitions: (caller) =>
      allowed && caller === "chat"
        ? [
            {
              name: "tasks_read",
              description: "Read tasks",
              input: {},
              readOnly: true,
              run: () => {
                calls++;
                return "tasks";
              },
            },
          ]
        : [],
  });
  assert.equal(dispatcher.list("chat")[0].name, "tasks_read");
  assert.equal(dispatcher.describe("chat", "tasks_read").inputSchema.additionalProperties, false);
  assert.equal((await dispatcher.run("chat", "tasks_read", {})).text, "tasks");
  assert.equal((await dispatcher.run("other", "tasks_read", {})).isError, true);
  allowed = false;
  assert.equal((await dispatcher.run("chat", "tasks_read", {})).isError, true);
  assert.equal(calls, 1);
});

test("CLI and MCP share strict validation, rich results and error formatting", async () => {
  let calls = 0;
  const dispatcher = createCommandDispatcher({
    definitions: () => [
      {
        name: "image",
        input: { title: z.string() },
        run: ({ title }) => {
          calls++;
          return { text: title, images: [{ base64: "AA==", mime: "image/png" }] };
        },
      },
    ],
  });
  assert.match((await dispatcher.run(null, "image", { title: "x", unknown: true })).text, /Invalid arguments/);
  assert.equal(calls, 0);
  assert.deepEqual(await dispatcher.run(null, "image", { title: "x" }), { text: "x", images: [{ base64: "AA==", mime: "image/png" }], isError: false });
  assert.throws(() => dispatcher.describe(null, "missing"), /unavailable/);
});

test("an oversized tool result returns its start and the path of a file with all of it", async (t) => {
  const huge = "x".repeat(TOOL_RESULT_LIMIT) + "the end";
  const dispatcher = createCommandDispatcher({ definitions: () => [{ name: "chat_list", description: "List", input: {}, run: () => huge }] });
  const { text, isError } = await dispatcher.run("chat", "chat_list", {});
  assert.equal(isError, false);
  assert.ok(text.startsWith("x".repeat(TOOL_RESULT_LIMIT)));
  assert.ok(!text.includes("the end"));
  const file = /The whole result is in (.+?\.txt): read it/.exec(text)[1];
  t.after(() => fs.rmSync(file, { force: true }));
  assert.match(text, /cut this result at 50,000 of 50,007 characters/);
  assert.equal(fs.readFileSync(file, "utf8"), huge);
  const small = createCommandDispatcher({ definitions: () => [{ name: "tasks_read", description: "Read", input: {}, run: () => "short" }] });
  assert.equal((await small.run("chat", "tasks_read", {})).text, "short");
});

test("saved results older than a day are pruned, and a failed save still cuts the result", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-results-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const now = Date.now();
  const old = path.join(directory, "old.txt");
  fs.writeFileSync(old, "old");
  fs.utimesSync(old, new Date(now - 25 * 3600_000), new Date(now - 25 * 3600_000));
  fitToolResult("design_read", "abcdef", { limit: 3, directory, now });
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.readdirSync(directory).length, 1);
  const blocked = path.join(directory, "file-not-dir");
  fs.writeFileSync(blocked, "");
  const text = fitToolResult("design_read", "abcdef", { limit: 3, directory: blocked, now });
  assert.equal(text, "abc\n\n[Milagre cut this result at 3 of 6 characters. Ask the tool for less (a limit, range, tab or id).]");
});
