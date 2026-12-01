const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * `next`, with each entry that reads the same as `previous`'s entry of its key kept as that object, and `previous` itself
 * when nothing changed, so a re-read that changed nothing leaves memoized rows alone.
 */
export function keepEqualEntries<T>(previous: readonly T[] | null | undefined, next: T[], key: (entry: T) => string): T[] {
  if (!previous) return next;
  const known = new Map(previous.map((entry) => [key(entry), entry]));
  let unchanged = previous.length === next.length;
  const kept = next.map((entry, at) => {
    const before = known.get(key(entry));
    const result = before !== undefined && same(before, entry) ? before : entry;
    if (result !== previous[at]) unchanged = false;
    return result;
  });
  return unchanged ? (previous as T[]) : kept;
}

const byId = (entry: { id: string }) => entry.id;

/** A snapshot read again: its unchanged messages, tasks and fields keep their objects, and an unchanged read is `previous`. */
export function keepEqualSnapshot<S extends { messages: { id: string }[]; tasks: { id: string }[] }>(previous: S | null, next: S): S {
  if (!previous) return next;
  const kept = { ...next };
  let unchanged = Object.keys(previous).length === Object.keys(next).length;
  for (const field of Object.keys(next) as (keyof S & string)[]) {
    const before = previous[field];
    const value =
      field === "messages" || field === "tasks"
        ? keepEqualEntries(before as { id: string }[] | undefined, next[field] as { id: string }[], byId)
        : same(before, next[field])
          ? before
          : next[field];
    kept[field] = value as S[typeof field];
    if (value !== before) unchanged = false;
  }
  return unchanged ? previous : kept;
}
