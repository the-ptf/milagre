import type { AgentRuns } from "./agent-runs.mjs";
import type { AgentQuestion, QuestionAnswers, QuestionRequest } from "./model.ts";

type QuestionSelection = { page: number; picked: QuestionAnswers };
const selections = new Map<string, QuestionSelection>();

export function scopedQuestionKey(scope: string, chatId: string, requestId: string) {
  return `${JSON.stringify(scope)}:${JSON.stringify([chatId, requestId])}`;
}

export function projectQuestionKey(hostId: string, projectPath: string, sessionId: number, requestId: string) {
  return scopedQuestionKey(`${hostId}|${projectPath}`, `${projectPath}#${sessionId}`, requestId);
}

/** A desktop snapshot covers one computer, a phone snapshot one Project on a computer. */
export function clearResolvedQuestionSelections(scope: string, runs: AgentRuns) {
  if (!selections.size) return;
  const prefix = `${JSON.stringify(scope)}:`;
  const stale = new Set([...selections.keys()].filter((key) => key.startsWith(prefix)));
  if (!stale.size) return;
  for (const [chat, run] of Object.entries(runs)) {
    for (const question of run.questions) stale.delete(scopedQuestionKey(scope, chat, question.requestId));
  }
  for (const key of stale) selections.delete(key);
}

export function questionSelection(key: string | undefined) {
  return key ? selections.get(key) : undefined;
}

export function saveQuestionSelection(key: string | undefined, selection: QuestionSelection | null) {
  if (!key) return;
  selections.delete(key);
  if (!selection || (selection.page === 0 && !Object.values(selection.picked).some((labels) => labels.length))) return;
  if (selections.size >= 32) selections.delete(selections.keys().next().value!);
  selections.set(key, selection);
}

export const QUESTION_COMPOSER_COPY = {
  skip: "Skip",
  skipLabel: "Skip the question",
  pickAny: "Pick any that apply.",
  previous: "Previous question",
  next: "Next question",
} as const;

/**
 * Whether a question is answered in the composer: its options sit above the prompt and the prompt is the typed
 * answer. A Milagre secret, a bug report and a masked question keep their own card, since the prompt can't hide text.
 */
export function asksInComposer(request: QuestionRequest): boolean {
  return !request.secretRequest && !request.bugReport && !request.questions.some((question) => question.secret);
}

export function answerPlaceholder(question: Pick<AgentQuestion, "options" | "allowOther">): string {
  if (!question.allowOther) return "Choose an option above";
  return question.options.length ? "Or type your own answer…" : "Type your answer…";
}

export function questionPosition(active: number, count: number): string {
  return `${active + 1} of ${count}`;
}

/** Dictated words go after the typed answer, a space between them. */
export function withDictation(typed: string, words: string): string {
  const said = words.trim();
  if (!said) return typed;
  return typed && !/\s$/.test(typed) ? `${typed} ${said}` : `${typed}${said}`;
}
