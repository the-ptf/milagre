const RECENT_CHARACTERS = 8000;
const RECENT_MESSAGES = 40;
const LINE_CHARACTERS = 800;
const NOTE_CHARACTERS = 4000;
const RELATED_NOTES = 5;
const EARLIER_EXCHANGES = 2;
const OWNER_SOURCE = "Milagre";
const LEARNED_SOURCE = "Conversation";

const STOP = new Set(
  (
    "the and for you your are was were what which who how why when where that this these those with from into about have has had " +
    "can could would should will not but all any our out its it's just then than them they there here also more some very " +
    "que para com uma por dos das nos nas não sim mas como quando onde qual quais isso esse essa este esta ele ela eles elas " +
    "você vocês tem foi ser está são pra pro mais muito também"
  ).split(" "),
);

const wordsOf = (text) =>
  new Set(
    (
      String(text)
        .toLowerCase()
        .match(/[\p{L}\p{N}]{3,}/gu) ?? []
    ).filter((word) => !STOP.has(word)),
  );

/** How much of `query`'s words `text` has, from 0 to 1. */
function overlap(query, text) {
  if (!query.size) return 0;
  const words = text instanceof Set ? text : wordsOf(text);
  let shared = 0;
  for (const word of query) if (words.has(word)) shared += 1;
  return shared / query.size;
}

const spoken = (message) => message.role !== "event" && message.text;
const cancellation = (message) => message.role === "event" && message.kind === "cancelled";
const inThread = (message) => spoken(message) || cancellation(message);
const flat = (text, limit = LINE_CHARACTERS) => text.replace(/\s+/g, " ").slice(0, limit);
const day = (at) => new Date(at).toISOString().slice(0, 10);

const cancelledTitle = (message) => message.text.replace(/^Cancelled /, "");

const IDEA_ANSWER = {
  open: "not answered yet",
  accepted: "they said do it",
  dismissed: "they said not now",
  later: "they said to ask tomorrow",
  never: "they don't want ideas like it",
};

function lineOf(message) {
  if (cancellation(message)) return `(the developer cancelled the task "${flat(cancelledTitle(message), 120)}" before it started)`;
  const photos = message.images ? ` [attached ${message.images === 1 ? "1 photo" : `${message.images} photos`}]` : "";
  const videos = message.videos?.length ? ` [attached ${message.videos.length === 1 ? "1 video" : `${message.videos.length} videos`}]` : "";
  const idea = message.idea ? `(your idea "${flat(message.idea.title, 120)}", ${IDEA_ANSWER[message.idea.status]}) ` : "";
  return `${message.role === "user" ? "developer" : "you"}: ${idea}${flat(message.text)}${photos}${videos}`;
}

/**
 * The newest messages that fit the character budget, oldest first: the conversation as the router reads it. A
 * cancellation stays in it, since the task it cancelled is gone from the task list and what comes next often revises it.
 */
function recentMessages(messages) {
  const kept = [];
  let used = 0;
  for (const message of messages.filter(inThread).toReversed()) {
    const size = Math.min(message.text.length, LINE_CHARACTERS);
    if (kept.length >= RECENT_MESSAGES || (kept.length && used + size > RECENT_CHARACTERS)) break;
    kept.push(message);
    used += size;
  }
  return kept.toReversed();
}

const conversationLines = (messages) => recentMessages(messages).map(lineOf);

const CANCELLED_TASKS = 3;

/**
 * The tasks the developer cancelled before they started, among the recent messages, newest last: what each was asked
 * as and briefed as, so a message that revises one ("be more generic") starts it again with the change.
 */
