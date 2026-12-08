import { Directory, File, Paths } from "expo-file-system";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { PullRequestList, PullRequestListState } from "@milagre/shared/pull-request-list";
import type { PullRequestDetail } from "@milagre/shared/pull-request-review";
import type { SavedHost } from "./hosts-store";
import type { PullRequestsDisk } from "./pull-requests-store";

const directory = new Directory(Paths.document, "pull-requests-v1");
const DETAILS = 20;
const DETAIL_BYTES = 300 * 1024;
const demo = () => process.env.EXPO_PUBLIC_DEMO === "1";

async function put(name: string, text: string) {
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, `${name}.json`);
  const temp = new File(directory, `${name}.tmp`);
  temp.create({ overwrite: true });
  await temp.write(text);
  await temp.move(file, { overwrite: true });
}

const keys = new WeakMap<SavedHost, Promise<string>>();
function keyFor(host: SavedHost) {
  let key = keys.get(host);
  if (!key) {
    key = digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([host.id, host.token, host.relay?.key, host.access?.id, host.access?.secret]));
    keys.set(host, key);
  }
  return key;
}

const pending = new Map<string, Promise<void>>();
function queue(id: string, work: () => Promise<void>) {
  const next = (pending.get(id) ?? Promise.resolve()).then(work).catch(() => {});
  pending.set(id, next);
  void next.then(() => {
    if (pending.get(id) === next) pending.delete(id);
  });
}

export const pullRequestListDisk: PullRequestsDisk = {
  async read(host, state: PullRequestListState) {
    const saved = host.saved;
    if (!saved?.token || demo()) return null;
    try {
      const key = await keyFor(saved);
      const file = new File(directory, `${key}-${state}.json`);
      if (!file.exists) return null;
      const record = JSON.parse(await file.text()) as { key: string; value: PullRequestList };
      return record.key === key ? record.value : null;
    } catch {
      return null;
    }
  },
  write(host, state, list) {
    const saved = host.saved;
    if (!saved?.token || demo()) return;
    queue(`${saved.id}|${state}`, async () => {
      const key = await keyFor(saved);
      await put(`${key}-${state}`, JSON.stringify({ key, value: list }));
    });
  },
};

type SavedDetail = { key: string; pr: PullRequestDetail; account?: string | null };

export function rememberDetail(saved: SavedDetail[], key: string, pr: PullRequestDetail, account?: string | null): SavedDetail[] | null {
  if (JSON.stringify(pr).length > DETAIL_BYTES) return null;
  return [{ key, pr, ...(account === undefined ? {} : { account }) }, ...saved.filter((entry) => entry.key !== key)].slice(0, DETAILS);
}

export const pullRequestDetailDisk = {
  async read(): Promise<SavedDetail[]> {
    if (demo()) return [];
    try {
      const file = new File(directory, "details.json");
      if (!file.exists) return [];
      const value = JSON.parse(await file.text()) as unknown;
      return Array.isArray(value) ? (value as SavedDetail[]).filter((entry) => entry && typeof entry.key === "string" && entry.pr).slice(0, DETAILS) : [];
    } catch {
      return [];
    }
  },
  write(saved: SavedDetail[]) {
    if (demo()) return;
    queue("details", () => put("details", JSON.stringify(saved)));
  },
};
