import type { DesignOption } from "./design-choice.d.mts";
import type { AgentSession, ChatMessage } from "./model.ts";

export interface ChatSummary {
  count: number;
  /** The first and last message in the Project's order: when the Chat started, and its latest activity. */
  firstId?: number;
  lastId?: number;
  /** When the Chat last got a message or a reply ended (ms since epoch); absent until that happens on a host that keeps it. */
  lastAt?: number;
  /** When the Chat got its first message (ms since epoch), so Chats of different Projects can be ordered by age; absent on a Chat that began before the host kept it. */
  firstAt?: number;
  /** The first line of the first thing the user wrote, which names a Chat that has no title. */
  titleLine?: string;
  /** How many images that first message carried, so `[Image #N]` in the title line is known to name them; absent when none or not counted. */
  titleImages?: number;
  lastOutcome?: "completed" | "failed" | "cancelled";
  pullRequests?: string[];
  /** The designs the Chat offered as options and the user hasn't picked from yet; absent when none waits. */
  designOptions?: DesignOption[];
  lastModel?: string;
  openHandoff?: number;
  /** The clientMessageId of the Chat's last few sends, so a window without messages finds the Chat its preview became. */
  clientMessageIds?: string[];
  /** The Linear issue the Chat's first message is the card of (key and workspace), so a comment on it finds the Chat. */
  linearIssue?: string;
  linearWorkspace?: string;
}

export function isGitNote(message: ChatMessage | undefined): boolean;
export function isNote(message: ChatMessage | undefined): boolean;
export function summarizeChat(messages: readonly ChatMessage[]): ChatSummary;
/** Whether two summaries say the same, so an unchanged Chat keeps its object. */
export function sameSummary(a: ChatSummary | undefined, b: ChatSummary | undefined): boolean;
/** The Chat's summary: the one the host keeps, else one made from its messages (an older host keeps none). */
export function chatSummary(session: Pick<AgentSession, "summary"> | undefined, messages?: readonly ChatMessage[]): ChatSummary;
