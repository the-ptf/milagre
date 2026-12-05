import { currentModelId, currentProvider } from "@milagre/shared/providers";
import type { ModelProvider } from "@milagre/shared/model";
import type { TurnPreferences } from "./turn-options";

type Storage = { getItemAsync: (key: string) => Promise<string | null>; setItemAsync: (key: string, value: string) => Promise<void> };
export type ChatTargetDefaults = { isolation: "local" | "worktree"; baseBranch?: string };
type ModelDefaults = Pick<TurnPreferences, "provider" | "model" | "effort" | "fastMode" | "ultracode">;
const isolationKey = "milagre.chat-isolation.v1";
const modelKey = "milagre.chat-model.v1";
const lastProjectKey = "milagre.chat-last-project.v1";
const originComputersKey = "milagre.chat-origin-computers.v1";
const lastComputerKey = "milagre.chat-last-computer.v1";

function targetKey(scope: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < scope.length; i++) hash = Math.imul(hash ^ scope.charCodeAt(i), 0x01000193) >>> 0;
  return `milagre.chat-target.v1.${hash.toString(16)}`;
}

export function createChatDefaultsStore(storage: Storage) {
  const cache = new Map<string, string | null>();
  const loading = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let version = 0;
  let pending = Promise.resolve();
  function update(key: string, value: string | null) {
    cache.set(key, value);
    version++;
    listeners.forEach((listener) => listener());
  }
  function load(key: string) {
    if (cache.has(key)) return Promise.resolve();
    const existing = loading.get(key);
    if (existing) return existing;
    const next = storage
      .getItemAsync(key)
      .then((raw) => {
        if (!cache.has(key)) update(key, raw);
      })
      .catch(() => {})
      .finally(() => loading.delete(key));
    loading.set(key, next);
    return next;
  }
  function read(key: string) {
    try {
      return JSON.parse(cache.get(key) ?? "null");
    } catch {
      return null;
    }
  }
  function write(key: string, value: object) {
    const raw = JSON.stringify(value);
    update(key, raw);
    pending = pending.then(() => storage.setItemAsync(key, raw)).catch(() => {});
    return pending;
  }
  function readTarget(hostId: string, projectPath: string): ChatTargetDefaults {
    const scope = JSON.stringify([hostId, projectPath]);
    const saved = read(targetKey(scope));
    return {
      isolation: read(isolationKey)?.isolation === "worktree" ? "worktree" : "local",
      ...(saved?.scope === scope && typeof saved.baseBranch === "string" ? { baseBranch: saved.baseBranch } : {}),
    };
  }
  function readLastProject(): { hostId: string; projectPath: string } | null {
    const saved = read(lastProjectKey);
    return saved && typeof saved.hostId === "string" && typeof saved.projectPath === "string" ? { hostId: saved.hostId, projectPath: saved.projectPath } : null;
  }
  function modelDefaults(value: ModelDefaults): ModelDefaults {
    return { provider: value.provider, model: value.model, effort: value.effort, fastMode: !!value.fastMode, ultracode: !!value.ultracode };
  }
  return {
    version: () => version,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    loadModel: () => load(modelKey),
    loadLastProject: () => load(lastProjectKey),
    async loadLastComputer() {
      await load(lastComputerKey);
      if (typeof read(lastComputerKey)?.hostId !== "string") await load(lastProjectKey);
    },
    loadOriginComputers: () => load(originComputersKey),
    loadTarget: (hostId: string, projectPath: string) => Promise.all([load(isolationKey), load(targetKey(JSON.stringify([hostId, projectPath])))]),
    readTarget,
    async saveTarget(hostId: string, projectPath: string, patch: Partial<ChatTargetDefaults>) {
      const scope = JSON.stringify([hostId, projectPath]);
      if (patch.isolation) void write(isolationKey, { isolation: patch.isolation });
      if (patch.baseBranch === undefined) await load(targetKey(scope));
      const previous = readTarget(hostId, projectPath);
      return write(targetKey(scope), {
        scope,
        baseBranch: patch.baseBranch ?? previous.baseBranch,
      });
    },
    readModel(): ModelDefaults | null {
      const stored = read(modelKey);
      const saved = stored ? { ...stored, provider: currentProvider(stored.provider), model: currentModelId(stored.model) } : stored;
      if (
        !saved ||
        !(["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"] as ModelProvider[]).includes(saved.provider) ||
        typeof saved.model !== "string" ||
        typeof saved.effort !== "string"
      )
        return null;
      return modelDefaults(saved);
    },
    saveModel(value: ModelDefaults) {
      return write(modelKey, modelDefaults(value));
    },
    readLastProject,
    saveLastProject(hostId: string, projectPath: string) {
      return write(lastProjectKey, { hostId, projectPath });
    },
    readLastComputer(): string | null {
      const saved = read(lastComputerKey);
      return typeof saved?.hostId === "string" ? saved.hostId : (readLastProject()?.hostId ?? null);
    },
    saveLastComputer(hostId: string) {
      return write(lastComputerKey, { hostId });
    },
    readOriginComputer(origin: string): string | null {
      const saved = read(originComputersKey);
      return typeof saved?.[origin] === "string" ? saved[origin] : null;
    },
    async saveOriginComputer(origin: string, hostId: string) {
      await load(originComputersKey);
      const saved = read(originComputersKey);
      if (saved?.[origin] === hostId) return pending;
      return write(originComputersKey, { ...(saved && typeof saved === "object" ? saved : {}), [origin]: hostId });
    },
  };
}
