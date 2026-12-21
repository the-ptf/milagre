import { useMemo, useState } from "react";
import type { DoneMark } from "./navigation-build";
import { sharedValue } from "./shared-value.ts";

const HOLD_MS = 15_000;
const marks = sharedValue<ReadonlyMap<string, DoneMark>>(new Map());
const useMarks = marks.useValue;

/** A Chat settled from inside it shows as Done in the list at once, before the host's next state arrives. */
export function markSettled(hostId: string, projectPath: string, chatId: number, doneAt: number | null) {
  const key = `${hostId}|${projectPath}#${chatId}`;
  const mark = { doneAt };
  marks.set(new Map(marks.get()).set(key, mark));
  setTimeout(() => {
    if (marks.get().get(key) !== mark) return;
    const next = new Map(marks.get());
    next.delete(key);
    marks.set(next);
  }, HOLD_MS);
}

/** The list's own Done marks, with the ones settled from inside a Chat layered under them. */
export function useDoneMarks() {
  const [own, setOwn] = useState<ReadonlyMap<string, DoneMark>>(() => new Map());
  const settled = useMarks();
  const merged = useMemo(() => (settled.size ? new Map([...settled, ...own]) : own), [settled, own]);
  return [merged, setOwn] as const;
}
