import { openDesignLibrary } from "../lib/design-library-page";
import { patchChatShowingDone } from "../lib/done-pending";
import { snoozeChat } from "../lib/snooze-pending";
import { projectOfKey, sessionIdFromKey } from "@milagre/shared/agent-runs";
import type { MilagreBridge } from "../electron";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { ChatRowActions } from "./sidebar/ChatRow";

export function linkConversationActions(bridge: MilagreBridge, owner: string, error: (text: string) => void, notice: (text: string) => void): ChatRowActions {
  const report = (cause: unknown) => error(ipcErrorMessage(cause));
  return {
    allowDeleteBeforeDone: true,
    onRename: (id, title) => void bridge.patchChat(owner, Number(id), { title }).catch(report),
    onDone: (id) => void patchChatShowingDone(owner, Number(id), { done: true, unread: false }).catch(report),
    onReopen: (id) => void patchChatShowingDone(owner, Number(id), { done: false }).catch(report),
    onSnooze: (id, until) => void snoozeChat(owner, Number(id), until).catch(report),
    onWake: (id) => void snoozeChat(owner, Number(id), null).catch(report),
    onReload: (id) =>
      void bridge
        .reloadChat(`${owner}#${id}`)
        .then(() => notice("Chat reloaded. Your next message starts a fresh agent."))
        .catch(report),
    onDesignLibrary: () => openDesignLibrary(owner),
  };
}

export function linkConversationTarget(owner: string, pick: (id: number) => void, open: (scope: string, id: number) => void) {
  return (key: string) => {
    const scope = projectOfKey(key);
    const id = sessionIdFromKey(key);
    if (scope === owner) pick(id);
    else open(scope, id);
  };
}
