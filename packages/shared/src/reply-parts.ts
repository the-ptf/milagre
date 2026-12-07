import { isDesktopStep } from "./desktop-steps.ts";
import type { ChatStep, ImageAttachment } from "./model.ts";
import { subagentsStarted } from "./subagent-identity.ts";

export function replyImageFile(step: ChatStep, attachments: ImageAttachment[] = []): string | undefined {
  if (!step.file) return undefined;
  return attachments.find((image) => image.sourcePath === step.file)?.path || step.file;
}

export function viewedImageName(step: ChatStep): string {
  return (step.sourceFile || step.file || "").split(/[\\/]/).pop() || "Viewed image";
}

export type ReplyPart = { type: "text"; text: string } | { type: "steps"; steps: ChatStep[] };

/**
 * Steps sit at their offset (the length of the reply's text when they started); steps next to each other form one
 * group, a step without an offset goes after the text, whitespace-only text is left out.
 */
export function replyParts(body: string, steps: ChatStep[] = []): ReplyPart[] {
  const parts: ReplyPart[] = [];
  let cursor = 0;
  for (const step of steps) {
    const at = Math.min(Math.max(step.offset ?? body.length, cursor), body.length);
    const text = body.slice(cursor, at);
    cursor = at;
    if (text.trim()) parts.push({ type: "text", text });
    const last = parts.at(-1);
    if (last?.type === "steps") last.steps.push(step);
    else parts.push({ type: "steps", steps: [step] });
  }
  const rest = body.slice(cursor);
  if (rest.trim()) parts.push({ type: "text", text: rest });
  return parts;
}

export type ArtifactStep = ChatStep & { artifact: NonNullable<ChatStep["artifact"]> };
export const isArtifactCard = (step: ChatStep): step is ArtifactStep => step.kind === "artifact" && step.status === "done" && !!step.artifact;

export type HeartbeatStep = ChatStep & { routine: NonNullable<ChatStep["routine"]> };
export const isHeartbeatCard = (step: ChatStep): step is HeartbeatStep => step.status === "done" && !!step.routine;

export type ActivityEntry = { type: "text"; text: string } | { type: "step"; step: ChatStep };

/**
 * The answer is the reply's last text; the activity is everything else in order. The worktree's setup, generated
 * images, designs (once each, at the newest version), Heartbeat cards and computer use steps (`desktop`) come back
 * apart.
 */
export function replyActivity(
  body: string,
  allSteps: ChatStep[] = [],
  { settled = false }: { settled?: boolean } = {},
): {
  setup: ChatStep[];
  activity: ActivityEntry[];
  images: ChatStep[];
  viewedImages: ChatStep[];
  artifacts: ArtifactStep[];
  heartbeats: HeartbeatStep[];
  desktop: ChatStep[];
  answer: string;
  /** A finished reply's substantial answer that a short sign-off followed; shown above the answer instead of folded. */
  kept: string;
  /** How many activity entries come before the answer; the rest happened after it (a tool call the text led into). */
  answerAt: number;
} {
  const setup = allSteps.filter((step) => step.kind === "setup");
  const images = allSteps.filter((step) => step.kind === "image" && step.imageOrigin !== "viewed");
  const viewedImages = allSteps.filter((step) => step.kind === "image" && step.imageOrigin === "viewed");
  const artifacts: ArtifactStep[] = [];
  for (const step of allSteps.filter(isArtifactCard)) {
    const at = artifacts.findIndex((item) => item.artifact.id === step.artifact.id);
    if (at === -1) artifacts.push(step);
    else if (artifacts[at]!.artifact.version < step.artifact.version) artifacts[at] = step;
  }
  const heartbeats = allSteps.filter(isHeartbeatCard);
  const desktop = allSteps.filter(isDesktopStep);
  const isCard = (step: ChatStep) => step.kind === "image" || isArtifactCard(step) || isHeartbeatCard(step) || isDesktopStep(step);
  const parts = replyParts(
    body,
    allSteps.filter((step) => step.kind !== "setup" && !isCard(step)),
  );
  const signOffIndex = parts.map((part) => part.type).lastIndexOf("text");
  const range = settled
    ? signedOffAnswer(
        body,
        replyParts(
          body,
          allSteps.filter((step) => step.kind !== "setup"),
        ),
        parts[signOffIndex],
      )
    : null;
  const keptIndex = range ? keepRange(body, parts, range) : -1;
  const answerIndex = parts.map((part) => part.type).lastIndexOf("text");
  const activity = parts.flatMap((part, index): ActivityEntry[] => {
    if (index === answerIndex || index === keptIndex) return [];
    return part.type === "text" ? [part] : part.steps.map((step) => ({ type: "step", step }));
  });
  const answer = answerIndex === -1 ? "" : (parts[answerIndex] as { text: string }).text;
  const kept = keptIndex === -1 ? "" : (parts[keptIndex] as { text: string }).text;
  const answerAt =
    answerIndex === -1
      ? activity.length
      : parts.slice(0, answerIndex).reduce((total, part, index) => total + (part.type === "text" ? (index === keptIndex ? 0 : 1) : part.steps.length), 0);
  return { setup, activity, images, viewedImages, artifacts, heartbeats, desktop, answer, kept, answerAt };
}

