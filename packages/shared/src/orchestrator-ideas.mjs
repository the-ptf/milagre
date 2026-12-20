export const IDEA_STATUSES = Object.freeze(["open", "accepted", "dismissed", "later", "never"]);
export const IDEA_SOURCES = Object.freeze(["follow-up", "scout"]);
export const IDEA_ACTIONS = Object.freeze(["accept", "dismiss", "later", "never", "undo"]);
export const IDEAS_PER_DAY = Object.freeze([3, 5, 10, 20, 30]);
export const IDEA_TOOL = "orchestrator_propose_idea";
export const IDEAS_WAITING_MAX = 30;
export const IDEA_DEFAULTS = Object.freeze({
  ideasFollowUps: false,
  ideasScout: false,
  ideasPerDay: 10,
  ideasQuiet: Object.freeze({ from: 22, to: 8 }),
  ideasNotify: true,
  ideasVoice: true,
});

/** What Angelo says on a call once the owner answers an idea it brought up. */
export const IDEA_SPOKEN = Object.freeze({
  en: Object.freeze({ yes: "On it. I'll tell you in the chat when it's done.", no: "Okay, I'll leave it." }),
  pt: Object.freeze({ yes: "Deixa comigo. Te aviso na conversa quando terminar.", no: "Beleza, deixo pra lá." }),
});

/** The setting that looks for each source's ideas. */
const IDEA_SWITCH = Object.freeze({ "follow-up": "ideasFollowUps", scout: "ideasScout" });

const TEXT_MAX = 1200;
const TITLE_MAX = 120;
const DETAIL_MAX = 80;
const AFTER_MAX = 60;
const BRIEF_MAX = 4000;
const HELD_MAX = 60;
const RECENT_MAX = 300;
const MORNING = 9;

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const line = (value, max) => (typeof value === "string" ? text(value.replace(/\s+/g, " "), max) : null);
const hour = (value) => (Number.isInteger(value) && value >= 0 && value <= 23 ? value : null);
const optionalString = (value) => (typeof value === "string" && value ? value : null);

/** An idea Angelo posted as a message: what it would do, where, and what the owner said to it. */
export function normalizeIdea(raw) {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const title = line(raw.title, TITLE_MAX);
  const brief = text(raw.brief, BRIEF_MAX);
  if (!title || !brief) return null;
  return {
    id: raw.id.slice(0, 64),
    title,
    brief,
    detail: line(raw.detail, DETAIL_MAX),
    after: line(raw.after, AFTER_MAX),
    status: IDEA_STATUSES.includes(raw.status) ? raw.status : "open",
    source: IDEA_SOURCES.includes(raw.source) ? raw.source : "follow-up",
    projectPath: optionalString(raw.projectPath),
    fromTaskId: optionalString(raw.fromTaskId),
    taskId: optionalString(raw.taskId),
    askAt: raw.status === "later" && Number.isFinite(raw.askAt) ? raw.askAt : null,
  };
}

/** An idea waiting to be posted: during quiet hours, or once the day's ideas are used up. */
export function normalizeHeldIdea(raw) {
  if (!isObject(raw)) return null;
  const idea = normalizeIdea({ ...raw, status: "open" });
  const said = text(raw.text, TEXT_MAX);
  if (!idea || !said || !Number.isFinite(raw.showAt)) return null;
  return { ...idea, text: said, showAt: raw.showAt, ...(raw.again === true && { again: true }) };
}

function normalizeRecentIdea(raw) {
  const title = isObject(raw) ? line(raw.title, TITLE_MAX) : null;
  return title && Number.isFinite(raw.at) ? { title, projectPath: optionalString(raw.projectPath), at: raw.at } : null;
}

/** Ideas waiting to be posted, the titles posted lately (the day's count and the ones not to propose again), and the daily scout's Routine. */
export function normalizeOrchestratorIdeas(raw) {
  const held = Array.isArray(raw?.held) ? raw.held.map(normalizeHeldIdea).filter(Boolean) : [];
  const recent = Array.isArray(raw?.recent) ? raw.recent.map(normalizeRecentIdea).filter(Boolean) : [];
  return { held: held.slice(-HELD_MAX), recent: recent.slice(-RECENT_MAX), scoutRoutineId: optionalString(raw?.scoutRoutineId) };
}

export function normalizeIdeaSettings(value) {
  const quiet = value.ideasQuiet;
  const from = hour(quiet?.from);
  const to = hour(quiet?.to);
  return {
    ideasFollowUps: value.ideasFollowUps === true,
    ideasScout: value.ideasScout === true,
    ideasPerDay: IDEAS_PER_DAY.includes(value.ideasPerDay) ? value.ideasPerDay : IDEA_DEFAULTS.ideasPerDay,
    ideasQuiet: quiet === null ? null : from !== null && to !== null && from !== to ? { from, to } : { ...IDEA_DEFAULTS.ideasQuiet },
    ideasNotify: value.ideasNotify !== false,
    ideasVoice: value.ideasVoice !== false,
  };
}

