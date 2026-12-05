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

type AsyncStorage = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
};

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
