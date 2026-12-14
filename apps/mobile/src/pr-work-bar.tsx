import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PullRequestRow } from "@milagre/shared/pull-request-list";
import { FileDiffIcon, Message01Icon, Wrench01Icon } from "./icon-data";
import { EdgeFade } from "./bottom-fade";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { GlassIconButton, PillButton, showActions } from "./ui";

export const WORK_BAR_HEIGHT = 88;

export type WorkAction = { id: string; title: string; run: () => void };

function CountBadge({ count }: { count: number }) {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: -space.xs,
        right: -space.xs,
        minWidth: 18,
        height: 18,
        paddingHorizontal: space.xs,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.ink,
      }}
    >
      <Text style={{ color: colors.onInk, fontSize: type.caption2, lineHeight: lineHeight.caption2, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {count}
      </Text>
    </View>
  );
}

/** The PR page's floating bar: the Chats on this PR, Work on PR with what a Chat can do for it, and a jump to its files. */
export function PrWorkBar({
  chats,
  actions,
  onOpenChat,
  onFiles,
}: {
  chats: PullRequestRow["chats"];
  actions: WorkAction[];
  onOpenChat: (chat: PullRequestRow["chats"][number]) => void;
  onFiles: () => void;
}) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, space.lg);
  return (
    <>
      <EdgeFade edge="bottom" height={WORK_BAR_HEIGHT + bottom} soft />
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.gutter,
        }}
      >
        <View style={{ width: 48 }}>
          {chats.length ? (
            <View>
              <GlassIconButton
                label={`${chats.length} ${chats.length === 1 ? "Chat" : "Chats"} on this PR`}
                systemImage="bubble.left.and.bubble.right"
                icon={Message01Icon}
                onPress={() =>
                  showActions({
                    title: "Chats on this PR",
                    actions: chats.map((chat) => ({ id: `${chat.computerId}|${chat.projectPath}|${chat.chatId}`, title: chat.title || "Untitled Chat" })),
                    onSelect: (id) => {
                      const chat = chats.find((entry) => `${entry.computerId}|${entry.projectPath}|${entry.chatId}` === id);
                      if (chat) onOpenChat(chat);
                    },
                  })
                }
              />
              <CountBadge count={chats.length} />
            </View>
          ) : null}
        </View>
        {actions.length ? (
          <PillButton
            title="Work on PR"
            icon={Wrench01Icon}
            onPress={() =>
              showActions({
                title: "Work on PR",
                actions: actions.map(({ id, title }) => ({ id, title })),
                onSelect: (id) => actions.find((action) => action.id === id)?.run(),
              })
            }
          />
        ) : (
          <View />
        )}
        <View style={{ width: 48, alignItems: "flex-end" }}>
          <GlassIconButton label="Changed files" systemImage="plus.forwardslash.minus" icon={FileDiffIcon} onPress={onFiles} />
        </View>
      </View>
    </>
  );
}
