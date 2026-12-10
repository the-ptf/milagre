import { useMemo, useRef } from "react";
import { sessionIdFromKey } from "@milagre/shared/agent-runs";
import { chatMentionChoices } from "@milagre/shared/prompt-mentions";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { LinkChatSession, LinkState, OpenLink } from "@milagre/shared/model";
import type { TerminalPlace } from "../lib/terminal-actions";
import type { ChatMentionScope } from "./ChatMentions";
import { bridgeForKey } from "../lib/computer-bridge";
import { showNotice } from "../lib/notice";
import { requestAgentStart } from "../lib/chat-branch-events";
import { useLinkedWork } from "../lib/linked-work";
import type { Command } from "../lib/commands";
import { UI_COPY } from "@milagre/shared/model-copy";
import type { AgentsFamily } from "./agents/SubagentTrack";
import { scopeKey } from "@milagre/shared/chat-scopes";
import type { ChatsHome } from "@milagre/shared/chats-home";
import type { DraftStore } from "../lib/draft-store";
import type { createScopeDrafts } from "../lib/link-scope";
import type { ChatComposerProps } from "./composer/chat-composer-props";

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

/** Opens a new Chat in the scope `key`. Once it shows, it calls `takeDraft` for the text to start with, or keeps its own draft when that is empty. */
export type NewChatInScope = (key: string, takeDraft?: () => string, home?: Pick<ChatsHome, "exists">) => void;

type LinkNewChat = { opened: OpenLink; draftStore: DraftStore; drafts: ReturnType<typeof createScopeDrafts>; onNewChatInScope?: NewChatInScope };

/**
 * A Link's composer props. Its new Chat has the heading a Project's has: the Link's name, and a picker that starts the new Chat
 * in another Project or Link instead. The typed text leaves the Link only when the destination shows.
 */
export function linkComposer({ opened, draftStore, drafts, onNewChatInScope }: LinkNewChat): Pick<ChatComposerProps, "scopeKind" | "newChatProject"> {
  const scope = { kind: "link" as const, linkId: opened.link.id };
  const takeDraft = () => {
    const text = draftStore.get();
    if (!text) return "";
    draftStore.set("");
    drafts.save(scope, { text: "", sessionId: null });
    return text;
  };
  const move = onNewChatInScope && ((to: string, home?: Pick<ChatsHome, "exists">) => onNewChatInScope(to, takeDraft, home));
  const key = scopeKey(scope);
  return {
    scopeKind: "link",
    newChatProject: {
      key,
      name: opened.link.name,
      link: { id: opened.link.id, projects: opened.projects.map((project) => project.name) },
      onChange: move,
      onLinkPick: move && ((id) => move(scopeKey({ kind: "link", linkId: id }))),
    },
  };
}