/** The label above an idea: where it came from. */
export function ideaLabel(idea) {
  if (idea.source === "scout") return "Idea · from the morning scout";
  return idea.after ? `Idea · after ${idea.after}` : "Idea";
}

/** Whether `at` falls in the owner's quiet hours, which may run past midnight. */
export function inQuietHours(quiet, at) {
  if (!quiet) return false;
  const now = new Date(at).getHours();
  return quiet.from < quiet.to ? now >= quiet.from && now < quiet.to : now >= quiet.from || now < quiet.to;
}

const atHour = (at, hourOfDay, days = 0) => {
  const date = new Date(at);
  date.setDate(date.getDate() + days);
  date.setHours(hourOfDay, 0, 0, 0);
  return date.getTime();
};

/** When an idea held at `at` may be posted: the end of quiet hours, or now. */
export function ideaShowAt(quiet, at) {
  if (!inQuietHours(quiet, at)) return at;
  const end = atHour(at, quiet.to);
  return end > at ? end : atHour(at, quiet.to, 1);
}

/** When "Ask me tomorrow" asks again: tomorrow once quiet hours end, or at nine. */
export function ideaTomorrow(quiet, at) {
  return atHour(at, quiet ? quiet.to : MORNING, 1);
}

/** Midnight of the day `at` falls in, or of the calendar day `days` later. */
export function startOfDay(at, days = 0) {
  return atHour(at, 0, days);
}

const plain = (value) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const NO = "no|nope|nah|not now|not yet|skip(?: it)?|pass|don'?t|nao|agora nao|claro que nao|deixa(?: pra la)?|pula|esquece";
const YES =
  "yes|yeah|yep|yup|sure|ok|okay|go(?: ahead| for it)?|do it|please do(?: it)?|sounds good|sim|claro(?: que sim)?|pode(?: ser| fazer)?|bora|manda(?: ver)?|faz(?: isso)?|faca|vai|beleza";
const MANNERS = "please|thanks|thank you|por favor|obrigad[oa]|valeu";
const ONLY_NO = new RegExp(`^(?:${NO})(?: (?:${NO}|${MANNERS}))*$`);
const ONLY_YES = new RegExp(`^(?:${YES})(?: (?:${YES}|${MANNERS}))*$`);
const YES_FIRST = new RegExp(`^(?:${YES})(?= )`);
const JOINED = /^(?:but|only|just|and|with|mas|so|apenas|e|com) /;
const DOUBT = /\b(?:not|never|yet|later|tomorrow|wait|hold|nao|nem|nunca|ainda|depois|amanha|espera|calma|\w+n't)\b|\bno$/;

const leadingWords = (said, count) => said.match(new RegExp(`^(?:[^\\p{L}\\p{N}]*[\\p{L}\\p{N}\\p{M}']+){${count}}`, "u"))?.[0].length ?? 0;

/**
 * What a typed reply to an idea decides: Do it or Not now when it says nothing else, or null when the message is about
 * more than that. A reply that quotes the idea may add to a clear yes ("yes, only on desktop"), kept in `rest`.
 */
export function ideaReply(said, { quoted = false } = {}) {
  if (typeof said !== "string" || said.includes("?")) return null;
  const words = plain(said);
  if (ONLY_NO.test(words)) return { action: "dismiss", rest: "" };
  if (ONLY_YES.test(words)) return { action: "accept", rest: "" };
  const yes = quoted && words.match(YES_FIRST);
  if (!yes) return null;
  const after = said.slice(leadingWords(said, yes[0].split(" ").length));
  const added = plain(after);
  if (DOUBT.test(added) || !(/^\s*[,.;:!\u2013\u2014\u2026-]/u.test(after) || JOINED.test(added))) return null;
  return { action: "accept", rest: after.replace(/^[\s,.;:!\u2013\u2014\u2026-]+/u, "").trim() };
}

/** The same idea in the same Project: titles compared without case, accents or punctuation. */
export function sameIdea(a, b) {
  return (a.projectPath ?? null) === (b.projectPath ?? null) && plain(a.title) === plain(b.title);
}

/** Whether the owner still takes ideas from `source`: Angelo is on, and so is the setting that looks for them. */
export function takesIdeas(settings, source) {
  return settings.enabled === true && settings[IDEA_SWITCH[source]] === true;
}
