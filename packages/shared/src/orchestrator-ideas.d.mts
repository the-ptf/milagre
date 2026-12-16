export type IdeaStatus = "open" | "accepted" | "dismissed" | "later" | "never";
export type IdeaSource = "follow-up" | "scout";
/** What the owner does to an idea: Do it, Not now, Ask me tomorrow, Don't suggest like this, or Undo. */
export type IdeaAction = "accept" | "dismiss" | "later" | "never" | "undo";

/** An idea Angelo posted as one of its messages. */
export interface OrchestratorIdea {
  id: string;
  /** One line: the task's title and the notification's. */
  title: string;
  /** What the task is told when the owner says Do it. */
  brief: string;
  /** A few words after the Project's name: where it is or since when, such as "failing since 07:12". */
  detail: string | null;
  /** What it came after, for the "Idea · after …" label: the PR (#1702) or the task's title. */
  after: string | null;
  status: IdeaStatus;
  source: IdeaSource;
  projectPath: string | null;
  /** The task whose follow-up review found it. */
  fromTaskId: string | null;
  /** The task Do it started. */
  taskId: string | null;
  /** When "Ask me tomorrow" asks again. */
  askAt: number | null;
}

export interface HeldIdea extends OrchestratorIdea {
  text: string;
  showAt: number;
  /** Put off with "Ask me tomorrow": asked again at `showAt`, not sooner. */
  again?: boolean;
}

/** An idea Angelo posted: the day's count and the titles it won't propose again. */
export interface RecentIdea {
  title: string;
  projectPath: string | null;
  at: number;
}

export interface OrchestratorIdeas {
  /** Ideas waiting for quiet hours to end or for tomorrow, and the ones the owner put off until tomorrow. */
  held: HeldIdea[];
  recent: RecentIdea[];
  /** The "Daily scout" Routine the ideasScout setting keeps, or null. */
  scoutRoutineId: string | null;
}

export interface IdeaQuietHours {
  from: number;
  to: number;
}

export interface IdeaSettings {
  /** After a task's turn ends, it looks once for related work and proposes it as an idea. */
  ideasFollowUps: boolean;
  /** Every morning a read-only scout of the owner's Projects proposes up to three ideas, through a Routine named "Daily scout". */
  ideasScout: boolean;
  /** At most this many new ideas a day; past it they wait for tomorrow. */
  ideasPerDay: number;
  /** Local hours, from and to, when ideas wait and nothing notifies; null when off. */
  ideasQuiet: IdeaQuietHours | null;
  ideasNotify: boolean;
  /** Calls and Glasses mode bring up an open idea once nothing else waits on the owner. */
  ideasVoice: boolean;
}

export const IDEA_STATUSES: readonly IdeaStatus[];
export const IDEA_SOURCES: readonly IdeaSource[];
export const IDEA_ACTIONS: readonly IdeaAction[];
export const IDEA_SPOKEN: Readonly<Record<"en" | "pt", Readonly<{ yes: string; no: string }>>>;
export const IDEAS_PER_DAY: readonly number[];
export const IDEA_TOOL: "orchestrator_propose_idea";
/** New ideas wait in line up to this many; past it Angelo turns new ones away. */
export const IDEAS_WAITING_MAX: number;
export const IDEA_DEFAULTS: Readonly<IdeaSettings>;

export function normalizeIdea(raw: unknown): OrchestratorIdea | null;
export function normalizeHeldIdea(raw: unknown): HeldIdea | null;
export function normalizeOrchestratorIdeas(raw: unknown): OrchestratorIdeas;
export function normalizeIdeaSettings(value: Record<string, unknown>): IdeaSettings;
/** What the label above an idea reads: "Idea · from the morning scout", "Idea · after #1702" or "Idea". */
export function ideaLabel(idea: Pick<OrchestratorIdea, "source" | "after">): string;
export function inQuietHours(quiet: IdeaQuietHours | null, at: number): boolean;
export function ideaShowAt(quiet: IdeaQuietHours | null, at: number): number;
export function ideaTomorrow(quiet: IdeaQuietHours | null, at: number): number;
export function startOfDay(at: number, days?: number): number;
export function ideaReply(said: string, options?: { quoted?: boolean }): { action: "accept"; rest: string } | { action: "dismiss"; rest: "" } | null;
export function sameIdea(a: Pick<RecentIdea, "title" | "projectPath">, b: Pick<RecentIdea, "title" | "projectPath">): boolean;
export function takesIdeas(settings: IdeaSettings & { enabled: boolean }, source: IdeaSource): boolean;
