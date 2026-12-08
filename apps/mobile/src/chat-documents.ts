import { notionDocumentUrl, notionUrlIn, type ChatDocument, type ChatDocumentsContext, type ChatDocumentsListing } from "@milagre/shared/chat-documents";

export const documentLabel = (document: Pick<ChatDocument, "title" | "url">) => document.title || document.url;

export function documentChangeText(context: Pick<ChatDocumentsContext, "change" | "title" | "url">) {
  const verb = context.change === "attached" ? "attached" : context.change === "detached" ? "detached" : "updated";
  return `Document ${verb}: ${context.title || context.url}`;
}

export function documentCount(listing: Pick<ChatDocumentsListing, "documents" | "inherited"> | null | undefined) {
  if (!listing) return 0;
  const own = new Set(listing.documents.map((document) => document.url));
  return own.size + listing.inherited.filter((document) => !own.has(document.url)).length;
}

export function documentsBlockedReason(chat: { archived?: boolean; readOnlyReason?: string } | null | undefined) {
  if (chat?.readOnlyReason) return chat.readOnlyReason;
  return chat?.archived ? "Restore this Chat to change its Documents." : null;
}

export function documentsWarning(listing: Pick<ChatDocumentsListing, "documents" | "inherited" | "connectors"> | null | undefined) {
  if (!listing) return null;
  if (!listing.connectors.length) return "Connect Notion in Settings › Connectors to attach pages.";
  if ([...listing.documents, ...listing.inherited].some((document) => document.access === false))
    return "Notion can't open some pages. Share them with the connector in Notion.";
  return null;
}

export function pastedDocumentUrl(draft: string, attached: readonly Pick<ChatDocument, "url">[], dismissed: readonly string[]) {
  const url = notionUrlIn(draft);
  return url && !dismissed.includes(url) && !attached.some((document) => document.url === url) ? url : null;
}

export const attachableUrl = (text: string) => notionDocumentUrl(text);
