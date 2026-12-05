import { keyFor, utf8Length, MAX_BYTES } from "./secure-store-keys.ts";

type Storage = { getItemAsync: (key: string) => Promise<string | null>; setItemAsync: (key: string, value: string) => Promise<void> };
const keyPrefix = "milagre.folded-projects.v1.";
const NONE: ReadonlySet<string> = new Set();

export function boundedFolded(hostId: string, paths: string[]): string[] {
  const kept: string[] = [];
  let bytes = utf8Length(JSON.stringify({ h: hostId, f: [] }));
  for (const path of paths.toReversed()) {
    bytes += utf8Length(JSON.stringify(path)) + 1;
    if (bytes > MAX_BYTES) break;
    kept.unshift(path);
  }
  return kept;
}

function parse(raw: string | null, hostId: string): string[] {
  try {
    const value = JSON.parse(raw || "null");
    if (!value || value.h !== hostId || !Array.isArray(value.f)) return [];
    return value.f.filter((path: unknown): path is string => typeof path === "string");
  } catch {
    return [];
  }
}

export function createFoldedProjectsStore(storage: Storage) {
  const folded = new Map<string, ReadonlySet<string>>();
  const loading = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  let pending = Promise.resolve();
  const save = (hostId: string, paths: ReadonlySet<string>) => {
    pending = pending
      .then(() => storage.setItemAsync(keyFor(keyPrefix, hostId), JSON.stringify({ h: hostId, f: boundedFolded(hostId, [...paths]) })))
      .catch(() => {});
    return pending;
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    folded: (hostId: string): ReadonlySet<string> => folded.get(hostId) ?? NONE,
    loaded: (hostId: string) => folded.has(hostId),
    load(hostId: string): Promise<void> {
      if (folded.has(hostId)) return Promise.resolve();
      let work = loading.get(hostId);
      if (!work) {
        work = storage
          .getItemAsync(keyFor(keyPrefix, hostId))
          .catch(() => null)
          .then((raw) => {
            if (folded.has(hostId)) return undefined;
            folded.set(hostId, new Set(parse(raw, hostId)));
            notify();
            return undefined;
          });
        loading.set(hostId, work);
      }
      return work;
    },
    toggle(hostId: string, path: string) {
      const next = new Set(folded.get(hostId) ?? NONE);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      folded.set(hostId, next);
      notify();
      return save(hostId, next);
    },
  };
}
