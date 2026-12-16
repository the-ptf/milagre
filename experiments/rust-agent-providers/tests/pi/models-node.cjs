// Prints Node's answers for tests/fixtures/pi/model-inputs.json: the model functions of @milagre/shared/pi-models,
// ollama.cjs, pi-profile.cjs and pi-text.cjs, for tests/pi_models.rs to compare with the Rust port.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..", "..", "..");
const CORE = path.join(ROOT, "packages", "core", "src");
const { formatContext, piModels, piProviderLabel, resolvePiModel, unlistedPiModel } = require(path.join(ROOT, "packages", "shared", "src", "pi-models.mjs"));
const { ollamaProvider, ollamaUrl, readOllamaModels } = require(path.join(CORE, "agents", "ollama.cjs"));
const { createPiModels, hiddenProviders, writeModelsConfig } = require(path.join(CORE, "agents", "pi-profile.cjs"));
const { textModel } = require(path.join(CORE, "agents", "pi-text.cjs"));

const inputs = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "pi", "model-inputs.json"), "utf8"));
const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

function fakeOllama({ tags, ps, show }, { psFails = false } = {}) {
  return async (url, options) => {
    const route = new URL(url).pathname;
    const answer = (body) => ({ ok: true, status: 200, json: async () => body });
    if (route === "/api/tags") return answer(tags);
    if (route === "/api/ps") return psFails ? { ok: false, status: 500, json: async () => ({}) } : answer(ps);
    if (route === "/api/show") {
      const shown = show[JSON.parse(options.body).model];
      return shown ? answer(shown) : { ok: false, status: 404, json: async () => ({}) };
    }
    throw new Error(`unexpected ${route}`);
  };
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-pi-models-"));
  try {
    const out = {};
    out.resolve = inputs.resolve.map((model) => plain(resolvePiModel(model)));
    out.labels = inputs.labels.map(piProviderLabel);
    out.contexts = inputs.contexts.map(formatContext);
    out.unlisted = inputs.unlisted.map((model) => plain(unlistedPiModel(model)));
    out.hosts = inputs.hosts.map((host) => ollamaUrl(host === null ? {} : { OLLAMA_HOST: host }));
    const entries = await readOllamaModels({ env: {}, fetchImpl: fakeOllama(inputs.ollama) });
    out.entries = plain(entries);
    out.entriesWithoutPs = plain(await readOllamaModels({ env: {}, fetchImpl: fakeOllama(inputs.ollama, { psFails: true }) }));
    out.providers = inputs.ollamaHosts.map((host) => plain(ollamaProvider(entries, host === null ? {} : { OLLAMA_HOST: host })));
    out.models = [
      plain(piModels(entries, inputs.reported)),
      plain(piModels(null, inputs.reported)),
      plain(piModels([], [inputs.reported[1]])),
      plain(piModels(entries, null)),
      plain(piModels(null, null)),
    ];
    out.hidden = [];
    out.lists = [];
    for (const [index, auth] of inputs.auth.entries()) {
      const userDir = path.join(temp, `user-${index}`);
      fs.mkdirSync(userDir, { recursive: true });
      if (auth) fs.writeFileSync(path.join(userDir, "auth.json"), JSON.stringify(auth));
      out.hidden.push([...(await hiddenProviders(userDir))]);
      const profile = path.join(temp, `profile-${index}`);
      const list = createPiModels({ userDir, ask: async () => inputs.reported, fetchImpl: fakeOllama(inputs.ollama) });
      const listed = await list({ command: "/bin/pi", profile, env: {} });
      out.lists.push({ local: plain(listed.local), reported: plain(listed.reported), models: plain(listed.models), hidden: [...listed.hidden] });
    }
    out.configs = [];
    for (const [index, userModels] of inputs.userModels.entries()) {
      for (const [hostIndex, host] of inputs.ollamaHosts.entries()) {
        for (const [localIndex, local] of [entries, null, []].entries()) {
          const userDir = path.join(temp, `models-${index}-${hostIndex}-${localIndex}`);
          fs.mkdirSync(userDir, { recursive: true });
          if (userModels) fs.writeFileSync(path.join(userDir, "models.json"), JSON.stringify(userModels));
          const profile = path.join(temp, `config-${index}-${hostIndex}-${localIndex}`);
          await writeModelsConfig(profile, local, { env: host === null ? {} : { OLLAMA_HOST: host }, userDir });
          out.configs.push(fs.readFileSync(path.join(profile, "models.json"), "utf8"));
        }
      }
    }
    out.text = inputs.text.map(({ hostedOnly, preferred, noReported }) =>
      plain(textModel({ local: entries, reported: noReported ? [] : inputs.reported }, { hostedOnly, preferred: preferred ?? undefined })),
    );
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
