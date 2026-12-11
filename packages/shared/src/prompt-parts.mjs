import { promptSkillParts, prosePrompt } from "./prompt-skills.mjs";
import { providerName } from "./providers.mjs";

const passageText = (passage) => passage.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");

/** A passage as a Markdown blockquote: `> ` on each line, a bare `>` on blank ones. Empty when it has no text. */
export function quoteMarkdown(passage) {
  const lines = passageText(passage).split("\n");
  if (!lines.some((line) => line.trim())) return "";
  return lines.map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
}

let quoteCount = 0;
/** A quote chip for the composer, or null when the passage has no text. */
export function composerQuote(passage, source) {
  const text = passageText(passage);
  if (!text.trim()) return null;
  return { id: `quote-${++quoteCount}`, text, ...(source ? { source } : {}) };
}

export function quoteSource(from, provider) {
  return from === "user" ? "Your message" : `${providerName(provider)} reply`;
}

export function formatQuoteMention(index) {
  return `[Quote #${index}]`;
}

export function quoteLabel(index) {
  return `Quote #${index}`;
}

/** The draft with `[Quote #N]` tokens for `count` quotes added after the `existing` ones, each on a new line ready for its comment. */
export function appendQuoteMentions(draft, existing, count) {
  if (count < 1) return draft;
  const tokens = Array.from({ length: count }, (_, index) => formatQuoteMention(existing + index + 1)).join(" ");
  const kept = draft.trimEnd();
  return `${
    kept
      ? `${kept}
`
      : ""
  }${tokens} `;
}

/**
 * The message a composer sends: each `[Quote #N]` in prose becomes `quotes[N - 1]` as its own blockquote paragraph at
 * that spot, so the text after it reads as the comment on it. A quote no token names stays out: its chip was deleted, and
 * the composer keeps the passage only so an undo that brings the token back brings it back too.
 */
export function quotedMessage(quotes, text) {
  const blocks = quotes.map((quote) => quoteMarkdown(typeof quote === "string" ? quote : quote.text));
  const tokens = quoteTokens(text, blocks.length);
  const pieces = [];
  let end = 0;
  for (const token of tokens) {
    pieces.push({ text: text.slice(end, token.start) });
    if (blocks[token.index - 1]) pieces.push({ block: blocks[token.index - 1] });
    end = token.end;
  }
  pieces.push({ text: text.slice(end) });
  if (!pieces.some((piece) => piece.block)) return text;
  let message = "";
  let afterBlock = false;
  for (const piece of pieces) {
    if (piece.block) {
      message = message.trimEnd();
      message += `${message ? "\n\n" : ""}${piece.block}\n\n`;
      afterBlock = true;
      continue;
    }
    const typed = afterBlock ? piece.text.replace(/^\s+/, "") : piece.text;
    if (typed) afterBlock = false;
    message += typed;
  }
  return afterBlock ? message.trimEnd() : message;
}