/** The answer as a reply shows and copies it: a substantial answer that a short sign-off followed reads above it. */
export const shownAnswer = ({ kept, answer }: { kept: string; answer: string }) => (kept ? `${kept.trim()}\n\n${answer.trim()}` : answer);

const RICH_STRUCTURE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)/m;
const LIST_ITEM = /^\s*(?:[-*+]|\d+\.)\s+\S/gm;
const HOUSEKEEPING_TOOL =
  /(?:^|[._:/-])(?:phase_set|task_update|tasks_set|heartbeat_create|routine_delete|simulator_release|simulator_detach|browser_close|watch_pull_request|TaskStop|TodoWrite)$/i;
const NARRATION_START = /^(?:i(?:'m| am| will|'ll)|let me|now|next|first|then|okay|ok|alright|checking|looking|running|reading|going to)\b/i;

/** A short sign-off: no headings, code, tables or real list. */
const isThin = (text: string) => text.length <= 260 && !RICH_STRUCTURE.test(text) && (text.match(LIST_ITEM)?.length ?? 0) < 2;

/** One line saying what comes next ("Now I'll run the tests."), not an answer. */
const isNarration = (text: string) =>
  text.length < 320 && !text.includes("\n\n") && !RICH_STRUCTURE.test(text) && !text.match(LIST_ITEM) && NARRATION_START.test(text);

/**
 * The answer a short sign-off followed, as T3 Code keeps it: walking back from the sign-off past thinking, a few
 * housekeeping calls and short lines, the first longer text, when it is half again as long and not narration.
 */
function signedOffAnswer(body: string, withCards: ReplyPart[], last: ReplyPart | undefined): { start: number; end: number } | null {
  const signOff = last?.type === "text" ? last.text.trim() : "";
  if (!signOff || !isThin(signOff)) return null;
  const starts = textStarts(body, withCards);
  let housekeeping = 0;
  for (let index = withCards.map((part) => part.type).lastIndexOf("text") - 1; index >= 0; index -= 1) {
    const part = withCards[index]!;
    if (part.type === "steps") {
      for (const step of part.steps) {
        if (step.kind === "thinking") continue;
        if (!HOUSEKEEPING_TOOL.test(step.source?.name ?? "") || ++housekeeping > 4) return null;
      }
      continue;
    }
    const text = part.text.trim();
    if (text.length < 180) continue;
    if (text.length < signOff.length * 1.5 || isNarration(text)) return null;
    return { start: starts[index]!, end: starts[index]! + part.text.length };
  }
  return null;
}

/** Where each text part starts in the body (parts are its slices, in order). */
function textStarts(body: string, parts: ReplyPart[]): number[] {
  let cursor = 0;
  return parts.map((part) => {
    if (part.type !== "text") return cursor;
    const start = body.indexOf(part.text, cursor);
    cursor = start + part.text.length;
    return start;
  });
}

/** Splits the text part holding the kept range out on its own (cards left out of `parts` can merge texts around it). */
function keepRange(body: string, parts: ReplyPart[], range: { start: number; end: number }): number {
  const starts = textStarts(body, parts);
  const index = parts.findIndex((part, at) => part.type === "text" && starts[at]! <= range.start && range.end <= starts[at]! + part.text.length);
  if (index === -1) return -1;
  const start = starts[index]!;
  const end = start + (parts[index] as { text: string }).text.length;
  const before = body.slice(start, range.start);
  const pieces = [before, body.slice(range.start, range.end), body.slice(range.end, end)].filter((text) => text.trim());
  parts.splice(index, 1, ...pieces.map((text): ReplyPart => ({ type: "text", text })));
  return before.trim() ? index + 1 : index;
}

/**
 * The latest thought among the live calls, as T3 Code shows it above the running row: its first sentence after its
 * last heading (the row's title shows that heading while the thought is the latest call), or the bare heading once
 * other calls follow it.
 */
