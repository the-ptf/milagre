const CARD_KINDS = Object.freeze(["issue", "event", "message", "pr", "link", "file"]);
const CARDS_MAX = 12;
const SOURCES_MAX = 6;

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const line = (value, max) => (typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim().slice(0, max) : null);
const webUrl = (value) => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
};

/** What the Orchestrator's own Chat attached to its answer: an issue, event, message, PR, link or file per card. */
export function normalizeReplyCards(raw) {
  if (!Array.isArray(raw)) return [];
  const cards = [];
  for (const entry of raw) {
    if (!isObject(entry)) continue;
    const title = line(entry.title, 140);
    if (!title) continue;
    const card = { kind: CARD_KINDS.includes(entry.kind) ? entry.kind : "link", title };
    const detail = line(entry.detail, 200);
    const status = line(entry.status, 40);
    const url = webUrl(entry.url);
    if (detail) card.detail = detail;
    if (status) card.status = status;
    if (url) card.url = url;
    cards.push(card);
    if (cards.length === CARDS_MAX) break;
  }
  return cards;
}

/** Where an answer came from: its Markdown links and bare addresses, by address, before the text drops them. */
export function replySources(text) {
  const sources = new Map();
  const add = (url, title) => {
    const href = webUrl(url);
    if (!href || sources.has(href) || sources.size >= SOURCES_MAX) return;
    sources.set(href, { title: line(title, 80) ?? new URL(href).hostname.replace(/^www\./, ""), url: href });
  };
  const body = String(text ?? "");
  for (const match of body.matchAll(/\[([^\]]+)\]\(((?:https?:\/\/)[^)\s]+)\)/g)) add(match[2], match[1]);
  for (const match of body.replace(/\[[^\]]+\]\([^)]*\)/g, "").matchAll(/https?:\/\/[^\s)]*[^\s).,;]/g)) add(match[0], null);
  return [...sources.values()];
}

export function normalizeReplySources(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((entry) => {
      const url = isObject(entry) ? webUrl(entry.url) : null;
      return url ? [{ title: line(entry.title, 80) ?? new URL(url).hostname, url }] : [];
    })
    .slice(0, SOURCES_MAX);
}

export { CARD_KINDS };
