import type { DesignOption } from "./design-choice.d.mts";
export type { DesignOption };
import type { ReplyCard, ReplySource } from "./orchestrator-cards.mjs";
import type { IdeaSettings, OrchestratorIdea, OrchestratorIdeas } from "./orchestrator-ideas.mjs";
import type { MessageReaction } from "./orchestrator-reactions.mjs";
export type AutopilotMode = "answer" | "ask" | "off";
export type ComputerPreference = "prefer" | "normal" | "less" | "manual" | "never";
export type TaskOutcome = "pull-request" | "merged" | "reply";
export type TaskPermissionMode = "chat" | "ask" | "auto" | "full";
export type BoardPullRequest = "open" | "merged" | "closed" | null;
export type BoardColumn = "running" | "needs" | "review" | "done";
export type MemoryGroup = "work" | "projects" | "tools" | "other";
export type OrchestratorProvider = "claude" | "codex" | "antigravity" | "kiro" | "grok" | "opencode" | "pi";

export interface OrchestratorRole {
  id: string;
  name: string;
  description: string;
  provider: OrchestratorProvider | null;
  model: string | null;
  effort: string | null;
  instructions: string | null;
}

export interface OrchestratorSettings extends IdeaSettings {
  enabled: boolean;
  autopilot: AutopilotMode;
  vetoSeconds: number;
  useOtherComputers: boolean;
  computerPreferences: Record<string, ComputerPreference>;
  router: { provider: OrchestratorProvider; model: string };
  /** The model of Angelo's own Chat, which answers what needs connectors, the web or files. */
  assistant: { provider: OrchestratorProvider; model: string };
  whenUnsure: "ask" | "guess";
  account: "least-used" | "project";
  roles: OrchestratorRole[];
  projects: Record<string, { included: boolean; hints: string | null }>;
  hideTaskChats: boolean;
  notify: boolean;
  outcome: TaskOutcome;
  permissionMode: TaskPermissionMode;
  mascotColor: string;
  /** The mascot's shape, an id from MASCOT_AVATARS. */
  mascotAvatar: string;
  /** The voice a call speaks each language in, ids from CALL_VOICES. */
  callVoices: { en: string; pt: string };
  /** How fast a call's voice talks, from CALL_SPEEDS; 1 is the natural pace. */
  callSpeed: number;
  /** The one language a call is held in. */
  callLanguage: "en" | "pt";
  /** Calls talk through an OpenAI Realtime model, with the key in REALTIME_KEY_SECRET on the host, instead of Whisper, the router and Kokoro. */
  realtimeVoice: boolean;
  /** Which Realtime model, an id from REALTIME_MODELS. */
  realtimeModel: string;
  name: string;
  boardHidden: boolean;
  todayOpenOnGithub: boolean;
  /** Offer independent work above the Chat composer for the owner to accept. */
  suggestSeparateWorkInChats: boolean;
  suggestionScope: "personal" | "all";
  /** Learn lasting preferences and decisions from what the owner tells it, into its memory. */
  learnFromChat: boolean;
  /** Babysit the PRs Angelo's own task Chats open, even with Babysit PRs off. */
  babysitTasks: boolean;
  /** Hand new sidebar Chat PRs to Angelo when Babysit PRs is on. Turning this off leaves existing watches and retries in place. Pause or stop each watch separately. */
  babysitSidebarChats: boolean;
  /** When Angelo takes a sidebar Chat's PR: once the Chat is idle, after asking in the Chat, or right away (reporting only while the Chat works). */
  babysitTakeOver: BabysitTakeOver;
  /** Give babysitting passes Angelo's memory of the owner. */
  babysitMemory: boolean;
  /** Learn from the owner's answers while babysitting and from code review comments on their PRs. */
  babysitLearn: boolean;
  /** Notify the owner when a babysat PR is ready to merge. */
  babysitNotifyReady: boolean;
  /** Whether a briefed task starts on its own after startDelaySeconds; off, it waits for Start now. */
  autoStart: boolean;
  /** Whole seconds, 0 to 600, a briefed task waits with Start now and Cancel before it starts on its own. */
  startDelaySeconds: number;
  tourDone: boolean;
}

