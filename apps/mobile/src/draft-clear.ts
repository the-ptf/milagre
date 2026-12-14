export function clearSentDraft(drafts: Record<string, string>, chatId: string, sent: string, always = false) {
  return always || drafts[chatId] === sent ? { ...drafts, [chatId]: "" } : drafts;
}

/** Moves what the composer holds for `from` onto `to`, after what `to` already holds. */
export function carryOver<T>(held: Record<string, T>, from: string, to: string, merge: (into: T | undefined, moved: T | undefined) => T) {
  const next = { ...held, [to]: merge(from === to ? undefined : held[to], held[from]) };
  if (from !== to) delete next[from];
  return next;
}
