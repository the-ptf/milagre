import { useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import {
  MORE_REACTIONS,
  QUICK_REACTIONS,
  ownReaction,
  reactionChips,
  reactionLabel,
  toggledReaction,
  type MessageReaction,
} from "@milagre/shared/orchestrator-reactions";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { ArrowTurnBackwardIcon, SmileIcon, SmilePlusIcon } from "./icon-data";
import { duration, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { useReducedMotion } from "./motion";
import { tap } from "./primitives/tap";
import { useTheme } from "./theme";
import { IconButton, pressStyle } from "./ui";

const EMOJI = 40;

function Choice({ emoji, picked, onPick }: { emoji: string; picked: boolean; onPick: (emoji: string) => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={emoji}
      accessibilityState={{ selected: picked }}
      onPress={() => {
        tap();
        onPick(emoji);
      }}
      style={({ pressed }) => [
        {
          width: EMOJI,
          height: EMOJI,
          borderRadius: radius.full,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: picked ? colors.accentTint : "transparent",
        },
        pressStyle({ pressed }),
      ]}
    >
      <Text style={{ fontSize: type.title2, lineHeight: EMOJI - 6 }}>{emoji}</Text>
    </Pressable>
  );
}

/** The quick set (thumbs up, thumbs down, heart, laugh, party) in a pill, and More for the rest; one choice closes it. */
function ReactionBar({ end, reactions, onPick }: { end: boolean; reactions: readonly MessageReaction[] | undefined; onPick: (emoji: string) => void }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [more, setMore] = useState(false);
  const mine = ownReaction(reactions);
  return (
    <Animated.View
      testID="reaction-bar"
      accessibilityLabel="Reactions"
      entering={reduced ? undefined : FadeIn.duration(duration.fast)}
      style={{
        alignSelf: end ? "flex-end" : "flex-start",
        maxWidth: EMOJI * 8 + space.xs * 2,
        padding: space.xs,
        gap: space.xs,
        borderRadius: more ? radius.card : radius.full,
        borderCurve: "continuous",
        backgroundColor: colors.surface,
        boxShadow: colors.shadowRaised,
      }}
    >
      <View style={{ flexDirection: "row" }}>
        {QUICK_REACTIONS.map((emoji) => (
          <Choice key={emoji} emoji={emoji} picked={mine === emoji} onPick={onPick} />
        ))}
        {more ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More emoji"
            onPress={() => setMore(true)}
            style={({ pressed }) => [{ width: EMOJI, height: EMOJI, alignItems: "center", justifyContent: "center" }, pressStyle({ pressed })]}
          >
            <Icon icon={SmilePlusIcon} tone="ink2" size={20} />
          </Pressable>
        )}
      </View>
      {more ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.xs }}>
          {MORE_REACTIONS.map((emoji) => (
            <Choice key={emoji} emoji={emoji} picked={mine === emoji} onPick={onPick} />
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}

/**
 * A message's actions, shown when its bubble is tapped (the phone's hover): React and Reply beside it, as on desktop.
 * React opens the reaction bar under them.
 */
function MessageReactActions({
  end,
  reactions,
  onReact,
  onReply,
  onClose,
}: {
  end: boolean;
  reactions: readonly MessageReaction[] | undefined;
  onReact: (emoji: string | null) => void;
  onReply?: () => void;
  onClose: () => void;
}) {
  const [bar, setBar] = useState(false);
  const react = <IconButton key="react" label="React" icon={SmileIcon} size={32} selected={bar} onPress={() => setBar((shown) => !shown)} />;
  const reply = onReply ? (
    <IconButton
      key="reply"
      label="Reply"
      icon={ArrowTurnBackwardIcon}
      size={32}
      onPress={() => {
        onClose();
        onReply();
      }}
    />
  ) : null;
  return (
    <View style={{ gap: space.xs }}>
      <View testID="message-actions" style={{ flexDirection: "row", alignSelf: end ? "flex-end" : "flex-start" }}>
        {end ? [reply, react] : [react, reply]}
      </View>
      {bar ? (
        <ReactionBar
          end={end}
          reactions={reactions}
          onPick={(emoji) => {
            onClose();
            onReact(toggledReaction(reactions, emoji));
          }}
        />
      ) : null}
    </View>
  );
}

const BADGE_LIFT = 14;

/** A bubble with room above it for its emoji badge, which overlaps its top corner: left on the owner's, right on Angelo's. */
export function Badged({ end, badge, style, children }: { end: boolean; badge?: ReactNode; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View style={[style, badge ? { paddingTop: BADGE_LIFT } : null]}>
      {children}
      {badge ? <View style={[{ position: "absolute", top: 0 }, end ? { left: -space.md } : { right: -space.md }]}>{badge}</View> : null}
    </View>
  );
}

/** A message's emoji as one round badge, one chip per emoji; the owner's own is tinted, and a tap puts or takes off theirs. */
export function ReactionBadge({ message, name, act }: { message: OrchestratorMessage; name: string; act: (method: string, args: unknown[]) => void }) {
  const { colors } = useTheme();
  const reactions = message.reactions;
  const chips = reactionChips(reactions);
  if (!chips.length) return null;
  const onReact = (emoji: string | null) => act("orchestrator:message:react", [message.id, emoji]);
  return (
    <View
      testID="reactions"
      style={{
        flexDirection: "row",
        gap: space.xxs,
        padding: space.xxs,
        borderRadius: radius.full,
        borderWidth: 2,
        borderColor: colors.canvas,
        backgroundColor: colors.surface,
        boxShadow: colors.shadowRaised,
      }}
    >
      {chips.map((chip) => (
        <Pressable
          key={chip.emoji}
          accessibilityRole="button"
          accessibilityLabel={reactionLabel(chip, name)}
          accessibilityState={{ selected: chip.mine }}
          hitSlop={6}
          onPress={() => onReact(toggledReaction(reactions, chip.emoji))}
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: space.xxs,
              minWidth: 28,
              height: 28,
              paddingHorizontal: chip.by.length > 1 ? space.sm : 0,
              borderRadius: radius.full,
              backgroundColor: chip.mine ? colors.accentTint : "transparent",
            },
            pressStyle({ pressed }),
          ]}
        >
          <Text style={{ fontSize: type.callout }}>{chip.emoji}</Text>
          {chip.by.length > 1 ? (
            <Text style={{ fontSize: type.caption2, fontWeight: "600", color: chip.mine ? colors.accentInk : colors.ink2 }}>{chip.by.length}</Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

/** Under a saved message of either side, while its bubble's tap shows them: its React and Reply actions. */
export function MessageReactions({
  message,
  act,
  open,
  onReply,
  onClose,
}: {
  message: OrchestratorMessage;
  act: (method: string, args: unknown[]) => void;
  open: boolean;
  onReply: () => void;
  onClose: () => void;
}) {
  if (!open) return null;
  const onReact = (emoji: string | null) => act("orchestrator:message:react", [message.id, emoji]);
  return <MessageReactActions end={message.role === "user"} reactions={message.reactions} onReact={onReact} onReply={onReply} onClose={onClose} />;
}