export interface OrchestratorAnswer {
  at: number;
  kind: string;
  summary: string;
  decision: "answered" | "vetoed" | "asked";
  requestId?: string;
  until?: number;
  undone?: boolean;
}

export interface OrchestratorAnalysis {
  provider: OrchestratorProvider;
  model: string;
}

/** A video sent to Angelo: the name it shows and where the host saved it. */
export interface OrchestratorVideo {
  name: string;
  path: string;
}

export interface OrchestratorSendOptions {
  execution?: boolean;
  analysis?: { provider: OrchestratorProvider; model?: string };
  permissionMode?: "ask" | "auto" | "full";
  images?: { id: string; name: string; dataUrl: string }[];
  /** Videos already uploaded to the host under `ANGELO_UPLOAD_SCOPE`. */
  videos?: OrchestratorVideo[];
  replyTo?: string;
  call?: string;
  /** The idea a call or Glasses mode just asked about: a clear yes or no in this message decides it. */
  idea?: string;
  /** The temporary id the app showed the message under while it was on its way, kept on the saved message. */
  sentAs?: string;
  /** A call sent the words before its continuation hold ran out: what they set off waits this long, unless they are stopped. */
  holdMs?: number;
}

/** The Orchestrator Routine whose Run sent a message or started a task. */
export interface OrchestratorRoutineRef {
  routineId: string;
  name: string;
}

export interface OrchestratorTask {
  review?: boolean;
  sourceChatId?: string;
  executionGrant?: { projectPaths: "*" | string[]; permissionMode: "ask" | "auto" | "full" } | null;
  execution?: boolean;
  /** The MCP call that handed this task over (caller, requestId and prompt, hashed), so a retry finds it instead of making another. */
  handoff?: string | null;
  /** The merged PRs, by URL, that already moved its Chat to Done: reopening the Chat keeps it open until another merges. */
  mergedDone?: string[];
  /** When Angelo asked the task to look for related work, once. */
  followUpAt?: number;
  analysis?: OrchestratorAnalysis | null;
  id: string;
  prompt: string;
  outcome: TaskOutcome;
  title: string;
  projectPath: string | null;
  worktreeId: string | null;
  sessionId: number | null;
  computer: string | null;
  remoteComputerId: string | null;
  remoteTaskId: string | null;
  role: string;
  provider: OrchestratorProvider | null;
  model: string | null;
  effort: string | null;
  accountId: string | null;
  reason: { project: string | null; role: string | null; account: string | null; computer: string | null };
  /** The room Angelo measured on the computer it placed the task on, when it placed it. */
  room?: OrchestratorTaskRoom | null;
  /** The owner's own words when Angelo expanded them into `prompt`. */
  request: string | null;
  scopeQuestion?: string;
  scopeProjectPath?: string;
  /** The Project the task runs in whatever routing picks, as for an idea the owner said Do it to. */
  pinnedProjectPath?: string;
  /** What Angelo asked before starting, while `state` is "needs-answer". */
  question: OrchestratorTaskQuestion | null;
  /** When a "waiting" task starts on its own. */
  startAt: number | null;
  /** The brief's done conditions, sent to the agent when the task starts. */
  checks: OrchestratorCheck[];
  /** The owner approved the checks (Start now, or an edit), so Angelo runs the rules on this computer itself. */
  rulesApproved: boolean;
  /** Times Angelo sent the agent back because a rule check failed after its turn. */
  fixRounds: number;
  /** Times the owner moved this task to another Project, role, Chat or computer. */
  reroutes: number;
  state: OrchestratorTaskState;
  /** While `state` is "routing" after the route is decided: what starting it is doing now. */
  step?: OrchestratorStartStep | null;
  error: string | null;
  createdAt: number;
  permissionMode: "ask" | "auto" | "full";
  answered: OrchestratorAnswer[];
  images: number;
  videos?: OrchestratorVideo[];
  limit: { provider: OrchestratorProvider; resetsAt: string | null } | null;
  /** The Orchestrator Routine whose Run started this task. */
  routine?: (OrchestratorRoutineRef & { runId: string }) | null;
}

