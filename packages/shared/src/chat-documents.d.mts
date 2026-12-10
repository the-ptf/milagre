import type { ChatMessage } from "./model.ts";
export const MAX_DOCUMENTS: 20;
export const MAX_NOTE: 500;
export type ChatDocument = {
  connectorId: string;
  url: string;
  title: string;
  note?: string;
  access?: boolean;
  addedAt?: number;
  checkedAt?: number;
  inherited?: boolean;
};
export function notionDocumentUrl(value: unknown): string | null;
export function notionUrlIn(text: unknown): string | null;
export function mergeDocuments(own: ChatDocument[] | undefined, inherited: ChatDocument[] | undefined): ChatDocument[];
export function documentsDigest(documents: ChatDocument[]): string;
export function documentsBlock(documents: ChatDocument[], options?: { removed?: boolean }): string;
export type ChatDocumentsContext = { kind: "documents"; change: "attached" | "updated" | "detached"; url: string; title: string };
export type ChatDocumentTarget = { chatId: string; linkId?: undefined } | { linkId: string; chatId?: undefined };
export type ChatDocumentsListing = {
  chatId?: string;
  linkId?: string;
  documents: ChatDocument[];
  /** From the Chat's Named Link, read-only here. */
  inherited: ChatDocument[];
  connectors: { id: string; name: string; state: string }[];
  limit: number;
};
export type ChatDocumentsApi = {
  list: (request: ChatDocumentTarget) => Promise<ChatDocumentsListing>;
  attach: (request: ChatDocumentTarget & { url: string; note?: string; connectorId?: string }) => Promise<ChatDocumentsListing>;
  detach: (request: ChatDocumentTarget & { url: string }) => Promise<ChatDocumentsListing>;
  setNote: (request: ChatDocumentTarget & { url: string; note: string }) => Promise<ChatDocumentsListing>;
  /** `key` is the Chat key, or the Named Link's scope key when the link's own list changed. */
  onChanged?: (callback: (event: ChatDocumentsChange) => void) => () => void;
};
export type ChatDocumentsChange = { key: string; change: "attached" | "updated" | "detached"; url: string };
export function isDocumentsNote(message: ChatMessage | null | undefined): message is ChatMessage & { context: ChatDocumentsContext };
