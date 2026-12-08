import { File02Icon } from "@hugeicons/core-free-icons";
import type { ChatDocumentsContext } from "@milagre/shared/chat-documents";
import { TranscriptDivider } from "../primitives/TranscriptDivider";

const VERBS = { attached: "attached", updated: "updated", detached: "detached" } as const;

export function DocumentsDivider({ context }: { context: ChatDocumentsContext }) {
  return <TranscriptDivider data-documents-divider icon={File02Icon} label={`Document ${VERBS[context.change]}: ${context.title || context.url}`} />;
}