/** Fractions from 0 to 1: `cpu` is load per core, `memoryFree` the share of memory available; `agents` the busy Chats. */
export interface OrchestratorTaskRoom {
  cpu: number | null;
  memoryFree: number | null;
  agents: number | null;
}
export function normalizeTaskRoom(raw: unknown): OrchestratorTaskRoom | null;
export function taskRoomFacts(room: OrchestratorTaskRoom | null | undefined): string[];

export type OrchestratorStartStep = "access" | "computer" | "account" | "worktree" | "chat";
export declare const START_STEPS: readonly OrchestratorStartStep[];
export type OrchestratorTaskState = "routing" | "needs-answer" | "waiting" | "started" | "needs-project" | "failed";

export interface OrchestratorTaskQuestion {
  text: string;
  options: { label: string; description: string }[];
}

/** One thing that must hold for a task to be done. A "rule" is a command run in the Worktree; a "look" is a claim shown with evidence. */
export interface OrchestratorCheck {
  kind: "rule" | "look";
  text: string;
  /** What passing looks like: an exit code, or the evidence to show. */
  expect: string;
}

export declare const BRIEF_CHECKS_MAX: number;
export function normalizeBriefChecks(raw: unknown): OrchestratorCheck[];
export declare const RULE_MAX: number;
export function checkProblem(check: OrchestratorCheck, checks: OrchestratorCheck[]): string | null;
/** One edit to a task's checks, applied on the host to its latest list. */
export type OrchestratorChecksChange = { add: OrchestratorCheck } | { remove: string };
export function checksSummary(checks: OrchestratorCheck[]): { title: string; detail: string };
export function checksEditable(task: { state: OrchestratorTaskState } | null | undefined): boolean;

export interface OrchestratorBrief {
  title: string | null;
  summary: string;
  assumptions: string[];
  /** What done means, editable until the task starts. */
  checks: OrchestratorCheck[];
  prompt: string;
}

export type OrchestratorMessageKind = "text" | "brief" | "started" | "needs-project" | "failed" | "answer" | "cancelled" | "idea";

export interface OrchestratorMessage {
  sourceChatId?: string | null;
  id: string;
  role: "user" | "bot" | "event";
  kind: OrchestratorMessageKind;
  text: string;
  at: number;
  taskId: string | null;
  images: number;
  videos?: OrchestratorVideo[];
  /** A sent message Angelo hasn't replied to yet. */
  pending: boolean;
  brief: OrchestratorBrief | null;
  /** The message this one replies to (swiped on the phone, Reply on desktop), with its first 200 characters. */
  replyTo: { id: string; text: string } | null;
  /** The voice call it was said in: the thread folds a call's messages into one row. */
  call?: string | null;
  /** The temporary id the sending app showed it under before the host saved it. */
  sentAs?: string | null;
  /** While a call's message waits, the finished sentences of the reply being written. */
  replyDraft?: string | null;
  /** While a message waits, what Angelo is doing about it in a few words ("Searching the web for…"). */
  status?: string | null;
  /** On a reply about several tasks, the tasks it covers in its order: the thread lists each with its status and PR. */
  taskIds?: string[];
  /** On a reply that asks the owner to pick ("Tasks you started" or "All PRs"), the answers they can tap to send. */
  choices?: string[];
  /** Cards Angelo's own Chat attached to its answer (issues, events, messages, links). */
  cards?: ReplyCard[];
  /** Where Angelo's own Chat's answer came from, shown as chips. */
  sources?: ReplySource[];
  /** On Angelo replies, the id of the message this one answers, so a call speaks the answer to what was said. */
  answers?: string | null;
  /** A result Angelo reports back after its first reply to `answers` (a call's handoff, a task's start): shown on its own and spoken on a live call. */
  report?: boolean;
  /** A message an Orchestrator Routine's Run sent, in place of the owner. */
  routine?: OrchestratorRoutineRef | null;
  /** On an idea Angelo proposed: what it would do and what the owner said to it. */
  idea?: OrchestratorIdea | null;
  /** Emoji the owner and Angelo put on the message, at most one each. */
  reactions?: MessageReaction[];
}

