export type ReplyCardKind = "issue" | "event" | "message" | "pr" | "link" | "file";
export interface ReplyCard {
  kind: ReplyCardKind;
  title: string;
  detail?: string;
  status?: string;
  url?: string;
}
export interface ReplySource {
  title: string;
  url: string;
}
export const CARD_KINDS: readonly ReplyCardKind[];
export function normalizeReplyCards(raw: unknown): ReplyCard[];
export function replySources(text: string | null | undefined): ReplySource[];
export function normalizeReplySources(raw: unknown): ReplySource[];
