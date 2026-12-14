const PLACES = { phone: "their phone", tablet: "their iPad", computer: "another computer" };
const MAX_CHATS = 1000;

const awayNote = (place) =>
  `<milagre_note>The user sent this from ${place}, not from this computer. They can't open this computer's files, folders, apps or windows, so don't ask them to: show what they need in your reply, an artifact, a design or the Browser panel. If you can use this computer's screen yourself (computer use), do the step and show a screenshot; nobody is using it now.</milagre_note>`;
const BACK_NOTE = "<milagre_note>The user is back at this computer. Ask before taking over its mouse, keyboard or screen with computer use.</milagre_note>";

function sentFromDevice(value) {
  return typeof value === "string" && Object.hasOwn(PLACES, value) ? value : null;
}

// The note on where the user typed goes out when the place changes. A place counts as told once a turn carrying
// it starts; after the conversation loses its notes (compaction), the next away message is told again.
function createSentFromNotes() {
  const places = new Map();
  const pending = new Map();
  const lost = new Set();
  const trim = (map) => map.size > MAX_CHATS && map.delete(map.keys().next().value);
  return {
    message(request, chatId) {
      const { sentFrom, ...message } = request;
      const device = sentFromDevice(sentFrom);
      const before = chatId ? places.get(chatId) : undefined;
      const note = device ? (before === device && !lost.has(chatId) ? null : awayNote(PLACES[device])) : before ? BACK_NOTE : null;
      if (chatId) pending.set(chatId, device ?? "");
      trim(pending);
      const prompt = message.prompt || message.body;
      return note && prompt ? { ...message, prompt: `${prompt}\n\n${note}` } : message;
    },
    sent(chatId, sentFrom) {
      if (places.has(chatId) || pending.has(chatId)) return;
      places.set(chatId, sentFromDevice(sentFrom) ?? "");
      trim(places);
    },
    commit(chatId) {
      if (!pending.has(chatId)) return;
      places.delete(chatId);
      places.set(chatId, pending.get(chatId));
      pending.delete(chatId);
      lost.delete(chatId);
      trim(places);
    },
    reset(chatId) {
      if (!places.has(chatId)) return;
      lost.add(chatId);
      if (lost.size > MAX_CHATS) lost.delete(lost.values().next().value);
    },
  };
}

module.exports = { createSentFromNotes, sentFromDevice };