export interface OrchestratorMemoryNote {
  id: string;
  text: string;
  group: MemoryGroup;
  source: string;
  /** The Project the note is about; null when it holds for all of the owner's work. */
  project: string | null;
  enabled: boolean;
  createdAt: number;
}

export interface OrchestratorMemory {
  notes: OrchestratorMemoryNote[];
  trust: Record<string, { answered: number; corrected: number }>;
  sources: { name: string; count: number; unit: "notes" | "rules"; found: boolean }[];
  importedAt: number | null;
  /** Later than `importedAt` while a read of the agents' memory is running. */
  importStartedAt: number | null;
  updatedAt: number;
}

export interface OrchestratorProject {
  path: string;
  name: string;
  included: boolean;
  hints: string | null;
  defaultHints: string | null;
}

export interface OrchestratorComputer {
  id: string;
  name: string;
  /** The computer's global id, the same one the phone and every paired computer see. */
  hostId?: string;
  online: boolean;
  cpu: number | null;
  memoryFree: number | null;
  agents: number | null;
  takesTasks: boolean;
}

export const WORK_SUGGESTION_TOOL: "orchestrator_suggest_work";
export function canRetractSuggestion(task: OrchestratorTask | null | undefined): boolean;
export type SuggestionAction = "accept" | "accept-brief" | "dismiss" | "undo";
export interface WorkSuggestion {
  id: string;
  chatId: string;
  title: string;
  brief: string;
  permissionMode?: "ask" | "auto" | "full";
  automated: boolean;
  status: "pending" | "accepted" | "dismissed";
}
export interface OrchestratorSnapshot {
  canResolveSuggestions?: boolean;
  suggestions?: WorkSuggestion[];
  settings: OrchestratorSettings;
  tasks: OrchestratorTask[];
  memory: OrchestratorMemory;
  messages: OrchestratorMessage[];
  /** Angelo's own Chat, once it has one; absent from older computers. */
  assistant?: OrchestratorAssistant | null;
  /** The hidden Chat Angelo runs commands in, one per Project, by Project path; absent from older computers. */
  runners?: Record<string, OrchestratorAssistant>;
  /** Ideas waiting for quiet hours to end or for tomorrow; absent from older computers. */
  ideas?: OrchestratorIdeas;
}

export interface OrchestratorAssistant {
  projectPath: string;
  sessionId: number;
}

export function normalizeOrchestratorAssistant(raw: unknown): OrchestratorAssistant | null;

export function normalizeOrchestratorRunners(raw: unknown): Record<string, OrchestratorAssistant>;

/** The task id Angelo's own Chat carries in `session.orchestrator`: it belongs to no task. */
export const ASSISTANT_TASK_ID: "orchestrator-assistant";
export const ANGELO_NOTICE_CHAT: "milagre-angelo";
export const ANGELO_NOTICE_PREFIX: "angelo:";

