const assert = require("node:assert/strict");
const test = require("node:test");
const { catalogOptions, readOpenCodeCatalog } = require("./opencode-model-list.cjs");

const model = (providerID, id, extra = {}) => ({ providerID, id, name: id, variants: [], limit: { context: 100_000 }, ...extra });

test("the picker lists Go and Zen models that call tools, with their variants and context window", () => {
  const options = catalogOptions([
    model("opencode-go", "glm-5.3", { variants: [{ id: "low" }, { id: "high" }] }),
    model("opencode", "big-pickle"),
    model("opencode", "retired", { status: "deprecated" }),
    model("opencode", "no-tools", { capabilities: { tools: false } }),
    model("anthropic", "claude-x"),
  ]);
  assert.deepEqual(options, [
    { value: "opencode-go/glm-5.3", name: "glm-5.3", efforts: ["low", "high"], contextWindow: 100_000 },
    { value: "opencode/big-pickle", name: "big-pickle", efforts: [], contextWindow: 100_000 },
  ]);
});

test("the catalog is read again until two reads agree and a sign-in has enabled a provider", async () => {
  let clock = 0;
  const reads = [
    { status: 503 },
    { data: [] },
    { data: [model("opencode", "big-pickle"), model("opencode", "free")] },
    { data: [model("opencode", "big-pickle"), model("opencode-go", "glm-5.3")] },
    { data: [model("opencode", "big-pickle"), model("opencode-go", "glm-5.3")] },
  ];
  let providers = 0;
  const server = {
    async request(_method, route) {
      if (route === "/api/provider") {
        providers += 1;
        return { data: [{ id: "opencode-go", activation: "enabled" }] };
      }
      const next = reads.shift();
      if (next.status) throw Object.assign(new Error("loading"), { status: next.status });
      return next;
    },
  };
  const models = await readOpenCodeCatalog(server, "/repo", { retryMs: 0, now: () => (clock += 1) });
  assert.deepEqual(
    models.map((entry) => `${entry.providerID}/${entry.id}`),
    ["opencode/big-pickle", "opencode-go/glm-5.3"],
  );
  assert.equal(providers, 1);
});
