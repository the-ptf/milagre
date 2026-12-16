// Records what Node's OpenCode model functions answer for tests/fixtures/opencode/model-inputs.json into
// tests/fixtures/opencode/models.json, for tests/opencode_models.rs: `node record-models.cjs`.
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

const root = path.resolve(__dirname, "../../../..");
const sharedRoot = path.join(root, "packages/shared");
const sharedExports = JSON.parse(fs.readFileSync(path.join(sharedRoot, "package.json"), "utf8")).exports;
const resolve = Module._resolveFilename;
// This worktree's @milagre/shared, not the one a parent checkout's node_modules links to.
Module._resolveFilename = function (request, ...rest) {
  if (request === "@milagre/shared" || request.startsWith("@milagre/shared/")) {
    const entry = sharedExports[`.${request.slice("@milagre/shared".length)}`];
    const target = typeof entry === "string" ? entry : (entry?.require ?? entry?.default);
    if (target) return path.join(sharedRoot, target);
  }
  return resolve.call(this, request, ...rest);
};

const agents = path.join(root, "packages/core/src/agents");
const { catalogOptions } = require(path.join(agents, "opencode-model-list.cjs"));
const { helperModel } = require(path.join(agents, "opencode-text.cjs"));
const { openCodeEfforts, openCodeHelperModel, openCodeModels, resolveOpenCodeModel } = require("@milagre/shared/opencode-models");

const fixtures = path.join(__dirname, "../fixtures/opencode");
const inputs = JSON.parse(fs.readFileSync(path.join(fixtures, "model-inputs.json"), "utf8"));
const out = {
  catalogs: inputs.catalogs.map((catalog) => {
    const options = catalogOptions(catalog);
    return { options, models: options.length ? openCodeModels(options) : null, helper: helperModel(Array.isArray(catalog) ? catalog : []) };
  }),
  options: inputs.options.map((options) => openCodeModels(options)),
  helpers: inputs.helpers.map((values) => openCodeHelperModel(values) ?? null),
  efforts: inputs.efforts.map((variants) => openCodeEfforts(variants)),
  resolved: inputs.resolved.map((model) => resolveOpenCodeModel(model) ?? null),
};
fs.writeFileSync(path.join(fixtures, "models.json"), `${JSON.stringify(out, null, 2)}\n`);