export const ORCHESTRATOR_MASCOT: {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly body: { readonly path: string };
  readonly eyes: { readonly x: number; readonly y: number; readonly spacing: number; readonly scale: number };
};
export const MASCOT_COLORS: readonly string[];
export const MASCOT_AVATARS: readonly { readonly id: string; readonly name: string }[];
export function inkOnMascot(color: string): string;
export const ORCHESTRATOR_MAX_IMAGES: number;
/** The longest prompt a task keeps; words past it are cut. */
export const ORCHESTRATOR_MAX_PROMPT: number;
export const ORCHESTRATOR_MAX_VIDEOS: number;
export const ANGELO_UPLOAD_SCOPE: string;
export function normalizeOrchestratorVideos(raw: unknown): OrchestratorVideo[];
export function withOrchestratorVideo<Video extends OrchestratorVideo>(list: readonly Video[], video: Video): Video[];
export const ANGELO_COMMANDS: readonly { name: string; description: string }[];
export const AUTOPILOT_MODES: readonly AutopilotMode[];
export type BabysitTakeOver = "idle" | "ask" | "now";
export const BABYSIT_TAKE_OVER: readonly BabysitTakeOver[];
export const COMPUTER_PREFERENCES: readonly ComputerPreference[];
export const VETO_SECONDS: readonly number[];
export const TASK_OUTCOMES: readonly { value: TaskOutcome; label: string; description: string }[];
export function normalizeTaskOutcome(value: unknown, fallback?: TaskOutcome): TaskOutcome;
export const TASK_PERMISSION_MODES: readonly { value: TaskPermissionMode; label: string; description: string }[];
export function taskPermissionMode(setting: TaskPermissionMode, sent: unknown): "ask" | "auto" | "full";
export function taskOutcomePrompt(outcome: TaskOutcome): string;
export function taskOutcomeDetail(outcome: TaskOutcome, pullRequest: BoardPullRequest): string | null;
/** What a task whose Chat offered designs asks: pick one, and which; null when none waits. */
export function designPickText(titles: readonly string[] | null | undefined): string | null;
/** The designs a task's Chat offered and the owner hasn't picked from, as its Chat's summary keeps them. */
export function designsOffered(session: { summary?: { designOptions?: DesignOption[] } } | null | undefined): readonly DesignOption[];
/** The pick a task waits on: the options and the line that explains it, the agent's block reason when it gave one. */
export interface DesignPick {
  options: readonly DesignOption[];
  note: string;
}
/**
 * A task in Needs you for its outcome or its agent's block, not a question, whose Chat offered designs: the pick it
 * waits on, which designs and why. `waiting`: it asks something else first. `blocked`: the agent's own reason, which
 * the card shows beside the options instead of the generic line.
 */
export function taskDesignPick(
  offered: readonly DesignOption[],
  input: { column: BoardColumn; pullRequest: BoardPullRequest; waiting: boolean; blocked?: string | null },
): { text: string | null; pick: DesignPick | null };
export function pullRequestState(states: readonly ("OPEN" | "MERGED" | "CLOSED")[], recorded?: number): BoardPullRequest;
export const BOARD_COLUMNS: readonly BoardColumn[];
export const START_DELAY_MAX_SECONDS: number;
export const TASK_STATES: readonly OrchestratorTaskState[];
export const MESSAGE_KINDS: readonly OrchestratorMessageKind[];
export const MEMORY_GROUPS: readonly MemoryGroup[];
export const DEFAULT_ROLES: readonly OrchestratorRole[];
export const ORCHESTRATOR_DEFAULTS: Readonly<OrchestratorSettings>;

