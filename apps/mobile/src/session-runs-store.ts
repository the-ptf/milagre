import type { Client, ProjectPreview, Runs, RunsReply, Snapshot } from "./client";
import { mergeRunsReply, PendingQuestions } from "./runs-reply.ts";

/**
 * The open Project's streaming turns, kept apart from its snapshot. A streaming turn sends a runs signal up to every
 * 150 ms; putting each read into the snapshot replaced the object every screen reads, re-rendering all of them and
 * re-reading the open Chat's messages. Each update is stamped, and so is each snapshot put on screen (a whole read
 * carries the runs too): whichever is later is what shows, so a turn's end (its saved reply and its run gone, in one
 * snapshot) never shows half-applied.
 */
export class RunsStore {
  private questions = new PendingQuestions();
  private key: string | null = null;
  private runs: Runs | null = null;
  private stamp = 0;
  private clock = 0;
  private stamps = new WeakMap<Snapshot, number>();
  private listeners = new Set<() => void>();
  /** Moves on each change of what any snapshot of this store shows as its runs. */
  version = 0;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private changed() {
    this.version++;
    for (const listener of Array.from(this.listeners)) listener();
  }
  /** Whether `snapshot` is one this store's session put on screen (the Chat beside keeps its own runs in its snapshot). */
  owns(snapshot: Snapshot) {
    return this.stamps.has(snapshot);
  }
  /** A snapshot just put on screen, read whole or from the cache: its runs show until a later runs read. */
  confirm(snapshot: Snapshot, liveHostId?: string) {
    if (liveHostId) this.questions.sync(`${liveHostId}|${snapshot.project.path}`, snapshot.runs);
    this.stamps.set(snapshot, ++this.clock);
    this.changed();
  }
  clear() {
    this.questions = new PendingQuestions();
    this.key = null;
    this.runs = null;
    this.changed();
  }
  /** The runs of `snapshot`, of the Project `key` names ("computer|path"): a later runs read's, else its own. */
  runsFor(key: string, snapshot: Snapshot): Runs {
    return key === this.key && this.runs && this.stamp > (this.stamps.get(snapshot) ?? 0) ? this.runs : snapshot.runs;
  }
  /** Runs read on their own while `snapshot` shows; an answer older (by seq) than what shows now is dropped. */
  update(key: string, snapshot: Snapshot, runs: RunsReply) {
    const current = this.runsFor(key, snapshot);
    const next = mergeRunsReply(current, runs);
    if (next === current) return false;
    this.questions.sync(key, next);
    this.key = key;
    this.runs = next;
    this.stamp = ++this.clock;
    this.changed();
    return true;
  }
}

type ShownProject = {
  latest: { current: Snapshot | null };
  selection: { current: { client: Client; path: string } | null };
  seen: { current: Map<string, Snapshot> };
  listed: { current: Map<string, Snapshot | ProjectPreview> };
  liveKey: { current: string | null };
};
/** Puts runs read on their own into the store, unless another Project shows by now. */
export function showRuns(store: RunsStore, { latest, selection, seen, listed, liveKey }: ShownProject, from: Client, path: string, runs: RunsReply) {
  const shown = latest.current;
  if (selection.current?.client !== from || shown?.project.path !== path) return false;
  const key = `${from.url}|${path}`;
  // A snapshot that landed meanwhile may already hold later runs (the store compares their seq).
  if (store.update(key, shown, runs)) {
    // Reopening the Project, or a list's read of it, starts from these runs, as it did when they were in the snapshot.
    const copy = { ...shown, runs: store.runsFor(key, shown) };
    seen.current.set(key, copy);
    if (liveKey.current === key) listed.current.set(key, copy);
  }
  return true;
}
