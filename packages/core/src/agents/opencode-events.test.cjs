const assert = require("node:assert/strict");
const test = require("node:test");
const { asClaudeTool, errorText, isUsageLimit, limitReset, mapOpenCodeEvent, mcpTool } = require("./opencode-events.cjs");

const turn = () => ({
  turnId: "t1",
  calls: new Map(),
  names: new Map(),
  subagents: new Map(),
  cwd: "/repo",
  servers: { "milagre-ab12": "milagre" },
  now: () => 1000,
});
const map = (state, type, data) => mapOpenCodeEvent({ type, data }, state);

test("OpenCode's tools read as the Claude Code tools Milagre shows, with paths made absolute", () => {
  assert.deepEqual(asClaudeTool("shell", { command: "ls" }), { name: "Bash", input: { command: "ls" } });
  assert.deepEqual(asClaudeTool("edit", { path: "src/a.ts", oldString: "a", newString: "b" }, "/repo"), {
    name: "Edit",
    input: { file_path: "/repo/src/a.ts", old_string: "a", new_string: "b" },
  });
  assert.equal(asClaudeTool("milagre-ab12_chat_list", {}, "/repo", { "milagre-ab12": "milagre" }).name, "mcp__milagre__chat_list");
  assert.deepEqual(mcpTool("argent_describe"), { server: "argent", tool: "describe" });
  assert.equal(mcpTool("apply_patch"), null, "a built-in tool with an underscore isn't MCP");
});

test("thinking, text and a tool call become steps and text, with a break between text around a tool", () => {
  const state = turn();
  assert.equal(map(state, "session.reasoning.started", {})[0].step.kind, "thinking");
  map(state, "session.reasoning.delta", { delta: "plan" });
  const [thought, text] = map(state, "session.text.delta", { delta: "Looking" });
  assert.equal(thought.type, "step-completed", "text closes the thinking step");
  assert.equal(text.text, "Looking");
  const [started] = map(state, "session.tool.called", { id: "c1", name: "read", input: { path: "a.md" } });
  assert.equal(started.step.id, "c1");
  const [done] = map(state, "session.tool.success", { id: "c1", content: [{ type: "text", text: "contents" }] });
  assert.equal(done.status, "done");
  const after = map(state, "session.text.delta", { delta: "Done" });
  assert.deepEqual(
    after.map((event) => event.text),
    ["\n\n", "Done"],
  );
});

test("a subagent's step stays open until its own session ends, and the question tool shows no step", () => {
  const state = turn();
  map(state, "session.tool.called", { id: "c1", name: "subagent", input: { description: "Look", prompt: "Look around", agent: "general" } });
  assert.deepEqual(map(state, "session.tool.success", { id: "c1", content: [], metadata: { sessionID: "ses_child" } }), []);
  assert.deepEqual(state.subagents.get("ses_child"), { stepId: "c1", text: "" });
  assert.deepEqual(map(state, "session.tool.called", { id: "c2", name: "question", input: {} }), []);
});

test("Go, free-tier and budget limits are usage limits with their reset; an empty Zen balance isn't", () => {
  assert.ok(isUsageLimit({ type: "provider.go-limit" }));
  assert.ok(isUsageLimit({ type: "provider.quota", status: 429 }));
  assert.ok(!isUsageLimit({ type: "provider.quota", status: 402 }));
  assert.equal(limitReset({ response: { body: JSON.stringify({ resetsAt: 1_800_000_000 }) } }), new Date(1_800_000_000_000).toISOString());
  assert.equal(
    limitReset({ retryAfterMs: 5000 }, () => 0),
    new Date(5000).toISOString(),
  );
  assert.equal(errorText({ message: "<none>", response: { body: JSON.stringify({ error: { message: "Model is overloaded" } }) } }), "Model is overloaded");
});
