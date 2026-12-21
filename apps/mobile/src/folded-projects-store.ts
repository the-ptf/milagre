import { boundedPaths, keyFor, parsePaths } from "./secure-store-keys.ts";
import { listenerSet } from "./shared-value.ts";

type Storage = { getItemAsync: (key: string) => Promise<string | null>; setItemAsync: (key: string, value: string) => Promise<void> };
const keyPrefix = "milagre.folded-projects.v1.";
const NONE: ReadonlySet<string> = new Set();

/** Keeps the newest folds: the last ones that fit. */
export const boundedFolded = (hostId: string, paths: string[]) => boundedPaths(hostId, "f", paths.toReversed()).toReversed();

export function createFoldedProjectsStore(storage: Storage) {
  const folded = new Map<string, ReadonlySet<string>>();
  const loading = new Map<string, Promise<void>>();
  const { notify, subscribe } = listenerSet();
  let pending = Promise.resolve();
  const save = (hostId: string, paths: ReadonlySet<string>) => {
    pending = pending
      .then(() => storage.setItemAsync(keyFor(keyPrefix, hostId), JSON.stringify({ h: hostId, f: boundedFolded(hostId, [...paths]) })))
      .catch(() => {});
    return pending;
  };
  return {
    subscribe,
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
            folded.set(hostId, new Set(parsePaths(raw, hostId, "f")));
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
