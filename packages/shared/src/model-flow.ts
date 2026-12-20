import type { EffortLevel, ModelProvider, PermissionMode } from "./model.ts";
import type { FlowApproval, FlowPullRequestPreview, FlowReceipt } from "./model-flow-approval.ts";

/**
 * A field a flow step gives the steps after it. `choice` takes one of `choices`; `yes-no` is a boolean; `link` an http(s)
 * URL. Later steps read it as `{{<stepId>.<name>}}`.
 */
export interface FlowField {
  name: string;
  type: "text" | "choice" | "yes-no" | "number" | "link";
  choices?: string[];
  description?: string;
}

export type FlowStep = FlowAgentStep | FlowIfStep | FlowLoopStep | FlowAskStep | FlowWaitStep | FlowPullRequestStep | FlowCommentStep;
export type FlowStepKind = FlowStep["kind"];

/**
 * A turn in a Chat. `chat: "run"` uses the Run's Chat (made by the first agent step, in the Run's Worktree); `own` starts a
 * Chat of its own in the same Worktree. The agent hands `output` back through the flow_step_output tool. `retries` is how
 * many more turns it gets after a failed one; `onInvalid: "ask-once"` sends one follow-up when a turn ended without a valid
 * output.
 */
export interface FlowAgentStep {
  id: string;
  name: string;
  kind: "agent";
  prompt: string;
  provider?: ModelProvider;
  model?: string;
  effort?: EffortLevel;
  permissionMode?: PermissionMode;
  chat: "run" | "own";
  output: FlowField[];
  retries: number;
  onInvalid: "ask-once" | "stop";
}

export interface FlowIfStep {
  id: string;
  name: string;
  kind: "if";
  /** `<stepId>.<field>` or `trigger.<path>`. */
  field: string;
  test: "is" | "is-not" | "contains" | "is-set";
  value?: string;
  yes: FlowStep[];
  otherwise: FlowStep[];
}

/**
 * Goes back to an earlier step while a field test holds. `max` is how many times it may go back; null means no limit.
 * The steps from `to` up to this one run again, and their previous output is cleared.
 */
export interface FlowLoopStep {
  id: string;
  name: string;
  kind: "loop";
  /** An earlier step's id. */
  to: string;
  field: string;
  test: "is" | "is-not" | "contains" | "is-set";
  value?: string;
  max: number | null;
}

export interface FlowAskStep {
  id: string;
  name: string;
  kind: "ask";
  message: string;
  expiresInHours: number;
}

export interface FlowWaitStep {
  id: string;
  name: string;
  kind: "wait";
  until: { kind: "time"; minutes: number } | { kind: "linear-state"; state: string } | { kind: "pr-review" };
  /** For a Linear state or a review: how long to wait before the step fails. */
  timeoutHours: number;
}

export interface FlowPullRequestStep {
  id: string;
  name: string;
  kind: "pull-request";
  title: string;
  body: string;
  base?: string;
  draft: boolean;
  askFirst: boolean;
}

export interface FlowCommentStep {
  id: string;
  name: string;
  kind: "linear-comment";
  body: string;
}

/**
 * A Routine's flow: the published steps every new Run uses (`revision` counts publishes) and the draft being edited. A Run
 * keeps a copy of the steps it started with, so publishing never changes a Run in progress.
 */
export interface RoutineFlow {
  revision: number;
  steps: FlowStep[];
  publishedAt: number;
  draft?: { steps: FlowStep[]; updatedAt: number };
}

export type FlowStepStatus = "pending" | "running" | "waiting" | "done" | "failed" | "skipped" | "not-run";

/** A step's part of a Run. `tries` are the turns that failed before this one; `taken` is the path an If took. */
export interface FlowStepRun {
  status: FlowStepStatus;
  startedAt?: number;
  endedAt?: number;
  chatId?: string;
  output?: Record<string, string | number | boolean>;
  error?: string;
  /** What the step says it did, in a few words: "complexity large, area relay", "Opened draft #861". */
  summary?: string;
  tries?: Array<{ startedAt: number; endedAt: number; error: string; chatId?: string }>;
  taken?: "yes" | "otherwise";
  /** How many times a loop step has gone back. */
  loops?: number;
  note?: string;
  askedForOutput?: boolean;
  turnEnded?: boolean;
  approval?: FlowApproval;
  receipt?: FlowReceipt;
  intentAt?: number;
  intentPreview?: FlowPullRequestPreview;
  waitUntil?: number;
  checkedAt?: number;
}

/**
 * A flow Run's progress, on its RoutineRun. `steps` is the revision it started on. `status` is `waiting` while a step waits
 * for approval or a wait; `paused` once the owner paused it (the step under way finishes, the next one doesn't start).
 */
export interface FlowRun {
  revision: number;
  steps: FlowStep[];
  state: Record<string, FlowStepRun>;
  status: "running" | "waiting" | "paused" | "done" | "failed" | "ended";
  /** A simulation: agents use sample or saved fields; actions and waits are skipped and approvals pass. */
  dryRun?: boolean;
  /** Set while paused and asked to pause. */
  pauseRequested?: boolean;
}
