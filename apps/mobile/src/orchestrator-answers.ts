import type { BoardItem } from "./orchestrator-board.ts";

/** How long a sent answer keeps its card out of Needs you when its computer never reports the question gone. */
export const ANSWER_HOLD_MS = 15_000;

type Sending = { state: "sending" } | { state: "sent"; at: number };
export type AnswersState = { marks: ReadonlyMap<string, Sending>; errors: ReadonlyMap<string, string> };

/** One ask on one task: a new question on the same task gets a new key, so answering the last one never hides it. */
export const answerKey = (item: Pick<BoardItem, "task" | "ask" | "kind">) => `${item.task.id}:${item.ask ? item.ask.request.requestId : item.kind}`;

const NO_LONGER_WAITING = "This is no longer waiting.";

/** Answers sent from this phone, shared by every surface that lists what needs the owner, until the computer catches up. */
export function createAnswers(now: () => number = Date.now) {
  let state: AnswersState = { marks: new Map(), errors: new Map() };
  const listeners = new Set<() => void>();
  const set = (marks: ReadonlyMap<string, Sending>, errors: ReadonlyMap<string, string>) => {
    state = { marks, errors };
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Takes the card out of Needs you at once and puts it back with the error if sending fails. Resolves to the error, or null. */
    async send(key: string, run: () => Promise<unknown>): Promise<string | null> {
      const errors = new Map(state.errors);
      errors.delete(key);
      set(new Map(state.marks).set(key, { state: "sending" }), errors);
      let failure: string | null = null;
      try {
        if ((await run()) === false) failure = NO_LONGER_WAITING;
      } catch (error) {
        failure = (error as Error)?.message || "Couldn't send your answer.";
      }
      const marks = new Map(state.marks);
      if (failure === null) marks.set(key, { state: "sent", at: now() });
      else marks.delete(key);
      set(marks, failure === null ? state.errors : new Map(state.errors).set(key, failure));
      return failure;
    },
    /** Forgets sent answers the computer no longer lists as waiting, or has held past ANSWER_HOLD_MS. */
    confirm(waiting: ReadonlySet<string>) {
      const at = now();
      const gone = [...state.marks].filter(([key, mark]) => mark.state === "sent" && (!waiting.has(key) || at - mark.at > ANSWER_HOLD_MS));
      if (!gone.length) return;
      const marks = new Map(state.marks);
      for (const [key] of gone) marks.delete(key);
      set(marks, state.errors);
    },
  };
}

export type Answers = ReturnType<typeof createAnswers>;
export const sentAnswers = createAnswers();

/** A card whose answer is on its way leaves Needs you for Running with a spinner, until the computer reports where it went. */
export function withAnswers(items: BoardItem[], { marks }: AnswersState): BoardItem[] {
  if (!marks.size) return items;
  return items.map((item) => {
    const mark = item.column === "needs" ? marks.get(answerKey(item)) : undefined;
    if (!mark) return item;
    return { ...item, column: "running", ask: null, mark: "running", detail: mark.state === "sending" ? "Sending your answer…" : "Answered" };
  });
}

export const waitingKeys = (items: readonly BoardItem[]) => new Set(items.filter((item) => item.column === "needs").map(answerKey));
