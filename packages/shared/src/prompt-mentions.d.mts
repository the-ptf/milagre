export const PROMPT_PLACEHOLDER: string;
export function mentionedFile(path: string, files: readonly string[], root: string): string | undefined;
export function isMentionOfFile(files: readonly string[], root: string): (path: string) => boolean;
export function mentionedFiles(prompt: string, files: readonly string[], root: string): Set<string>;
export function mentionedImages(prompt: string, count: number): Set<number>;
export function mentionedQuotes(prompt: string, count: number): Set<number>;
export function shiftImageMentions(prompt: string, removedIndex: number): string;
export function droppedImageMentions(previous: string, next: string, count: number): { removed: number[]; text: string };
export function shiftQuoteMentions(prompt: string, removedIndex: number): string;
export function remapImageMentions(prompt: string, indices: readonly number[]): string;
export function editImageMentions(
  previous: string,
  next: string,
  images: number,
  selection?: { start: number; end: number },
  quotes?: number,
): { value: string; caret: number | null };

export type MentionChat = { id: number; title: string; branch: string; at: number; lastAt?: number; available: boolean };
export function chatMentionChoices(
  state: Pick<import("./model.ts").CoordinatorState, "sessions" | "worktrees"> | Pick<import("./model.ts").LinkState, "sessions">,
): MentionChat[];
export function matchingMentionChats(chats: readonly MentionChat[], query: string, currentId?: number): MentionChat[];

export type MentionComputer = { id: string; name: string; online: boolean; self?: boolean };
export function draftComputerMentions(
  draft: string,
  computers: readonly Pick<MentionComputer, "name">[],
): (name: string, token: { start: number; end: number }) => boolean;
export function matchingMentionComputers(computers: readonly MentionComputer[], query: string): MentionComputer[];

export type MentionProject = { path: string; name: string };
export function matchingMentionProjects<T extends MentionProject>(projects: readonly T[], query: string): T[];
export function projectsNamed<T extends MentionProject>(name: string, projects: readonly T[]): T[];
export function mentionedProject<T extends MentionProject>(prompt: string | null | undefined, projects: readonly T[]): T | null;

export type ShownSpan = { start: number; end: number; shownStart: number; shownEnd: number };
export type ShownPrompt = { text: string; spans: ShownSpan[] };
export function shownQuoteMention(index: number): string;
export function shownComputerMention(name: string): string;
export function shownProjectMention(name: string): string;
export function shownPrompt(parts: readonly import("./prompt-parts.d.mts").PromptPart[], title: (id: number) => string | undefined): ShownPrompt;
export function shownOffset(spans: readonly ShownSpan[], offset: number): number;
export function draftOffset(spans: readonly ShownSpan[], offset: number, edge?: "start" | "end"): number;
export function shownSelection(spans: readonly ShownSpan[], selection: { start: number; end: number }): { start: number; end: number };
export function draftSelection(spans: readonly ShownSpan[], selection: { start: number; end: number }): { start: number; end: number };
export function editShownPrompt(
  draft: string,
  shown: ShownPrompt,
  next: string,
  selection?: { start: number; end: number },
): { value: string; caret: number | null };
export function menuSelection(rows: readonly { key: string }[], selectedKey: string | null): number;
export function stepMenuSelection(rows: readonly { key: string }[], selectedKey: string | null, step: 1 | -1): string | null;
