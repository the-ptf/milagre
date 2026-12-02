/** A `milagre://chat` link: the Project or Worktree folder, the Chat's number, and the paired computer's name if it names one. */
export type ChatLink = { projectPath: string; sessionId: number; computer?: string };
export type ChatLocation = { projectPath: string; sessionId: number } | { missing: "project" } | { missing: "chat"; projectPath: string };
export type LinkedChat<C> = { computer: C; projectPath: string; sessionId: number } | { error: string };
export function chatLink(link: ChatLink): string;
/** `null` for any other link; throws, with a message to show, for a `milagre://chat` link missing its Project or Chat. */
export function parseChatLink(input: string): ChatLink | null;
/** Asks each computer (the named one, or all of them in order) for the Chat, and says why when none has it. */
export function findLinkedChat<C extends { name: string }>(
  link: ChatLink,
  computers: readonly C[],
  locate: (computer: C, request: { path: string; sessionId: number }) => Promise<ChatLocation> | ChatLocation,
): Promise<LinkedChat<C>>;
