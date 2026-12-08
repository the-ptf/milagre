import type { ReactNode } from "react";
import { isChatReload } from "@milagre/shared/chat-reload";
import type { ChatDocumentsContext } from "@milagre/shared/chat-documents";
import { ChatReloadDivider } from "./ChatReloadDivider";
import { DocumentsDivider } from "./documents/DocumentsDivider";

export function noteDivider(message: Parameters<typeof isChatReload>[0]): ReactNode {
  if (isChatReload(message)) return <ChatReloadDivider />;
  const context = (message?.context ?? undefined) as { kind?: string } | undefined;
  return context?.kind === "documents" ? <DocumentsDivider context={context as ChatDocumentsContext} /> : null;
}
