import type { AgentQuestion, QuestionAnswers, QuestionImages } from "./model.ts";

export const SIDEBAR_BABYSIT_DESCRIPTION: string;

export type AngeloBabysitState = "asking" | "needs-you" | "held" | "ready" | "ended" | "paused" | "working" | "waiting" | "merged" | "closed";

export function babysitWatchAction(status: { state: AngeloBabysitState; paused?: boolean; endedAt?: number | null }): "dismiss" | "stop" | "pause" | "resume";

export type AngeloBabysitItem = { kind: "fixed" | "answered" | "left"; text: string; sha?: string; at: number };

export type AngeloBabysitAttention =
  | { kind: "question"; requestId: string; questions: AgentQuestion[] }
  | { kind: "approval"; requestId: string; title: string; detail: string | null };

/** What the tray above a sidebar Chat's composer shows while Angelo babysits the PR it opened (babysit:status). */
export interface AngeloBabysitStatus {
  routineId: string;
  pr: { number: number; url: string; repo: string; head: string | null };
  state: AngeloBabysitState;
  paused: boolean;
  /** Angelo's own hidden Chat in the same Worktree, where its passes run; null before the first. */
  runnerChatId: string | null;
  since: number;
  endedAt: number | null;
  stopReason?: string | null;
  level: number;
  takeOver: "idle" | "ask" | "now";
  /** Its passes get Angelo's memory of the owner. */
  memory: boolean;
  passes: number;
  /** When each pass with nothing to do ran. */
  quiet: number[];
  working: { summary: string | null; title: string | null } | null;
  /** The title of the newest pass that did something. */
  latest: string | null;
  attention: AngeloBabysitAttention | null;
  checks: { total: number; failing: number; pending: number } | null;
  approved: boolean;
  items: AngeloBabysitItem[];
  /** The Worktree the PR's branch is in, for Merge. */
  cwd: string | null;
}

export type AngeloBabysitAction = "accept" | "decline" | "hand-back" | "resume" | "dismiss" | "answer" | "merge";

export type AngeloBabysitGroup = {
  kind: "fixed" | "answered" | "left" | "quiet";
  label: string;
  icon: "commit" | "message" | "skip" | "quiet";
  items: AngeloBabysitItem[];
  times?: number[];
};

export function babysitMergeTarget(status: AngeloBabysitStatus): { routineId: string; repo: string; number: number; head: string | null };
export function babysitTally(items: AngeloBabysitItem[]): string | null;
export function babysitGroups(status: AngeloBabysitStatus): AngeloBabysitGroup[];
export function babysitRow(status: AngeloBabysitStatus): {
  badge: "needs-you" | "ready" | "merged" | "closed" | "paused" | null;
  text: string;
  tally?: string | null;
  detail?: string;
};
export function babysitFoot(status: AngeloBabysitStatus): string;
export function babysitClock(at: number): string;

/** The desktop bridge's reads and actions on Angelo's babysitting tray, on any computer. */
export type AngeloBabysitBridge = {
  /** What Angelo is doing with the PR this Chat opened, when it took it over (Angelo › Babysit PRs from sidebar Chats); null otherwise. */
  readBabysitStatus: (chatId: string) => Promise<AngeloBabysitStatus | null>;
  /** Accept or decline the handover, hand the PR back to this Chat or resume, dismiss an ended tray, or answer Angelo's question. */
  babysitAct: (
    chatId: string,
    action: AngeloBabysitAction,
    input: {
      routineId: string;
      requestId?: string;
      answers?: QuestionAnswers | null;
      images?: QuestionImages;
      head?: string | null;
      repo?: string;
      number?: number;
    },
  ) => Promise<AngeloBabysitStatus | null>;
  /** A Chat's babysitting tray changed. */
  onBabysitChanged: (callback: (value: { chatId: string }) => void) => () => void;
};
