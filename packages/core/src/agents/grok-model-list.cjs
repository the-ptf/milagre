const { grokModels, grokOptionsFrom } = require("@milagre/shared/grok-models");
const { AcpRpc, queryAcpSession } = require("./acp-rpc.cjs");
const { grokAcp } = require("./grok-acp.cjs");
const { readConfigOptions } = require("./acp-events.cjs");

/**
 * The models Grok Build's signed-in account offers: an empty ACP session reports them in its `model` option,
 * without a prompt or tools. Null when `grok` doesn't answer (signed out, offline); the model cache asks again on its next read.
 */
async function listGrokModels({ command, args, env, clientVersion = "0.0.0", createRpc = (options) => new AcpRpc(options), timeoutMs = 25_000 }) {
  if (!command) return null;
  return queryAcpSession(
    {
      spec: () => grokAcp.spawn({ command, args, env: env ?? process.env }),
      name: "Grok Build",
      tmpPrefix: "milagre-grok-models-",
      clientVersion,
      createRpc,
      timeoutMs,
    },
    (session) => {
      const options = grokOptionsFrom(session?.models?.availableModels);
      if (options.length) return grokModels(options);
      const state = {};
      readConfigOptions(session?.configOptions, state);
      return state.models?.length ? grokModels(state.models) : null;
    },
  );
}

module.exports = { listGrokModels };
