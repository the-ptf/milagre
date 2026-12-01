import { Pressable, Text, View } from "react-native";
import { Comment01Icon } from "@hugeicons/core-free-icons";
import type { parseCommentReply } from "@milagre/shared/artifact";
import { over } from "@milagre/shared/themes";
import { openDesigns } from "./artifact";
import { Icon } from "./icons";
import { usePanelTabs } from "./panel-tabs";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";

let replyRequestId = 0;

/** The user's reply on one of their comments, as the Chat shows the message that carried it: the reply over the comment it answers. */
export function CommentReplyCard({ reply, chatId }: { reply: NonNullable<ReturnType<typeof parseCommentReply>>; chatId?: string }) {
  const { colors } = useTheme();
  const { client } = useSession();
  const openTab = usePanelTabs();
  const openable = !!client && !!chatId && !chatId.includes("#new:");
  const html = reply.design.format === "html";
  return (
    <Pressable
      accessibilityRole={openable ? "button" : undefined}
      accessibilityLabel={`Reply: ${reply.text}. On the comment: ${reply.said}`}
      disabled={!openable}
      onPress={() => {
        if (!client || !chatId) return;
        openDesigns(openTab, {
          hostId: client.url,
          chatId,
          id: reply.design.id,
          html,
          version: String(reply.design.version),
          comment: reply.id,
          requestId: String(++replyRequestId),
        });
      }}
      style={({ pressed }) => ({
        minWidth: 240,
        gap: space.sm,
        paddingHorizontal: space.xl,
        paddingVertical: space.lg,
        borderRadius: radius.sheet,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: pressed && openable ? over(colors.hover, colors.surface) : colors.surface,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Icon icon={Comment01Icon} tone="ink2" size={12} />
        <Text style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>Reply</Text>
      </View>
      <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
        {reply.text}
      </Text>
      <Text numberOfLines={2} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        {reply.said}
      </Text>
    </Pressable>
  );
}