const QUOTE_LINE = /^ {0,3}> ?(.*)$/;
const FENCE = /^ {0,3}(```|~~~)/;
const edgeBlankLines = (text) => text.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "");

/**
 * A message read as its blockquote paragraphs and the text between them, the inverse of `quotedMessage`. A paragraph is
 * a quote when every line of it starts with `>` and it has text; one inside a code fence never is. A message without
 * quotes comes back as one text segment, whole.
 */
export function quoteSegments(body) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const segments = [];
  let text = [];
  let fenced = false;
  const flush = () => {
    const joined = edgeBlankLines(text.join("\n"));
    if (joined.trim()) segments.push({ kind: "text", text: joined });
    text = [];
  };
  for (let index = 0; index < lines.length;) {
    let end = index + 1;
    if (lines[index].trim()) while (end < lines.length && lines[end].trim()) end++;
    const paragraph = lines.slice(index, end);
    const quoted = fenced ? [] : paragraph.map((line) => QUOTE_LINE.exec(line));
    if (quoted.length && quoted.every(Boolean) && quoted.some((match) => match[1].trim())) {
      flush();
      segments.push({
        kind: "quote",
        text: passageText(quoted.map((match) => match[1]).join("\n")),
      });
    } else {
      for (const line of paragraph) if (FENCE.test(line)) fenced = !fenced;
      text.push(...paragraph);
    }
    index = end;
  }
  if (!segments.length) return [{ kind: "text", text: body }];
  flush();
  return segments;
}

/** A sent message back as a composer draft: its quotes as `[Quote #N]` tokens in `text`, their passages in `quotes`. */
export function quotedDraft(body) {
  const quotes = [];
  let text = "";
  let previous = null;
  for (const segment of quoteSegments(body)) {
    const piece = segment.kind === "quote" ? formatQuoteMention(quotes.push(segment.text)) : segment.text;
    text += previous === null ? piece : previous === "quote" && segment.kind === "text" ? ` ${piece}` : `\n${piece}`;
    previous = segment.kind;
  }
  return { quotes, text };
}

export function quoteKeys(quotes) {
  const seen = new Map();
  return quotes.map((text) => {
    const count = (seen.get(text) ?? 0) + 1;
    seen.set(text, count);
    return { key: `${count}:${text}`, text };
  });
}

/**
 * A message's leading blockquotes and the rest, the inverse of `quotedMessage`. A blank line ends a quote; the first
 * line that isn't one ends them all. A body without leading quotes (or with an empty one) comes back whole.
 */
export function splitQuotes(body) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const quotes = [];
  let current = null;
  let index = 0;
  for (; index < lines.length; index++) {
    const match = /^ {0,3}> ?(.*)$/.exec(lines[index]);
    if (match) {
      (current ??= []).push(match[1]);
      continue;
    }
    if (lines[index].trim() || (!current && !quotes.length)) break;
    if (current) quotes.push(current.join("\n"));
    current = null;
  }
  if (current) quotes.push(current.join("\n"));
  if (!quotes.length || quotes.some((quote) => !quote.trim())) return { quotes: [], text: body };
  return { quotes: quotes.map(passageText), text: lines.slice(index).join("\n") };
}

const TRAILING_PUNCTUATION = /[.,!?;:)\]}]+$/;
const IMAGE_TOKEN = /\[Image #([1-9]\d*)\]/g;
const QUOTE_TOKEN = /\[Quote #([1-9]\d*)\]/g;
const PARADISE_FILE_NAME = /^paradise[.,!?;:)\]}]*$/i;

/** `@path`, or `@"path"` for paths with whitespace, quotes or reserved names. */
export function formatFileMention(path) {
  return /[\s"]/.test(path) || /^chat:[1-9]\d*[.,!?;:)\]}]*$/.test(path) || /^(computer|project):/.test(path) || PARADISE_FILE_NAME.test(path)
    ? `@"${path}"`
    : `@${path}`;
}

export const ORCHESTRATOR_MENTION = "@Angelo";
export const BROWSER_MENTION = "@Browser";
export const PARADISE_MENTION = "@paradise";
export const PARADISE_NAME = "Paradise";

export function matchesParadiseMention(query) {
  const needle = query.trim().toLowerCase();
  return PARADISE_MENTION.slice(1).startsWith(needle);
}

const namesMention = (prompt, name) => new RegExp(`(^|\\s)@${name}(?=$|\\s|[.,!?;:)\\]}])`, "i").test(prosePrompt(prompt));

/** Where the prompt's prose calls Angelo with `@Angelo` or `@Orchestrator` (any case), outside code. */
export function orchestratorMentionTokens(prompt) {
  return Array.from(prosePrompt(prompt).matchAll(/(^|\s)@(angelo|orchestrator)(?=$|\s|[.,!?;:)\]}])/gi), (match) => {
    const start = match.index + match[1].length;
    return { start, end: start + 1 + match[2].length };
  });
}

/** Whether the prompt's prose calls the Orchestrator with `@Orchestrator` (any case), outside code and quotes. */
export function mentionsOrchestrator(prompt) {
  return orchestratorMentionTokens(prompt).length > 0;
}

/** Whether the prompt's prose asks for Milagre's Browser panel with `@Browser` (any case), outside code and quotes. */
export function mentionsBrowser(prompt) {
  return namesMention(prompt, "browser");
}

export function mentionsParadise(prompt) {
  const { text } = splitQuotes(prompt);
  const prose = prosePrompt(text).replace(/(^|\s)@"[^"\n]+"/g, "$1");
  return /(^|\s)@paradise(?=$|\s|[.,!?;:)\]}]+(?=$|\s))/i.test(prose);
}

export function formatChatMention(id) {
  return `@chat:${id}`;
}

/** Chat references in prose, with complete tokens only (never code or file paths). */
export function chatMentionTokens(prompt) {
  const tokens = [];
  const prose = prosePrompt(prompt);
  const quoted = Array.from(prose.matchAll(/(^|\s)@"[^"\n]+"/g), (match) => ({ start: match.index, end: match.index + match[0].length }));
  for (const match of prose.matchAll(/(^|\s)@chat:([1-9]\d*)(?=$|\s|[.,!?;:)\]}]+(?=$|\s))/g)) {
    if (quoted.some((span) => match.index >= span.start && match.index < span.end)) continue;
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id)) continue;
    const start = match.index + match[1].length;
    tokens.push({ id, start, end: start + formatChatMention(id).length });
  }
  return tokens;
}

