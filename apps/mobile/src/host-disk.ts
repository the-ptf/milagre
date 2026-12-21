import { Directory, File, Paths } from "expo-file-system";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { SavedHost } from "./hosts-store";

const demo = () => process.env.EXPO_PUBLIC_DEMO === "1";

const keys = new WeakMap<SavedHost, Promise<string>>();
function keyFor(host: SavedHost) {
  let key = keys.get(host);
  if (!key) {
    key = digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([host.id, host.token, host.relay?.key, host.access?.id, host.access?.secret]));
    keys.set(host, key);
  }
  return key;
}

/** A folder of JSON copies on this phone. A computer's own file opens only while its token and routes are the same. */
export function hostDisk(folder: string) {
  const directory = new Directory(Paths.document, folder);
  const pending = new Map<string, Promise<void>>();
  async function load<T>(name: string): Promise<T | null> {
    const file = new File(directory, `${name}.json`);
    return file.exists ? (JSON.parse(await file.text()) as T) : null;
  }
  const save = async (name: string, value: unknown) => {
    if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, `${name}.json`);
    const temp = new File(directory, `${name}.tmp`);
    temp.create({ overwrite: true });
    await temp.write(JSON.stringify(value));
    await temp.move(file, { overwrite: true });
  };
  const queue = (id: string, work: () => Promise<void>) => {
    const next = (pending.get(id) ?? Promise.resolve()).then(work).catch(() => {});
    pending.set(id, next);
    void next.then(() => {
      if (pending.get(id) === next) pending.delete(id);
    });
  };
  return {
    async readFile<T>(name: string): Promise<T | null> {
      return demo() ? null : load<T>(name).catch(() => null);
    },
    writeFile(name: string, value: unknown) {
      if (!demo()) queue(name, () => save(name, value));
    },
    async read<T>(host: SavedHost | undefined, kind: string): Promise<T | null> {
      if (!host?.token || demo()) return null;
      try {
        const key = await keyFor(host);
        const record = await load<{ key: string; value: T }>(`${key}-${kind}`);
        return record?.key === key ? record.value : null;
      } catch {
        return null;
      }
    },
    write(host: SavedHost | undefined, kind: string, value: unknown) {
      if (!host?.token || demo()) return;
      queue(`${host.id}|${kind}`, async () => {
        const key = await keyFor(host);
        await save(`${key}-${kind}`, { key, value });
      });
    },
  };
}
