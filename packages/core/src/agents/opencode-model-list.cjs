const { OPENCODE_GROUPS, openCodeModels } = require("@milagre/shared/opencode-models");
const { leaseOpenCodeServer, locationQuery, withOpenCodeServer } = require("./opencode-server.cjs");

// A new server, and each directory it hasn't seen, lists nothing at first (or answers 503 while its plugins load),
// then every model before it has read the user's sign-ins, and only then the right ones: Zen narrowed and Go added.
// A read is settled once two in a row agree and OpenCode has enabled a provider from a sign-in.
const CATALOG_WAIT_MS = 10_000;
const CATALOG_RETRY_MS = 250;

const fingerprint = (models) =>
  models
    .map((model) => `${model?.providerID}/${model?.id}`)
    .toSorted()
    .join("\n");

async function signedIn(server, directory) {
  try {
    const answer = await server.request("GET", "/api/provider", { query: locationQuery(directory), timeoutMs: 3_000 });
    return (Array.isArray(answer?.data) ? answer.data : []).some((provider) => provider?.activation === "enabled");
  } catch {
    return false;
  }
}

/** OpenCode's model catalog for a directory, once it has settled; the latest read when it hasn't within 10 s. */
async function readOpenCodeCatalog(server, directory, { waitMs = CATALOG_WAIT_MS, retryMs = CATALOG_RETRY_MS, now = Date.now } = {}) {
  const until = now() + waitMs;
  let latest = [];
  let previous = null;
  for (;;) {
    let models = null;
    try {
      const answer = await server.request("GET", "/api/model", { query: locationQuery(directory) });
      models = Array.isArray(answer?.data) ? answer.data : [];
    } catch (error) {
      if (error?.status !== 503 || now() >= until) throw error;
    }
    if (models?.length) {
      latest = models;
      const print = fingerprint(models);
      if (print === previous && (await signedIn(server, directory))) return models;
      previous = print;
    }
    if (now() >= until) return latest;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}

const slug = (model) => `${model.providerID}/${model.id}`;

/** The Go and Zen models Milagre offers, as the options `openCodeModels` takes: only ones that call tools and aren't retired. */
function catalogOptions(models) {
  return (Array.isArray(models) ? models : [])
    .filter((model) => typeof model?.providerID === "string" && typeof model.id === "string" && Object.hasOwn(OPENCODE_GROUPS, model.providerID))
    .filter((model) => model.capabilities?.tools !== false && model.status !== "deprecated" && model.enabled !== false)
    .map((model) => {
      const context = Number(model.limit?.context);
      return {
        value: slug(model),
        name: typeof model.name === "string" ? model.name : slug(model),
        efforts: (Array.isArray(model.variants) ? model.variants : []).map((variant) => variant?.id).filter((id) => typeof id === "string"),
        ...(context > 0 ? { contextWindow: context } : {}),
      };
    });
}

/** OpenCode's Go and Zen models for the picker, read from its server. Null when OpenCode isn't there or lists neither. */
async function listOpenCodeModels({ command, env, lease = leaseOpenCodeServer }) {
  if (!command) return null;
  try {
    const options = await withOpenCodeServer({ command, env: env ?? process.env, lease }, async (server) => catalogOptions(await readOpenCodeCatalog(server)));
    return options.length ? openCodeModels(options) : null;
  } catch {
    return null;
  }
}

module.exports = { catalogOptions, listOpenCodeModels, readOpenCodeCatalog };
