import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import type { IdeaAction, OrchestratorIdea } from "@milagre/shared/orchestrator-ideas";

/** What the owner does to one message in Angelo's conversation. */
export interface OrchestratorMessagesBridge {
  /** Do it, Not now, Ask me tomorrow, Don't suggest like this, or Undo on the idea in Angelo's message `messageId`. */
  resolveIdea: (messageId: string, action: IdeaAction) => Promise<OrchestratorIdea | null>;
  /** The photos the owner sent with one Angelo message; empty once it has left the conversation. */
  readOrchestratorMessageImages: (messageId: string) => Promise<{ id: string; name: string; dataUrl: string }[]>;
  stopOrchestratorMessage: (messageId: string) => Promise<boolean>;
  /** Puts the owner's emoji on a message in Angelo's conversation, replacing theirs; null takes it off. */
  reactToOrchestratorMessage: (messageId: string, emoji: string | null) => Promise<OrchestratorMessage>;
}