function formatNamedMention(prefix, name) {
  const clean = String(name).replace(/["\n]/g, "").trim();
  return /\s/.test(clean) ? `@${prefix}:"${clean}"` : `@${prefix}:${clean}`;
}

function namedMentionTokens(prompt, prefix) {
  const tokens = [];
  const prose = prosePrompt(prompt);
  for (const match of prose.matchAll(new RegExp(`(^|\\s)@${prefix}:(?:"([^"\\n]+)"|([^\\s"]+))`, "g"))) {
    const start = match.index + match[1].length;
    if (match[2] !== undefined) {
      const name = match[2].trim();
      if (name) tokens.push({ name, start, end: match.index + match[0].length });
      continue;
    }
    const name = match[3].replace(TRAILING_PUNCTUATION, "");
    if (name) tokens.push({ name, start, end: start + prefix.length + 2 + name.length });
  }
  return tokens;
}

/** A reference to a computer by its name: `@computer:Santo`, or `@computer:"Victor's MacBook"` when it has a space. */
export const formatComputerMention = (name) => formatNamedMention("computer", name);

/** Computer references in prose, complete tokens only (never code). Names keep the case they were written in. */
export const computerMentionTokens = (prompt) => namedMentionTokens(prompt, "computer");

/** A reference to a Project for Angelo, by its path so two Projects with one name stay apart; quoted when it has a space. */
export const formatProjectMention = (path) => formatNamedMention("project", path);

/** What a Project mention reads as: the folder of a path, or a typed name as written. */
export const projectMentionLabel = (name) => name.split("/").findLast(Boolean) ?? name;

/** Project references in prose, complete tokens only (never code). */
export const projectMentionTokens = (prompt) => namedMentionTokens(prompt, "project");

export function formatImageMention(index) {
  return `[Image #${index}]`;
}

export function onlyImageMentions(prompt, images) {
  if (!images || !prompt.trim()) return false;
  return !prompt.replace(IMAGE_TOKEN, (token, index) => (hasImage(images, Number(index)) ? "" : token)).trim();
}

/**
 * A Chat's name from the first line of its prompt: the `[Image #N]` tokens of attached images are dropped and the spaces
 * collapsed, and a line that was only tokens reads "Image" or "N images". `images` is the attached count, or a predicate for
 * the valid indexes; omit it when unknown and every token counts. A token with no image behind it stays as text.
 */
export function promptTitle(line, images) {
  const found = new Set();
  const text = line
    .replace(IMAGE_TOKEN, (token, index) => {
      if (images !== undefined && !hasImage(images, Number(index))) return token;
      found.add(Number(index));
      return "";
    })
    .replace(/\s+/g, " ")
    .trim();
  if (text || !found.size) return text;
  return found.size === 1 ? "Image" : `${found.size} images`;
}

export function imageLabel(index) {
  return `Image #${index}`;
}

export function skillLabel(name) {
  const slug = name.slice(name.lastIndexOf(":") + 1);
  return slug
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function fileTokens(prompt, files) {
  const prose = prosePrompt(prompt);
  const tokens = [];
  for (const match of prose.matchAll(/(^|\s)@(?:"([^"\n]+)"|([^\s"]\S*))/g)) {
    const start = match.index + match[1].length;
    if (match[2] !== undefined) {
      if (files(match[2])) tokens.push({ path: match[2], start, end: match.index + match[0].length });
      continue;
    }
    if (
      /^(chat:[1-9]\d*|angelo|orchestrator|browser)[.,!?;:)\]}]*$/i.test(match[3]) ||
      /^(computer|project):/.test(match[3]) ||
      PARADISE_FILE_NAME.test(match[3])
    )
      continue;
    let path = match[3];
    if (!files(path)) path = path.replace(TRAILING_PUNCTUATION, "");
    if (path && files(path)) tokens.push({ path, start, end: start + 1 + path.length });
  }
  return tokens;
}

function hasImage(images, index) {
  if (typeof images === "function") return images(index);
  if (typeof images === "number") return index >= 1 && index <= images;
  return false;
}

