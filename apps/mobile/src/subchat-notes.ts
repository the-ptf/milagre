import { isSubchatWake, subchatNote, suggestionOutcomes, type SubchatSuggestionContext, type SubchatWaitingContext } from "@milagre/shared/subchat-escalation";

type Noted = { id: number | string; context?: unknown };

export function subchatNotes(messages: readonly Noted[], requestPending: boolean) {
  const outcomes = suggestionOutcomes(messages);
  const silent = new Set<Noted["id"]>();
  const suggested = new Set<string>();
  let waiting: SubchatWaitingContext | null = null;
  let waitingId: Noted["id"] | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (isSubchatWake(message)) {
      silent.add(message.id);
      continue;
    }
    const note = subchatNote(message);
    if (!note) continue;
    if (note.kind === "subchat-suggestion") suggested.add(note.requestId);
    else if (note.kind === "subchat-escalation" && suggested.has(note.requestId)) silent.add(message.id);
    else if (note.kind === "subchat-suggestion-outcome") silent.add(message.id);
    else if (note.kind === "subchat-waiting" && waitingId === undefined) {
      waitingId = message.id;
      waiting = note;
    }
  }
  if (requestPending && waitingId !== undefined) silent.add(waitingId);
  return { outcomes, silent, waiting: requestPending ? waiting : null };
}

export function suggestionArguments(note: SubchatSuggestionContext) {
  return { chatId: note.from, requestId: note.requestId, answers: note.answers, summary: `${note.question}: ${note.answerLabel}`, suggestionId: note.id };
}