export function normalizeOrchestratorSettings(raw: unknown): OrchestratorSettings;
export function normalizeOrchestratorTask(raw: unknown): OrchestratorTask | null;
export function normalizeOrchestratorTasks(raw: unknown): OrchestratorTask[];
export function normalizeOrchestratorMessage(raw: unknown): OrchestratorMessage | null;
export function normalizeOrchestratorMessages(raw: unknown): OrchestratorMessage[];
export function normalizeMemoryNote(raw: unknown): OrchestratorMemoryNote | null;
export function normalizeOrchestratorMemory(raw: unknown): OrchestratorMemory;
export function isMemoryImporting(memory: OrchestratorMemory | null | undefined, now?: number): boolean;
export function titleFromPrompt(prompt: string): string;
export function keywordRoute(
  prompt: string,
  projects: readonly { path: string; name: string; hints: string | null }[],
): { projectPath: string; score: number; hit: string | null } | null;
export function activeRoles(roles: readonly OrchestratorRole[]): OrchestratorRole[];
export interface TaskChatSession {
  archived?: boolean;
  done_at?: number;
  orchestrator?: { blocked?: { reason: string; at: number } | null; column?: BoardColumn | null };
  summary?: { lastOutcome?: "completed" | "failed" | "cancelled"; lastAt?: number; pullRequests?: string[] };
}
export const TASK_BLOCKED_TOOL: "task_blocked";
export const TASK_BLOCKED_MAX: number;
export function taskBlockedReason(value: unknown): string | null;
export function taskBlockedText(session: TaskChatSession | null | undefined, running?: boolean): string | null;
export function needsYouLine(needs: readonly { task: { title: string }; detail: string }[]): string | null;
export function taskDoneAt(session: TaskChatSession | null | undefined, busy?: boolean): number | null;
export function taskSwept(
  session: TaskChatSession | null | undefined,
  options: { busy?: boolean; retentionHours: number; now?: number; outcome?: TaskOutcome },
): boolean;
export function roleById(roles: readonly OrchestratorRole[], id: string): OrchestratorRole | null;
export function boardColumn(input: {
  done: boolean;
  needsYou: boolean;
  pullRequest?: BoardPullRequest;
  finished?: boolean;
  active?: boolean;
  outcome?: TaskOutcome;
  placed?: BoardColumn | null;
  /** Its Chat offered designs and waits for the owner to pick one: a finished task without a PR then needs them. */
  picking?: boolean;
}): BoardColumn;
export function placedColumn(session: TaskChatSession | null | undefined): BoardColumn | null;
export function isIrreversible(input?: { tool?: string; command?: string; text?: string }): boolean;
export function autopilotPending(
  task: OrchestratorTask | null | undefined,
  run: { approvals?: readonly { requestId: string }[]; questions?: readonly { requestId: string }[]; answered?: Record<string, unknown> } | null | undefined,
  now?: number,
): OrchestratorAnswer | null;
export function isOrchestratorAnswer<T extends { context?: unknown }>(
  message: T,
): message is T & { context: { kind: "orchestrator-answer"; summary: string; summaries?: string[] } };
export function foldOrchestratorAnswers<E extends { message: { context?: unknown }; hidden?: true }>(entries: E[]): E[];
export function trustScore(entry: { answered: number; corrected: number } | undefined): number;
export function autopilotDecision(input: {
  mode: AutopilotMode;
  irreversible: boolean;
  confidence?: number;
  trust?: number;
}): "answer" | "veto" | "propose" | "ask";
export function recordTrust(
  trust: Record<string, { answered: number; corrected: number }>,
  kind: string,
  outcome: "answered" | "corrected",
): Record<string, { answered: number; corrected: number }>;
export function pickAccount(input: {
  mode: "least-used" | "project";
  accounts: readonly { id: string; usedPercent?: number | null; limited?: boolean }[];
  projectAccountId: string | null;
}): { accountId: string | null; reason: string };
export function pickComputer<T extends { id: string; online: boolean; local: boolean; cpu?: number; memoryFree?: number; agents?: number }>(input: {
  candidates: readonly T[];
  preferences: Record<string, ComputerPreference>;
}): (T & { score: number }) | null;
export function placesOnItsOwn(candidate: { id: string; local?: boolean }, preferences: Record<string, ComputerPreference> | undefined): boolean;

declare module "./model.ts" {
  interface AgentSession {
    /** An Angelo task: off the sidebar while `hidden`, on the account it picked per provider. Angelo's own Chat carries ASSISTANT_TASK_ID. */
    orchestrator?: {
      taskId: string;
      hidden: boolean;
      accounts?: Partial<Record<string, string>>;
      blocked?: { reason: string; at: number } | null;
      column?: BoardColumn | null;
    };
  }
}

export function taskLimitText(task: Pick<OrchestratorTask, "limit"> | null | undefined, now?: Date): string | null;

export interface DirectRunChat {
  kind: "direct";
  projectPath: string;
  sessionId: number;
  provider: OrchestratorProvider;
  model: string;
  effort?: string;
  fastMode: boolean;
  ultracode: boolean;
}

/** null when the message answered one of Angelo's ideas with a no. */
export type OrchestratorSendResult = OrchestratorTask | DirectRunChat | null;
