import type { PullRequestDetail } from "@milagre/shared/pull-request-review";
import { hostDisk } from "./host-disk";
import type { PullRequestsDisk } from "./pull-requests-store";

const disk = hostDisk("pull-requests-v1");
const DETAILS = 20;
const DETAIL_BYTES = 300 * 1024;

export const pullRequestListDisk: PullRequestsDisk = {
  read: (host, state) => disk.read(host.saved, state),
  write: (host, state, list) => disk.write(host.saved, state, list),
};

type SavedDetail = { key: string; pr: PullRequestDetail; account?: string | null };

export function rememberDetail(saved: SavedDetail[], key: string, pr: PullRequestDetail, account?: string | null): SavedDetail[] | null {
  if (JSON.stringify(pr).length > DETAIL_BYTES) return null;
  return [{ key, pr, ...(account === undefined ? {} : { account }) }, ...saved.filter((entry) => entry.key !== key)].slice(0, DETAILS);
}

export const pullRequestDetailDisk = {
  async read(): Promise<SavedDetail[]> {
    const value = await disk.readFile<unknown>("details");
    return Array.isArray(value) ? (value as SavedDetail[]).filter((entry) => entry && typeof entry.key === "string" && entry.pr).slice(0, DETAILS) : [];
  },
  write: (saved: SavedDetail[]) => disk.writeFile("details", saved),
};
