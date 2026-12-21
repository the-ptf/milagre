import { useEffect, useState } from "react";
import { DONE_DEFAULTS, normalizeDoneSettings, type DoneSettings } from "@milagre/shared/done";
import { isOldMacError } from "./file-mentions.ts";

type Caller = { call<T>(method: string, args?: unknown[]): Promise<T> };

export const readDoneSettings = (client: Caller) => client.call<DoneSettings>("done:settings:read", []).then(normalizeDoneSettings);
export const saveDoneSettings = (client: Caller, patch: Partial<DoneSettings>) =>
  client.call<DoneSettings>("done:settings:save", [patch]).then(normalizeDoneSettings);

/** Hours a Done Chat is kept, by computer; null on one too old to keep Done, nothing until it answers. */
export type DoneHours = Record<string, number | null>;
export const keepsDone = (hours: DoneHours, hostId: string) => hours[hostId] !== null;
export const retentionOf = (hours: DoneHours, hostId: string) => hours[hostId] ?? DONE_DEFAULTS.retentionHours;

export function useDoneRetention(hostIds: string[], clientOf: (hostId: string) => Caller | null, visible: boolean) {
  const [hours, setHours] = useState<DoneHours>({});
  const key = hostIds.join("\n");
  useEffect(() => {
    if (!visible || !key) return;
    let live = true;
    for (const hostId of key.split("\n")) {
      const client = clientOf(hostId);
      if (!client) continue;
      void readDoneSettings(client)
        .then(
          ({ retentionHours }) => retentionHours,
          (failure) => (isOldMacError((failure as Error)?.message ?? "") ? null : undefined),
        )
        .then((read) => live && read !== undefined && setHours((current) => (current[hostId] === read ? current : { ...current, [hostId]: read })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clientOf reads the latest connections; the computers listed and being on screen decide when to read.
  }, [key, visible]);
  return hours;
}
