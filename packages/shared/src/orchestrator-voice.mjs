/** The Orchestrator's voices on a call, Kokoro's best per language; the first of each is the default. */
export const CALL_VOICES = Object.freeze({
  en: Object.freeze([
    { id: "af_heart", name: "Heart", description: "American, warm" },
    { id: "af_bella", name: "Bella", description: "American, bright" },
    { id: "af_nicole", name: "Nicole", description: "American, soft" },
    { id: "am_michael", name: "Michael", description: "American, calm" },
    { id: "am_fenrir", name: "Fenrir", description: "American, deep" },
    { id: "bf_emma", name: "Emma", description: "British" },
  ]),
  pt: Object.freeze([
    { id: "pf_dora", name: "Dora", description: "Brazilian" },
    { id: "pm_alex", name: "Alex", description: "Brazilian" },
    { id: "pm_santa", name: "Santa", description: "Brazilian, deep" },
  ]),
});

/** The one language a call is held in: what you speak, what it answers and how it sounds. */
export const CALL_LANGUAGES = Object.freeze([
  { value: "en", label: "English", whisper: "en", reply: "English" },
  {
    value: "pt",
    label: "Português",
    whisper: "pt",
    reply:
      'Brazilian Portuguese only: describe each task in your own Portuguese words instead of reading its English title ("Remove orchestrator sidebar border" becomes "tirar a borda da barra lateral do orquestrador"), say statuses in Portuguese too ("status unknown" is "sem status", "finished its turn" is "terminou"), and keep only single developer words like git, commit, PR, build, deploy or branch in English',
  },
]);

export function normalizeCallLanguage(raw) {
  return CALL_LANGUAGES.some((language) => language.value === raw) ? raw : "en";
}

/** How fast the voice talks, 1 being Kokoro's natural pace. */
export const CALL_SPEEDS = Object.freeze([0.8, 0.9, 1, 1.1, 1.25, 1.5]);

export function normalizeCallSpeed(raw) {
  return CALL_SPEEDS.includes(raw) ? raw : 1;
}

/** OpenAI Realtime models a call can talk through instead of Whisper, Angelo's router and Kokoro; the first is the default. */
export const REALTIME_MODELS = Object.freeze([
  { id: "gpt-realtime-2.1-mini", name: "GPT Realtime 2.1 mini", description: "Fastest, about a second to answer" },
  { id: "gpt-realtime-2.1", name: "GPT Realtime 2.1", description: "Smarter, a little slower" },
]);

export function normalizeRealtimeModel(raw) {
  return REALTIME_MODELS.some((model) => model.id === raw) ? raw : REALTIME_MODELS[0].id;
}

/** The secret on the host that holds the OpenAI API key realtime calls use; it never leaves that computer. */
export const REALTIME_KEY_SECRET = "REALTIME_VOICE_KEY";

/** Settings copy for realtime voice, the same on desktop and phone. */
export const REALTIME_COPY = Object.freeze({
  description: "Calls talk through an OpenAI realtime model and answer in about a second. Your voice and the board go to OpenAI.",
  model: "Model",
  key: "OpenAI API key",
  keyDescription: "Kept in your computer's secrets, never sent to your phone",
  keyMissing: "Not saved",
  keyPlaceholder: "sk-…",
  save: "Save key",
});

/** How the saved key shows in Settings: its last four characters, or that none is saved. */
export function realtimeKeyStatus(secrets) {
  const saved = Array.isArray(secrets) ? secrets.find((secret) => secret?.name === REALTIME_KEY_SECRET) : null;
  if (!saved) return REALTIME_COPY.keyMissing;
  return saved.hint ? `Saved, ends in ${saved.hint}` : "Saved";
}

/** The `secrets:set` input that saves the key, keeping the reach and use rules the secret already has. */
export function realtimeKeyInput(value, existing) {
  const input = { name: REALTIME_KEY_SECRET, value: String(value).trim() };
  if (!existing) return { ...input, projects: "all", note: "OpenAI key for Angelo's realtime voice calls" };
  const { projects, delivery, askEachUse, unattended, note } = existing;
  return { ...input, projects, delivery, askEachUse, unattended, note };
}

