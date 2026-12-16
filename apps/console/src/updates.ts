import type { ReleaseRow } from "@hot-updater/plugin-core";

export interface Update {
  id: string;
  revision: number;
  platform: "ios" | "android";
  title: string;
  branch: string | null;
  commit: string | null;
  label: number | null;
  nativeVersion: string;
  enabled: boolean;
  live: boolean;
  createdAt: number;
}

export interface UpdateCore {
  listReleases(input: { order: "desc"; limit: number; filter: { kind: "all" } }): Promise<ReleaseRow[]>;
  updateReleasePolicy(input: { releaseId: string; expectedRevision?: number; patch: { enabled: boolean } }): Promise<unknown>;
}

const SOURCE = /\s*\((\S+) ([0-9a-f]{7,40})\)$/;

export function toUpdates(rows: ReleaseRow[]): Update[] {
  const live = new Set<string>();
  return rows.map((row) => {
    const message = row.message ?? "";
    const source = SOURCE.exec(message);
    const isLive = row.enabled && !live.has(row.scope_key);
    if (isLive) live.add(row.scope_key);
    return {
      id: row.id,
      revision: row.revision,
      platform: row.platform,
      title: message.replace(SOURCE, "") || "Update without a message",
      branch: source?.[1] ?? null,
      commit: source?.[2] ?? null,
      label: row.label ?? null,
      nativeVersion: row.fingerprint_hash?.slice(0, 8) ?? row.target_app_version ?? "",
      enabled: row.enabled,
      live: isLive,
      createdAt: row.created_at_ms,
    };
  });
}

export function updates(core: UpdateCore) {
  return {
    list: async () => toUpdates(await core.listReleases({ order: "desc", limit: 50, filter: { kind: "all" } })),
    turn: async (id: string, enabled: boolean, revision: number) => {
      await core.updateReleasePolicy({ releaseId: id, expectedRevision: revision, patch: { enabled } });
    },
  };
}
export type Updates = ReturnType<typeof updates>;
