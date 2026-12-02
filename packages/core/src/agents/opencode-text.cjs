const os = require("node:os");
const { openCodeHelperModel } = require("@milagre/shared/opencode-models");
const { readOpenCodeCatalog } = require("./opencode-model-list.cjs");
const { leaseOpenCodeServer, locationQuery, realDirectory } = require("./opencode-server.cjs");
const { errorText } = require("./opencode-events.cjs");

const SESSION_TIMEOUT_MS = 120_000;
const NO_TOOLS = [{ action: "*", resource: "*", effect: "deny" }];

/** The catalog entry a helper turn runs on, and its lowest effort when it lists one. */
function helperModel(catalog) {
  const bySlug = new Map(catalog.map((model) => [`${model.providerID}/${model.id}`, model]));
  const slug = openCodeHelperModel([...bySlug.keys()]);
  const entry = slug && bySlug.get(slug);
  if (!entry) return null;
  const variants = new Set((entry.variants ?? []).map((variant) => variant?.id));
  const variant = ["low", "minimal", "none"].find((id) => variants.has(id));
  return { providerID: entry.providerID, id: entry.id, ...(variant ? { variant } : {}) };
}

// Zen's free models are refused by `generate/text`, and a directory OpenCode hasn't seen yet can answer 404 there; a
// throwaway session answers on every tier.
async function sessionText(server, directory, model, { system, prompt, signal, timeoutMs }) {
  const created = await server.request("POST", "/api/session", {
    body: { location: { directory }, model, permissions: NO_TOOLS, metadata: { client: "milagre" } },
  });
  const sessionId = created?.data?.id;
  if (typeof sessionId !== "string") throw new Error("OpenCode didn't start a session.");
  let listener;
  let onExit;
  let onAbort;
  let timer;
  try {
    await server.request("PUT", `/api/experimental/session/${sessionId}/instructions/entries/milagre`, { body: { value: system } });
    const answer = new Promise((resolve, reject) => {
      let text = "";
      listener = (event) => {
        if (event?.data?.sessionID !== sessionId) return;
        if (event.type === "session.text.delta") text += typeof event.data.delta === "string" ? event.data.delta : "";
        else if (event.type === "session.text.ended" && typeof event.data.text === "string") text = event.data.text;
        else if (event.type === "session.execution.succeeded") resolve(text);
        else if (event.type === "session.execution.failed") reject(new Error(errorText(event.data.error)));
        else if (event.type === "session.execution.interrupted") reject(new Error("OpenCode stopped before it answered."));
      };
      server.on("event", listener);
      onExit = ({ detail } = {}) => reject(new Error(detail || "OpenCode stopped."));
      server.on("exit", onExit);
      onAbort = () => reject(signal.reason ?? new Error("Cancelled."));
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => reject(new Error("OpenCode didn't answer within 2 minutes.")), timeoutMs);
      timer.unref?.();
    });
    answer.catch(() => {});
    await server.request("POST", `/api/session/${sessionId}/prompt`, { body: { text: prompt } });
    return await answer;
  } finally {
    clearTimeout(timer);
    if (listener) server.off("event", listener);
    if (onExit) server.off("exit", onExit);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    server.request("DELETE", `/api/session/${sessionId}`).catch(() => {});
  }
}

/** One answer from OpenCode's server: a Go Flash model when Go is signed in, else Zen's free Big Pickle; no tools. */
function openCodeTextModel({ getCommand, outputSchema, lease = leaseOpenCodeServer, readCatalog = readOpenCodeCatalog, timeoutMs = SESSION_TIMEOUT_MS }) {
  return async ({ system, prompt, signal }) => {
    const resolved = await getCommand();
    const command = typeof resolved === "string" ? resolved : resolved?.command;
    signal?.throwIfAborted();
    if (!command) throw new Error("OpenCode isn't installed.");
    const env = (typeof resolved === "object" && resolved.env) || process.env;
    const instruction = outputSchema ? `\n\nReply with only a JSON object that matches this JSON schema:\n${JSON.stringify(outputSchema)}` : "";
    const { server, release } = await lease({ command, env });
    try {
      const directory = realDirectory(os.tmpdir());
      const model = helperModel(await readCatalog(server, directory));
      if (!model) throw new Error("OpenCode has no model that can answer.");
      signal?.throwIfAborted();
      if (model.providerID === "opencode-go") {
        try {
          const answer = await server.request("POST", "/api/experimental/generate/text", {
            body: { prompt: `${system}${instruction}\n\n${prompt}`, model },
            query: locationQuery(directory),
            signal,
          });
          if (typeof answer?.data?.text === "string") return answer.data.text;
        } catch (error) {
          if (signal?.aborted || ![403, 404, 502].includes(error?.status)) throw error;
        }
      }
      return await sessionText(server, directory, model, { system: `${system}${instruction}`, prompt, signal, timeoutMs });
    } finally {
      release();
    }
  };
}

module.exports = { helperModel, openCodeTextModel };
