import { useMemo, useRef } from "react";
import { sessionIdFromKey } from "@milagre/shared/agent-runs";
import { chatMentionChoices } from "@milagre/shared/prompt-mentions";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { LinkChatSession, LinkState } from "@milagre/shared/model";
import type { TerminalPlace } from "../lib/terminal-actions";
import type { ChatMentionScope } from "./ChatMentions";
import { bridgeForKey } from "../lib/computer-bridge";
import { showNotice } from "../lib/notice";
import { requestAgentStart } from "../lib/chat-branch-events";
import { useLinkedWork } from "../lib/linked-work";
import type { Command } from "../lib/commands";
import { UI_COPY } from "@milagre/shared/model-copy";
import type { AgentsFamily } from "./agents/SubagentTrack";

/** What a Link Chat offers like a Project Chat: `@` mentions of the Link's other Chats, its Subchats, New Subchat and Run validation. */
export function useLinkChatExtras(state: LinkState, owner: string, sessionId: number | null, chatId: string | null, openChat: (id: number) => void) {
  const open = useRef(openChat);
  open.current = openChat;
  const mentionKey = JSON.stringify(chatMentionChoices(state));
  const mentionContext = useMemo<ChatMentionScope>(
    () => ({
      chats: JSON.parse(mentionKey) as ReturnType<typeof chatMentionChoices>,
      project: owner,
      currentId: sessionId ?? undefined,
      onOpen: (key) => open.current(sessionIdFromKey(key)),
    }),
    [mentionKey, owner, sessionId],
  );
  const chatCommands = useMemo<Command[]>(
    () =>
      chatId
        ? [
            {
              id: "new-subchat",
              label: "New Subchat",
              group: UI_COPY.currentChat,
              icon: "subchat",
              keywords: "agent delegate child chat",
              run: () => requestAgentStart(chatId, "subchat"),
            },
            {
              id: "validation",
              label: "Run validation",
              group: UI_COPY.currentChat,
              icon: "terminal",
              keywords: "test typecheck lint check build verify",
              run: () =>
                void bridgeForKey(owner)
                  .validation.run({ chatId })
                  .catch((error: unknown) => showNotice(ipcErrorMessage(error))),
            },
          ]
        : [],
    [owner, chatId],
  );
  const work = useLinkedWork();
  const agentsFamily = useMemo<AgentsFamily>(
    () => ({ sessions: state.sessions as unknown as AgentsFamily["sessions"], work, onOpenChat: (key) => open.current(sessionIdFromKey(key)) }),
    [state.sessions, work],
  );
  return { mentionContext, chatCommands, agentsFamily };
}

/** The Terminal places of a Link Chat: one per member Worktree it owns. */
export const linkTerminalPlaces = (session: LinkChatSession | undefined): TerminalPlace[] | undefined =>
  session?.worktrees.map((member) => ({
    path: member.worktreePath,
    label: member.alias ?? member.projectPath.split(/[\\/]/).findLast(Boolean) ?? member.worktreePath,
  }));

/** The sidebar's run marks from `runKeys`' newline-joined Chat keys. */
export function useRunMarks(keys: { running: string; waiting: string; asking: string }) {
  return useMemo(
    () => ({
      running: new Set(keys.running.split("\n").filter(Boolean)),
      waiting: new Set(keys.waiting.split("\n").filter(Boolean)),
      asking: new Set(keys.asking.split("\n").filter(Boolean)),
    }),
    [keys.running, keys.waiting, keys.asking],
  );
}
