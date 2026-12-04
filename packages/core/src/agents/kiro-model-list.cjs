const { kiroModels } = require("@milagre/shared/kiro-models");
const { AcpRpc, queryAcpSession } = require("./acp-rpc.cjs");
const { kiroAcp } = require("./kiro-acp.cjs");
const { readConfigOptions } = require("./acp-events.cjs");

/**
 * The models kiro-cli's signed-in account offers, with their credit multipliers and efforts: an empty ACP session
 * reports them in its `model` option, without a prompt or tools. Kiro keeps its sessions, so this one is deleted.
 * Null when kiro-cli doesn't answer (signed out, offline); the model cache asks again on its next read.
 */
async function listKiroModels({ command, args, env, clientVersion = "0.0.0", createRpc = (options) => new AcpRpc(options), timeoutMs = 25_000 }) {
  if (!command) return null;
  return queryAcpSession(
    {
      spec: () => kiroAcp.spawn({ command, args, env: env ?? process.env }),
      name: "Kiro CLI",
      tmpPrefix: "milagre-kiro-models-",
      clientVersion,
      createRpc,
      timeoutMs,
    },
    async (session, request) => {
      const state = {};
      readConfigOptions(session?.configOptions, state);
      if (typeof session?.sessionId === "string") await request("session/delete", { sessionId: session.sessionId }).catch(() => {});
      return state.models?.length ? kiroModels(state.models) : null;
    },
  );
}

module.exports = { listKiroModels };