function cancelledLines(messages) {
  const recent = new Set(recentMessages(messages).map((message) => message.id));
  return messages
    .filter((message) => cancellation(message) && recent.has(message.id) && message.taskId)
    .slice(-CANCELLED_TASKS)
    .map((event) => {
      const asked = messages.find((message) => message.role === "user" && message.taskId === event.taskId && message.text);
      const brief = messages.find((message) => message.role === "bot" && message.taskId === event.taskId && message.brief)?.brief;
      return [
        flat(cancelledTitle(event), 120),
        asked ? `asked: ${flat(asked.text, 400)}` : null,
        brief?.summary ? `briefed: ${flat(brief.summary, 400)}` : null,
      ]
        .filter(Boolean)
        .join(" | ");
    });
}

/**
 * Exchanges older than the recent window that the new message asks about again: the developer's message most like it,
 * with what was answered, so coming back to a question finds its answer instead of starting over. Nothing when the
 * window already has a message like it.
 */
function earlierLines(messages, text) {
  const query = wordsOf(text);
  if (query.size < 2) return [];
  const said = messages.filter(spoken);
  const window = recentMessages(said);
  if (window.some((message) => message.role === "user" && overlap(query, message.text) >= 0.5)) return [];
  const recent = new Set(window.map((message) => message.id));
  const older = said.filter((message) => !recent.has(message.id));
  return older
    .filter((message) => message.role === "user")
    .map((message) => ({ message, score: overlap(query, message.text) }))
    .filter(({ score }) => score >= 0.5)
    .toSorted((a, b) => b.score - a.score || b.message.at - a.message.at)
    .slice(0, EARLIER_EXCHANGES)
    .toSorted((a, b) => a.message.at - b.message.at)
    .flatMap(({ message }) => {
      const answer = older.find((reply) => reply.role === "bot" && reply.answers === message.id) ?? older.find((reply) => reply.at > message.at);
      return [`${day(message.at)} ${lineOf(message)}`, ...(answer?.role === "bot" ? [`${day(answer.at)} ${lineOf(answer)}`] : [])];
    });
}

const notePriority = (note) => (note.source === OWNER_SOURCE ? 0 : note.source === LEARNED_SOURCE ? 1 : 2);

/**
 * The notes the router always reads, the way OpenBot keeps memories: the owner's own first, then what it learned, then
 * imported ones, newest first within each, until the budget is full. The rest stay searchable: the ones this message is
 * about join them, and the assistant Chat finds any of them with `orchestrator_recall`.
 */
function notesFor(notes, text, label = (note) => note.text) {
  const enabled = notes.filter((note) => note.enabled);
  const ordered = enabled.toSorted((a, b) => notePriority(a) - notePriority(b) || (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const essential = new Set();
  let used = 0;
  for (const note of ordered) {
    if (used + note.text.length > NOTE_CHARACTERS) break;
    essential.add(note);
    used += note.text.length;
  }
  const query = wordsOf(text);
  const related = new Set(
    ordered
      .filter((note) => !essential.has(note))
      .map((note) => ({ note, score: overlap(query, note.text) }))
      .filter(({ score }) => score > 0)
      .toSorted((a, b) => b.score - a.score)
      .slice(0, RELATED_NOTES)
      .map(({ note }) => note),
  );
  return enabled.filter((note) => essential.has(note) || related.has(note)).map(label);
}

/** What the assistant Chat's recall tool finds: kept messages and notes sharing the query's words, best first. */
function recall({ messages, notes }, query, limit = 8) {
  const words = wordsOf(query);
  const found = [
    ...messages.filter(spoken).map((message) => ({ at: message.at, line: `${day(message.at)} ${lineOf(message)}`, text: message.text })),
    ...notes.filter((note) => note.enabled).map((note) => ({ at: note.createdAt ?? 0, line: `note: ${flat(note.text)}`, text: note.text })),
  ]
    .map((entry) => ({ ...entry, score: overlap(words, entry.text) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score || b.at - a.at)
    .slice(0, limit);
  return found.map((entry) => entry.line);
}

module.exports = { cancelledLines, conversationLines, earlierLines, notesFor, recall, wordsOf };
