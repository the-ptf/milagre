import type { ChatMessage } from "@milagre/shared/model";
import { RELOAD_TEXT, isChatReload } from "@milagre/shared/chat-reload";
import { isDocumentsNote } from "@milagre/shared/chat-documents";
import { BookOpen01Icon, RefreshIcon } from "./icon-data";
import { TranscriptDivider } from "./ui";
import { documentChangeText } from "./chat-documents";

export const isNote = (message: ChatMessage) => isChatReload(message) || isDocumentsNote(message);

export function NoteDivider({ message }: { message: ChatMessage }) {
  const context = message.context;
  return context && typeof context === "object" && context.kind === "documents" ? (
    <TranscriptDivider label={documentChangeText(context)} icon={BookOpen01Icon} />
  ) : (
    <TranscriptDivider label={RELOAD_TEXT} icon={RefreshIcon} />
  );
}