function numberedTokens(prompt, pattern, attached) {
  if (!attached) return [];
  const prose = prosePrompt(prompt);
  const tokens = [];
  for (const match of prose.matchAll(pattern)) {
    const index = Number(match[1]);
    if (!Number.isSafeInteger(index) || !hasImage(attached, index)) continue;
    tokens.push({
      index,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function imageTokens(prompt, images) {
  return numberedTokens(prompt, IMAGE_TOKEN, images);
}

function quoteTokens(prompt, quotes) {
  return numberedTokens(prompt, QUOTE_TOKEN, quotes);
}

/** Render saved computer, Project and Angelo mentions even when the viewer cannot resolve their names. */
export function sentPromptParts(prompt, opts) {
  return promptParts(prompt, { ...opts, computers: () => true, projects: () => true });
}

/**
 * Split a prompt into text, skill, chat, computer, Project, Angelo, file, image and quote parts. The parts' text joins back
 * into the prompt. `@Angelo` is a part unless `orchestrator` is false, as in Angelo's own composer, where it names nothing.
 */
export function promptParts(
  prompt,
  { skills, files, images = 0, quotes = 0, chats = () => false, computers = () => false, projects = () => false, orchestrator = true },
) {
  const marks = [];
  let offset = 0;
  for (const part of promptSkillParts(prompt, skills)) {
    if (part.skill) marks.push({ kind: "skill", start: offset, end: offset + part.text.length, name: part.text.slice(1) });
    offset += part.text.length;
  }
  for (const token of chatMentionTokens(prompt)) {
    if (chats(token.id) && !marks.some((mark) => token.start < mark.end && token.end > mark.start)) marks.push({ kind: "chat", ...token });
  }
  for (const token of computerMentionTokens(prompt)) {
    if (computers(token.name, token) && !marks.some((mark) => token.start < mark.end && token.end > mark.start)) marks.push({ kind: "computer", ...token });
  }
  for (const token of projectMentionTokens(prompt)) {
    if (projects(token.name) && !marks.some((mark) => token.start < mark.end && token.end > mark.start)) marks.push({ kind: "project", ...token });
  }
  for (const token of orchestrator ? orchestratorMentionTokens(prompt) : []) {
    if (!marks.some((mark) => token.start < mark.end && token.end > mark.start)) marks.push({ kind: "orchestrator", ...token });
  }
  for (const token of fileTokens(prompt, files)) {
    if (marks.some((mark) => token.start < mark.end && token.end > mark.start)) continue;
    marks.push({ kind: "file", ...token });
  }
  for (const token of imageTokens(prompt, images)) {
    if (marks.some((mark) => token.start < mark.end && token.end > mark.start)) continue;
    marks.push({ kind: "image", ...token });
  }
  for (const token of quoteTokens(prompt, quotes)) {
    if (marks.some((mark) => token.start < mark.end && token.end > mark.start)) continue;
    marks.push({ kind: "quote", ...token });
  }
  marks.sort((a, b) => a.start - b.start);
  const parts = [];
  let end = 0;
  for (const mark of marks) {
    if (mark.start > end) parts.push({ kind: "text", text: prompt.slice(end, mark.start) });
    const text = prompt.slice(mark.start, mark.end);
    parts.push(
      mark.kind === "skill"
        ? { kind: "skill", text, name: mark.name }
        : mark.kind === "file"
          ? { kind: "file", text, path: mark.path }
          : mark.kind === "chat"
            ? { kind: "chat", text, id: mark.id, start: mark.start }
            : mark.kind === "computer" || mark.kind === "project"
              ? { kind: mark.kind, text, name: mark.name }
              : mark.kind === "orchestrator"
                ? { kind: "orchestrator", text }
                : { kind: mark.kind, text, index: mark.index },
    );
    end = mark.end;
  }
  if (end < prompt.length) parts.push({ kind: "text", text: prompt.slice(end) });
  return parts;
}

/**
 * Interleave a prompt's text and attached images in reading order. Each `[Image #N]` token in prose
 * places `images[N - 1]` at that position in the block list; any attached images not referenced inline
 * are appended at the end so nothing is dropped.
 */
export function promptImageBlocks(prompt, images = []) {
  if (!images.length) return [{ type: "text", text: prompt }];
  const tokens = imageTokens(prompt, images.length);
  if (!tokens.length) {
    return [{ type: "text", text: prompt }, ...images.map((image, i) => ({ type: "image", index: i + 1, image }))];
  }
  const blocks = [];
  const referenced = new Set();
  let end = 0;
  for (const token of tokens) {
    if (token.start > end) blocks.push({ type: "text", text: prompt.slice(end, token.start) });
    blocks.push({ type: "image", index: token.index, image: images[token.index - 1] });
    referenced.add(token.index);
    end = token.end;
  }
  if (end < prompt.length) blocks.push({ type: "text", text: prompt.slice(end) });
  for (const [i, image] of images.entries()) {
    const index = i + 1;
    if (!referenced.has(index)) blocks.push({ type: "image", index, image });
  }
  return blocks;
}
