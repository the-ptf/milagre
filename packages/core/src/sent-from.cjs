const PLACES = { phone: "their phone", tablet: "their iPad", computer: "another computer" };
const MAX_CHATS = 1000;

const awayNote = (place) =>
  `<milagre_note>The user sent this from ${place}, not from this computer. They can't open this computer's files, folders, apps or windows, so don't ask them to: show what they need in your reply, an artifact, a design or the Browser panel. If you can use this computer's screen yourself (computer use), do the step and show a screenshot; nobody is using it now.</milagre_note>`;
const BACK_NOTE = "<milagre_note>The user is back at this computer. Ask before taking over its mouse, keyboard or screen with computer use.</milagre_note>";

function sentFromDevice(value) {
  return typeof value === "string" && Object.hasOwn(PLACES, value) ? value : null;
}

// The note on where the user typed goes out when the place changes. A place counts as told once a turn whose
// prompt carries its note starts, so a message that never started, or a queued one, never hides a note; after the
// conversation loses its notes (compaction), the next away message is told again. Doubt errs toward another note.
function createSentFromNotes() {
  const told = new Map();
  const admitted = new Map();
  const lost = new Set();
  const keep = (map, chatId, value) => {
    map.delete(chatId);
    map.set(chatId, value);
    if (map.size > MAX_CHATS) map.delete(map.keys().next().value);
  };
  return {
    message(request, chatId) {
      const { sentFrom, ...message } = request;
      const device = sentFromDevice(sentFrom);
      const note = !chatId
        ? device && awayNote(PLACES[device])
        : device
          ? (told.get(chatId) !== device || lost.has(chatId)) && awayNote(PLACES[device])
          : (told.get(chatId) || admitted.get(chatId)) && BACK_NOTE;
      if (chatId) keep(admitted, chatId, device ?? "");
      const prompt = message.prompt || message.body;
      return note && prompt ? { ...message, prompt: `${prompt}\n\n${note}` } : message;
    },
    sent(chatId, sentFrom) {
      if (!told.has(chatId) && !admitted.has(chatId)) keep(told, chatId, sentFromDevice(sentFrom) ?? "");
    },
    commit(chatId, prompt = "") {
      const place = prompt.includes(BACK_NOTE) ? "" : Object.keys(PLACES).find((device) => prompt.includes(awayNote(PLACES[device])));
      if (place === undefined) return;
      keep(told, chatId, place);
      lost.delete(chatId);
    },
    reset(chatId) {
      if (!told.has(chatId)) return;
      lost.add(chatId);
      if (lost.size > MAX_CHATS) lost.delete(lost.values().next().value);
    },
  };
}

module.exports = { createSentFromNotes, sentFromDevice };
