export type PromptPart =
  | { kind: "text"; text: string }
  | { kind: "skill"; text: string; name: string }
  | { kind: "file"; text: string; path: string }
  | { kind: "chat"; text: string; id: number; start: number }
  | { kind: "computer"; text: string; name: string }
  | { kind: "project"; text: string; name: string }
  | { kind: "orchestrator"; text: string }
  | { kind: "image"; text: string; index: number }
  | { kind: "quote"; text: string; index: number };
export type PromptImageBlock<T> = { type: "text"; text: string } | { type: "image"; index: number; image: T };
export function promptParts(
  prompt: string,
  opts: {
    skills: readonly string[];
    files: (path: string) => boolean;
    images?: number | ((index: number) => boolean);
    quotes?: number | ((index: number) => boolean);
    chats?: (id: number) => boolean;
    computers?: (name: string, token: { start: number; end: number }) => boolean;
    projects?: (name: string) => boolean;
    /** Whether `@Angelo` (or `@Orchestrator`) is a part; false in Angelo's own composer and thread. */
    orchestrator?: boolean;
  },
): PromptPart[];
export function sentPromptParts(
  prompt: string,
  opts: {
    skills: readonly string[];
    files: (path: string) => boolean;
    images?: number | ((index: number) => boolean);
    chats?: (id: number) => boolean;
  },
): PromptPart[];
export function promptImageBlocks<T>(prompt: string, images?: readonly T[]): PromptImageBlock<T>[];
export function formatFileMention(path: string): string;
export function formatImageMention(index: number): string;
export function imageLabel(index: number): string;
export function onlyImageMentions(prompt: string, images: number | ((index: number) => boolean)): boolean;
/** A Chat name from a prompt line: attached `[Image #N]` tokens dropped, or "Image" / "N images" when only they remained. */
export function promptTitle(line: string, images?: number | ((index: number) => boolean)): string;
export function skillLabel(name: string): string;
export type ComposerQuote = { id: string; text: string; source?: string };
/** A passage as a Markdown blockquote: `> ` on each line, a bare `>` on blank ones. Empty when it has no text. */
export function quoteMarkdown(passage: string): string;
/** A quote chip for the composer, or null when the passage has no text. */
export function composerQuote(passage: string, source?: string): ComposerQuote | null;
export function quoteSource(from: string | undefined, provider: string | undefined): string;
export function formatQuoteMention(index: number): string;
export function quoteLabel(index: number): string;
/** The draft with `[Quote #N]` tokens for `count` quotes added after the `existing` ones, on a new line. */
export function appendQuoteMentions(draft: string, existing: number, count: number): string;
/** The message a composer sends: each `[Quote #N]` in prose becomes `quotes[N - 1]` as a blockquote at that spot; a quote no token names stays out. */
export function quotedMessage(quotes: readonly (ComposerQuote | string)[], text: string): string;
export type QuoteSegment = { kind: "quote" | "text"; text: string };
/** A message as its blockquote paragraphs and the text between them; one whole text segment when it has none. */
export function quoteSegments(body: string): QuoteSegment[];
/** A sent message back as a composer draft, its quotes as `[Quote #N]` tokens. */
export function quotedDraft(body: string): { quotes: string[]; text: string };
export function quoteKeys(quotes: readonly string[]): { key: string; text: string }[];
/** A message's leading blockquotes and the rest; a body without leading quotes comes back whole. */
export function splitQuotes(body: string): { quotes: string[]; text: string };

export function formatChatMention(id: number): string;
export const ORCHESTRATOR_MENTION: "@Angelo";
export function mentionsOrchestrator(prompt: string): boolean;
export function orchestratorMentionTokens(prompt: string): { start: number; end: number }[];
export const BROWSER_MENTION: "@Browser";
export function mentionsBrowser(prompt: string): boolean;
export const PARADISE_MENTION: "@paradise";
export const PARADISE_NAME: "Paradise";
export function matchesParadiseMention(query: string): boolean;
export function mentionsParadise(prompt: string): boolean;
export function chatMentionTokens(prompt: string): { id: number; start: number; end: number }[];
export function formatComputerMention(name: string): string;
export function computerMentionTokens(prompt: string): { name: string; start: number; end: number }[];
export function formatProjectMention(path: string): string;
export function projectMentionLabel(name: string): string;
export function projectMentionTokens(prompt: string): { name: string; start: number; end: number }[];
