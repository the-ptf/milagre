import { Text, View } from "react-native";
import { BubbleChatQuestionIcon } from "@hugeicons/core-free-icons";
import type { AnsweredQuestion } from "@milagre/shared/model";
import type { PromptPart } from "@milagre/shared/prompt-parts";
import { Icon } from "./icons";
import { promptAccessibilityLabel } from "./prompt-label";
import { promptPartNode, type PromptPartActions } from "./prompt-chip";
import { lineHeight, radius, type } from "./design-tokens";
import { useTheme } from "./theme";

export function AnswerCard({ answered, parts, actions }: { answered: AnsweredQuestion[]; parts: readonly PromptPart[][]; actions: PromptPartActions }) {
  const { colors } = useTheme();
  const title = answered.length === 1 ? "Answered the question" : `Answered ${answered.length} questions`;
  return (
    <View
      accessibilityLabel={title}
      style={{
        minWidth: 240,
        borderRadius: radius.sheet,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 16,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderColor: colors.line,
        }}
      >
        <Icon icon={BubbleChatQuestionIcon} tone="ink2" size={12} />
        <Text style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{title}</Text>
      </View>
      {answered.map((item, index) => (
        <View key={index} style={{ gap: 2, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: index ? 1 : 0, borderColor: colors.line }}>
          <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{item.question}</Text>
          <Text
            selectable
            accessibilityLabel={parts[index] && promptAccessibilityLabel(parts[index], actions.chatTitle)}
            style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}
          >
            {parts[index]?.map((part, at) => promptPartNode(part, at, actions)) ?? item.answers.join(", ")}
          </Text>
        </View>
      ))}
    </View>
  );
}
