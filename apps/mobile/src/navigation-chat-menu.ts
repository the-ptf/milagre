import { useMemo } from "react";
import { Platform } from "react-native";
import { chatMenu } from "./chat-actions";
import { linkMenuSection } from "./chat-links";
import { useRenderValues } from "./render-values";
import type { RowProps } from "./navigation-row";
import type { ChatRowInputs, RowInputs } from "./navigation-row-inputs";

type MenuRow = RowProps<"chat"> & RowInputs & ChatRowInputs & { linked: readonly string[]; now: number };
const NO_MENU: ReturnType<typeof chatMenu> = [];

export function useNavigationChatMenu(row: MenuRow) {
  const { item, archiving, doneable, offerBeside, linked, now, worktree, linkedProjects, linkPath, snoozeMinutes, snoozePresets } = row;
  const { archived, done_at, parent, pinned, snoozed_until } = item.chat;
  const project = !item.home;
  const args = useRenderValues({
    chat: { archived, done_at, parent, pinned, snoozed_until },
    worktree: { path: worktree?.path, name: linkedProjects === undefined ? worktree?.name : undefined },
    linkPath,
    linkCount: linked.length,
    disabled: !!item.pending || archiving,
    offerBeside,
    project,
    doneable,
    snoozeMinutes,
    snoozePresets,
    library: project,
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
