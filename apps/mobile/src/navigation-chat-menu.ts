import { useMemo } from "react";
import { Platform } from "react-native";
import { chatMenu } from "./chat-actions";
import { linkMenuSection } from "./chat-links";
import { isLinkScopeKey } from "@milagre/shared/chat-scopes";
import { useRenderValues } from "./render-values";
import type { RowProps } from "./navigation-row";

type MenuRow = RowProps<"chat"> & { archiving: boolean; doneable: boolean; offerBeside: boolean; linked: readonly string[]; now: number };
const NO_MENU: ReturnType<typeof chatMenu> = [];

export function useNavigationChatMenu(row: MenuRow) {
  const { item, copy, view, archiving, doneable, offerBeside, linked, now } = row;
  const { currentHostId, links, snoozeMinutes, snoozePresets, worktreeForLinks } = view;
  const { archived, done_at, parent, pinned, snoozed_until } = item.chat;
  const worktree = copy?.project.state.worktrees[item.chat.worktree_id];
  const project = !item.home;
  const args = useRenderValues({
    chat: { archived, done_at, parent, pinned, snoozed_until },
    worktree: { path: worktree?.path, name: copy?.project.link ? undefined : worktree?.name },
    linkPath: project && item.hostId === currentHostId && links.available ? worktreeForLinks(item.path, item.prPath)?.worktree_path : undefined,
    linkCount: linked.length,
    disabled: !!item.pending || archiving,
    offerBeside,
    project,
    doneable,
    snoozeMinutes,
    snoozePresets,
    library: project && !isLinkScopeKey(item.path),
    now: Platform.OS === "android" ? undefined : now || undefined,
  });
  return useMemo(() => {
    if (args.disabled) return NO_MENU;
    const build = () =>
      chatMenu(
        args.chat,
        args.worktree,
        linkMenuSection({ available: !!args.linkPath, worktreePath: args.linkPath, linked: args.linkCount }),
        args.offerBeside,
        args.project,
        args.doneable,
        args.snoozeMinutes,
        args.snoozePresets,
        args.library,
        args.now,
      );
    return Platform.OS === "android" ? build : build();
  }, [args]);
}
