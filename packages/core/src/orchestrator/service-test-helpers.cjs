const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");
const { createOrchestrator } = require("./service.cjs");
const { createTaskImages } = require("./images.cjs");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");

const PROJECTS = [
  { path: "/p/happiergym", name: "happiergym" },
  { path: "/p/rdfood", name: "rdfood" },
];

function setup(t, { reply = null, enabled = true, remote = undefined, extraPorts = {}, now = () => 1000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-orchestrator-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const events = [];
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json"), emit: (channel) => events.push(channel) });
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, enabled }) }));
  const calls = { sent: [], emptyChats: [], hidden: [], archived: [], unarchived: [], stopped: [], placed: [], deleted: [] };
  let nextSession = 7;
  const ports = {
    images: createTaskImages({ dir: path.join(dir, "orchestrator-images") }),
    messageImages: createTaskImages({ dir: path.join(dir, "orchestrator-message-images") }),
    projects: async () => PROJECTS,
    selectedAccount: () => "default",
    accountUsage: async () => [
      { provider: "claude", accountId: "team", usedPercent: 61 },
      { provider: "claude", accountId: "personal", usedPercent: 22 },
    ],
    createWorktree: async () => "wt-1",
    projectWorktree: async () => "main",
    emptyChat: async (projectPath, worktreeId, options) => {
      calls.emptyChats.push({ projectPath, worktreeId, options });
      return nextSession++;
    },
    send: async (request) => calls.sent.push(request),
    setHidden: async (projectPath, sessionId, hidden) => calls.hidden.push({ projectPath, sessionId, hidden }),
    chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
    stop: async (key) => calls.stopped.push(key),
    archive: async (projectPath, sessionId) => calls.archived.push({ projectPath, sessionId }),
    unarchive: async (projectPath, sessionId) => calls.unarchived.push({ projectPath, sessionId }),
    placeChat: async (projectPath, sessionId, column) => calls.placed.push({ projectPath, sessionId, column }),
    deleteChat: async (projectPath, sessionId) => calls.deleted.push({ projectPath, sessionId }),
    routerCall: () => (reply === null ? null : async () => JSON.stringify(reply)),
    remote,
    originOf: async (projectPath) => `git@github.com:me/${projectPath.split("/").pop()}`,
    capacity: async () => ({ cpu: 0.7, memoryFree: 0.2, agents: 3 }),
    withTimeout: (promise) => promise,
    wait: async () => {},
    ...extraPorts,
  };
  const orchestrator = createOrchestrator({ store, ports, now });
  return { orchestrator, store, calls, events, ports, dir };
}

async function until(check) {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(check(), "the condition never held");
}

async function settled(orchestrator, taskId) {
  for (let i = 0; i < 50 && orchestrator.isStarting(taskId); i += 1) await new Promise((resolve) => setImmediate(resolve));
}

module.exports = { setup, until, settled, PROJECTS };
