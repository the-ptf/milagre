// expo-secure-store sets no limit of its own, but the docs note that some iOS releases refused values above about
export const MAX_BYTES = 1900;

export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function keyFor(keyPrefix: string, hostId: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < hostId.length; i++) hash = Math.imul(hash ^ hostId.charCodeAt(i), 0x01000193) >>> 0;
  return `${keyPrefix}${hash.toString(16)}`;
}

/** The Project paths a computer's record keeps under `field`, or null when it holds none of that computer's. */
export function parsePaths(raw: string | null, hostId: string, field: string): string[] | null {
  try {
    const value = JSON.parse(raw || "null");
    if (!value || value.h !== hostId || !Array.isArray(value[field])) return null;
    return value[field].filter((path: unknown): path is string => typeof path === "string");
  } catch {
    return null;
  }
}

/** The first paths that fit in one keychain value. */
export function boundedPaths(hostId: string, field: string, paths: readonly string[]): string[] {
  const kept: string[] = [];
  let bytes = utf8Length(JSON.stringify({ h: hostId, [field]: [] }));
  for (const path of paths) {
    bytes += utf8Length(JSON.stringify(path)) + 1;
    if (bytes > MAX_BYTES) break;
    kept.push(path);
  }
  return kept;
}

type AsyncStorage = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
};

export const PAIRING_KEYCHAIN_KEYS = [
  "milagre.phone-key.v1",
  "milagre.hosts.v1",
  "milagre.connection.v1",
  "milagre.fleet.v1",
  "milagre.fleet.enabled.v1",
  "milagre.fleet-choices.v1",
  "milagre.orchestrator-home.v1",
] as const;

const KEYCHAIN_MIGRATION_MARKER = "milagre.keychain-after-first-unlock.v1";

/**
 * Rewrites watched keys once on their first read so existing iOS Keychain items
 * saved with WHEN_UNLOCKED_THIS_DEVICE_ONLY upgrade to AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY.
 */
export function afterFirstUnlockStorage(
  storage: AsyncStorage,
  keys: readonly string[] = PAIRING_KEYCHAIN_KEYS,
  markerKey = KEYCHAIN_MIGRATION_MARKER,
): AsyncStorage {
  const watched = new Set<string>(keys);
  watched.delete(markerKey);
  let markerPromise: Promise<Set<string> | null> | null = null;
  let markerChain: Promise<void> = Promise.resolve();
  const keyChains = new Map<string, Promise<unknown>>();
  const generations = new Map<string, number>();

  function loadMarker(): Promise<Set<string> | null> {
    markerPromise ??= storage
      .getItemAsync(markerKey)
      .then((saved) => {
        if (!saved) return new Set<string>();
        try {
          const parsed = JSON.parse(saved);
          return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && watched.has(item)) : []);
        } catch {
          return new Set<string>();
        }
      })
      .catch(() => {
        markerPromise = null;
        return null;
      });
    return markerPromise;
  }

  function recordMigrated(key: string): Promise<void> {
    if (!watched.has(key)) return Promise.resolve();
    markerChain = markerChain
      .then(async () => {
        const done = await loadMarker();
        if (!done || done.has(key)) return undefined;
        const next = new Set(done);
        next.add(key);
        await storage.setItemAsync(markerKey, JSON.stringify([...next]));
        done.add(key);
        return undefined;
      })
      .catch(() => {});
    return markerChain;
  }

  function serializeKey<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = keyChains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(work);
    const tail = next.catch(() => {});
    keyChains.set(key, tail);
    void tail.then(() => {
      if (keyChains.get(key) === tail) keyChains.delete(key);
      return undefined;
    });
    return next;
  }

  return {
    getItemAsync(key) {
      if (!watched.has(key)) return storage.getItemAsync(key);
      return serializeKey(key, async () => {
        const gen = generations.get(key) ?? 0;
        const value = await storage.getItemAsync(key);
        const done = await loadMarker();
        if (!done || done.has(key)) return value;
        if (value !== null) {
          if ((generations.get(key) ?? 0) !== gen) return value;
          try {
            await storage.setItemAsync(key, value);
          } catch {
            return value;
          }
        }
        await recordMigrated(key);
        return value;
      });
    },
    async setItemAsync(key, value) {
      if (!watched.has(key)) return storage.setItemAsync(key, value);
      generations.set(key, (generations.get(key) ?? 0) + 1);
      await serializeKey(key, () => storage.setItemAsync(key, value));
      await recordMigrated(key);
    },
    async deleteItemAsync(key) {
      if (!watched.has(key)) return storage.deleteItemAsync(key);
      generations.set(key, (generations.get(key) ?? 0) + 1);
      await serializeKey(key, () => storage.deleteItemAsync(key));
      await recordMigrated(key);
    },
  };
}

export function cacheSecureStore(storage: AsyncStorage): AsyncStorage {
  const values = new Map<string, Promise<string | null>>();
  function keep(key: string, next: Promise<string | null>) {
    values.set(key, next);
    void next.catch(() => {
      if (values.get(key) === next) values.delete(key);
    });
    return next;
  }
  return {
    getItemAsync: (key) => values.get(key) ?? keep(key, storage.getItemAsync(key)),
    async setItemAsync(key, value) {
      await keep(
        key,
        storage.setItemAsync(key, value).then(() => value),
      );
    },
    async deleteItemAsync(key) {
      if (values.has(key) && (await values.get(key)) === null) return;
      await keep(
        key,
        storage.deleteItemAsync(key).then(() => null),
      );
    },
  };
}
