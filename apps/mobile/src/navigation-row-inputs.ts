import { projectOfKey } from "@milagre/shared/agent-runs";
import type { ProjectCopy } from "./all-computers-store";
import { chatsGroupNeedsAttention } from "./chats-group";
import { keepsDone, retentionOf } from "./done-retention";
import type { ChatRow, Row } from "./navigation-build";
import type { RowView } from "./navigation-row";
import { sameRenderValues } from "./render-values";
import { canOpenBeside } from "./split-chats";

function chatInputs(item: ChatRow, view: RowView, copy: ProjectCopy | undefined) {
  const { currentHostId, currentPath, activeChatId, openRoot, wide, beside, archivingChats, archiveRequests, links, worktreeForLinks } = view;
  const { hostId, path, chat } = item;
  const here = currentHostId === hostId;
  const open = here && currentPath === path && activeChatId !== undefined;
  const isBeside = wide && activeChatId !== undefined && beside?.hostId === hostId && beside.projectPath === path && beside.chatId === chat.id;
  const standIn = (!!item.family?.folded && here && openRoot === `${path}#${chat.id}`) || (open && !!item.folded?.chats.includes(activeChatId));
  const worktree = copy?.project.state.worktrees[chat.worktree_id];
  return {
    offerBeside: canOpenBeside(
      { hostId, projectPath: path, chatId: chat.id, archived: chat.archived, offline: item.reach === "offline" },
      { wide, hostId: currentHostId, projectPath: currentPath, chatId: activeChatId },
      beside,
    ),
    selected: (open && activeChatId === chat.id) || isBeside || standIn,
    archiving: archivingChats.has(`${copy?.project.path ?? path}#${chat.id}`) && (here || archiveRequests.has(`${hostId}|${path}#${chat.id}`)),
    worktree: worktree && { path: worktree.path, name: worktree.name, diff: worktree.diff },
    linkedProjects: copy?.project.link?.projects.length,
    linkPath: !item.home && here && links.available ? worktreeForLinks(path, item.prPath)?.worktree_path : undefined,
  };
}

function needsAttention(item: Row, { attention, currentHostId }: RowView) {
  if (item.kind === "chatsGroup") return chatsGroupNeedsAttention(item.homes, currentHostId, attention.map(projectOfKey));
  return item.kind === "project" && item.hostId === currentHostId && attention.some((key) => projectOfKey(key) === item.path);
}

/** Everything a row draws besides its own item. A row redraws only when one of these changes, so it is handed nothing else. */
export function rowInputs(item: Row, view: RowView, copy: ProjectCopy | undefined) {
  const hostId = "hostId" in item ? item.hostId : undefined;
  return {
    actions: view.actions,
    toggleSearchArchived: view.toggleSearchArchived,
    client: hostId === undefined ? null : view.clientOf(hostId),
    busy: item.kind !== "chat" && view.busy,
    here: hostId !== undefined && hostId === view.currentHostId,
    background: view.background,
    selectedFill: view.selectedFill,
    rowShow: view.rowShow,
    chatList: view.chatList,
    snoozeMinutes: view.snoozeMinutes,
    snoozePresets: view.snoozePresets,
    loaded: !!copy,
    doneable: hostId !== undefined && keepsDone(view.doneHours, hostId),
    retentionHours: item.kind === "done" ? retentionOf(view.doneHours, item.hostId) : undefined,
    needsAttention: needsAttention(item, view),
    unsaved: item.kind === "project" && !!copy?.project.state.persistence,
    chat: item.kind === "chat" ? chatInputs(item, view, copy) : undefined,
  };
}
export type RowInputs = ReturnType<typeof rowInputs>;
export type ChatRowInputs = NonNullable<RowInputs["chat"]>;

export function sameRowInputs({ client, actions, ...left }: RowInputs, { client: nextClient, actions: nextActions, ...right }: RowInputs) {
  return client === nextClient && actions === nextActions && sameRenderValues(left, right);
}