export function liveThoughtLine(steps: ChatStep[]): string {
  const at = steps.findLastIndex((step) => step.kind === "thinking" && step.detail?.trim());
  const detail = steps[at]?.detail ?? "";
  const heading = [...detail.matchAll(/^(?:\*\*[^*\n]+\*\*|#{1,6}[ \t]+[^\n]+)[ \t]*$/gm)].at(-1);
  const body = heading ? detail.slice(heading.index + heading[0].length) : detail;
  if (heading && !body.trim() && at === steps.length - 1) return "";
  const section = body.trim() ? body : (heading?.[0] ?? detail);
  const text = section
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/\*\*|__|`+|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const end = /[.?!]["'\u201d\u2019)]?(?=\s)|[\u3002\uff01\uff1f]/.exec(text);
  return end ? text.slice(0, end.index + end[0].length) : text;
}

/** The calls the reply is running now: the steps after its last text, while no text has followed them yet. */
export function liveActivity(body: string, steps: ChatStep[] = []): ChatStep[] {
  const { activity, answer, answerAt } = replyActivity(body, steps);
  return (answer.trim() ? activity.slice(answerAt) : activity).flatMap((entry) => (entry.type === "step" ? [entry.step] : []));
}

const waited = new Set<string>();

/**
 * The live calls the loader under the transcript shows in place of their activity row. A group with a call that waits,
 * or waited, for approval stays in the transcript beside its card and whatever was opened there while deciding.
 */
export function loaderActivity(body: string, steps: ChatStep[] = [], waitingStepIds: readonly string[] = []): ChatStep[] {
  for (const id of waitingStepIds) waited.add(id);
  const live = liveActivity(body, steps);
  return live.some((step) => waited.has(step.id)) ? [] : live;
}

/** The last thinking, when no text came after it; shown under the answer. */
export function unspokenThought(body: string, steps: ChatStep[] = []): string {
  const parts = replyParts(
    body,
    steps.filter((step) => step.kind !== "setup" && step.kind !== "image"),
  );
  for (const part of parts.toReversed()) {
    if (part.type === "text") return "";
    const thought = part.steps.findLast((step) => step.kind === "thinking" && step.status !== "running" && step.detail?.trim());
    if (thought) return thought.detail?.trim() ?? "";
  }
  return "";
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));

/** "4s", "1m 15s" */
export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** What a turn cost, as the summary says it: "0.04 credits", "1 credit", "<0.01 credits". */
export function creditsText(credits: number): string {
  if (credits > 0 && credits < 0.01) return "<0.01 credits";
  const value = Number(credits.toFixed(2));
  return `${value} ${value === 1 ? "credit" : "credits"}`;
}

/**
 * "Thought for 12s · read 2 files · ran 3 commands", plus the cost when the agent said (Kiro: "· 0.04 credits"). Files
 * count once however often read or edited; `failed` is how many steps failed.
 */
export function activitySummary(all: ChatStep[], { credits }: { credits?: number } = {}): { text: string; failed: number } {
  const steps = all.filter((step) => step.kind !== "setup");
  const of = (kind: ChatStep["kind"]) => steps.filter((step) => step.kind === kind);
  const files = (kind: ChatStep["kind"]) => new Set(of(kind).map((step) => step.title)).size;
  const other = of("other").map(subagentsStarted);
  const launches = other.reduce((total, started) => total + started, 0);
  const tools = other.filter((started) => !started).length;
  const thinking = of("thinking");
  const thinkingMs = thinking.reduce((total, step) => total + (step.durationMs ?? 0), 0);
  const parts = [
    thinking.length ? (thinkingMs ? `thought for ${formatDuration(thinkingMs)}` : "thought") : "",
    files("read") ? count(files("read"), "read 1 file", "read # files") : "",
    of("search").length ? count(of("search").length, "searched once", "searched # times") : "",
    files("edit") ? count(files("edit"), "edited 1 file", "edited # files") : "",
    of("shell").length ? count(of("shell").length, "ran 1 command", "ran # commands") : "",
    launches ? count(launches, "started 1 subagent", "started # subagents") : "",
    tools ? count(tools, "used 1 tool", "used # tools") : "",
    credits !== undefined && Number.isFinite(credits) ? creditsText(credits) : "",
  ].filter(Boolean);
  const text = parts.join(" · ");
  return { text: text.charAt(0).toUpperCase() + text.slice(1), failed: steps.filter((step) => step.status === "failed").length };
}

/** A step title split into plain text and code: "Ran `npm test`" → "Ran ", then the code "npm test". */
export function titleSpans(title: string): Array<{ text: string; code: boolean }> {
  return title
    .split("`")
    .map((text, index) => ({ text, code: index % 2 === 1 }))
    .filter((span) => span.text);
}
