import { MAX_DOCUMENTS, notionDocumentUrl, type ChatDocument, type ChatDocumentsListing } from "@milagre/shared/chat-documents";

export type DocumentWarning = "no-connector" | "no-access";

export const documentLabel = (document: ChatDocument) => document.title || document.url;

export function documentWarning(document: ChatDocument, listing: Pick<ChatDocumentsListing, "connectors">): DocumentWarning | null {
  if (!listing.connectors.length) return "no-connector";
  return document.access === false ? "no-access" : null;
}

export function documentsCount(listing: Pick<ChatDocumentsListing, "documents" | "inherited">) {
  return new Set([...listing.documents, ...listing.inherited].map((document) => document.url)).size;
}

export function attachBlocker(listing: Pick<ChatDocumentsListing, "documents" | "connectors">, url: string): string | null {
  const canonical = notionDocumentUrl(url);
  if (!canonical) return "Paste a notion.so or notion.site page or database URL.";
  if (listing.documents.some((document) => document.url === canonical)) return null;
  if (listing.documents.length >= MAX_DOCUMENTS) return `A ${MAX_DOCUMENTS}-Document limit applies. Remove one first.`;
  if (!listing.connectors.length) return "Connect Notion first in Settings › Connectors.";
  return null;
}
