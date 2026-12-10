import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ArrowUp02Icon, Cancel01Icon, CommentAdd01Icon } from "./icon-data";
import { GlassSurface } from "./primitives/glass-surface";
import { BottomToast } from "./primitives/toast";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { tap } from "./ui";
import { pressStyle } from "./primitives/press-style";

const SENT_MS = 2400;

/**
 * The bar a viewer shows while it takes comments: a hint until there are drafts, then how many and Send, which hands all
 * of them to the agent in one message. Its X leaves comment mode and keeps the drafts.
 */
export function CommentBar({
  drafts,
  hint = "Tap, or hold and drag",
  onSend,
  onClose,
}: {
  drafts: number;
  hint?: string;
  onSend: () => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="toolbar"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        height: 48,
        paddingLeft: space.lg,
        paddingRight: space.xs,
        borderRadius: radius.full,
        borderCurve: "continuous",
      }}
    >
      <GlassSurface />
      <Icon icon={CommentAdd01Icon} size={18} tone="orange" />
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: drafts ? colors.ink : colors.ink2,
          fontSize: type.subheadline,
          lineHeight: lineHeight.subheadline,
          fontWeight: drafts ? "600" : "400",
        }}
      >
        {drafts ? `${drafts} ${drafts === 1 ? "draft" : "drafts"}` : hint}
      </Text>
      {drafts > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={drafts === 1 ? "Send the comment" : `Send ${drafts} comments`}
          onPress={() => {
            tap();
            onSend();
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: space.xs,
            height: 36,
            paddingHorizontal: space.md,
            borderRadius: radius.full,
            backgroundColor: colors.ink,
            ...pressStyle({ pressed, filled: true }),
          })}
        >
          <Icon icon={ArrowUp02Icon} size={16} color={colors.onInk} />
          <Text style={{ color: colors.onInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>Send</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop commenting"
        hitSlop={4}
        onPress={() => {
          tap();
          onClose();
        }}
        style={({ pressed }) => ({
          width: 40,
          height: 40,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radius.full,
          backgroundColor: pressed ? colors.hover : "transparent",
        })}
      >
        <Icon icon={Cancel01Icon} size={18} tone="ink2" />
      </Pressable>
    </View>
  );
}

/** "Sent N comments to the agent", shown for a moment after a Send. */
export function useSentToast() {
  const [sent, setSent] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((count: number) => {
    if (!count) return;
    clearTimeout(timer.current);
    setSent(count);
    timer.current = setTimeout(() => setSent(0), SENT_MS);
  }, []);
  const toast = (bottom: number) =>
    sent ? <BottomToast bottom={bottom} tone="success" ms={SENT_MS} text={`Sent ${sent} ${sent === 1 ? "comment" : "comments"} to the agent`} /> : null;
  return { show, toast };
}