export const VOICE_DEFAULTS = Object.freeze({ en: CALL_VOICES.en[0].id, pt: CALL_VOICES.pt[0].id });

/** The saved voices, each one Kokoro has for its language, or the default. */
export function normalizeCallVoices(raw) {
  const pick = (language) => (CALL_VOICES[language].some((voice) => voice.id === raw?.[language]) ? raw[language] : VOICE_DEFAULTS[language]);
  return { en: pick("en"), pt: pick("pt") };
}

const PORTUGUESE =
  /(?<!\p{L})(você|voce|não|nao|está|esta|são|isso|essa|esse|também|tarefa|tarefas|agora|aqui|para|com|uma|que|mas|pode|quer|tudo|bem|olá|oi|sim)(?!\p{L})|ção|ções|[ãõç]/giu;
const ENGLISH = /(?<!\p{L})(the|you|are|is|and|with|this|that|what|your|it's|there|have|can|for|not|now|here|all|done)(?!\p{L})/giu;

/** Whether a reply reads as Portuguese ("pt") or English ("en"), by its common words. */
export function spokenLanguage(text) {
  const count = (pattern) => (String(text).match(pattern) ?? []).length;
  return count(PORTUGUESE) > count(ENGLISH) ? "pt" : "en";
}

/** Developer words a Brazilian says in English, so a Portuguese sentence doesn't read "git" as "jiti". */
const TERMS = new Set(
  (
    "git github gitlab commit commits push pull request requests merge merged branch branches main master rebase checkout deploy deployed build builds bug bugs " +
    "feature features app apps login logout review reviews issue issues chat chats worktree worktrees claude codex grok kiro opencode orchestrator " +
    "ok online offline mobile desktop web email link links cache layout beta release releases design designs frontend backend api apis " +
    "dark mode light settings task tasks prompt prompts token tokens update updates script scripts server servers test tests framework " +
    "react expo electron node npm typescript javascript swift android iphone ipad mac macbook linear slack discord figma vercel supabase"
  ).split(" "),
);

export function englishTerm(word) {
  return TERMS.has(
    String(word)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, ""),
  );
}

/** How long a call lasted, from its first to its last message, as "m:ss". */
export function callLength(messages) {
  const seconds = Math.max(1, Math.round(((messages.at(-1)?.at ?? 0) - (messages[0]?.at ?? 0)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const FIRST_CLAUSE = /^[\s\S]{20,}?(?:[,;:](?=\s)|[—–](?=\S)|\s[—–](?=\s))/;
const SPOKEN_MAX = 600;
const SPOKEN_KEPT = 350;
const REST_IN_CHAT = { en: "The rest is in the chat.", pt: "O resto está na conversa." };

/**
 * What of a reply still being written can be spoken: its finished sentences, or, before the first one ends, its first
 * clause once that is 20 characters long (`FIRST_CLAUSE`), so the voice starts on a few words instead of a whole sentence.
 */
export function speakableDraft(text, closed = false) {
  if (closed) return text.trimEnd();
  const sentences = /^[\s\S]*[.!?…](?=\s)/.exec(text)?.[0];
  if (sentences) return sentences;
  return FIRST_CLAUSE.exec(text)?.[0] ?? "";
}

/** A long answer as a call says it: its first sentences, then that the rest is in the chat, which shows all of it. */
export function spokenAnswer(text) {
  if (text.length <= SPOKEN_MAX) return text;
  const kept = [];
  for (const sentence of speechSentences(text)) {
    if (kept.length && [...kept, sentence].join(" ").length > SPOKEN_KEPT) break;
    kept.push(sentence);
  }
  return `${kept.join(" ")} ${REST_IN_CHAT[spokenLanguage(text)]}`;
}

/** The part of a final reply not yet spoken from its draft: the tail when it grew, else the sentences the draft lacked. */
export function unsaid(reply, spoken) {
  if (!spoken) return reply;
  if (reply.startsWith(spoken)) return reply.slice(spoken.length);
  const said = new Set(speechSentences(spoken));
  return speechSentences(reply)
    .filter((sentence) => !said.has(sentence))
    .join(" ");
}

/** A reply cut into sentences, spoken one at a time: the host and both apps cut it the same way. */
export const speechSentences = (text) =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+(?=[\p{Lu}0-9"'])/u)
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);
