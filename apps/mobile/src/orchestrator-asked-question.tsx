import { Pressable, Text, View } from "react-native";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { QuestionOptions } from "./composer-question";
import { lineHeight, radius, space, type } from "./design-tokens";
import { PencilEdit02Icon } from "./icon-data";
import { Icon } from "./icons";
import { answerKey, sentAnswers } from "./orchestrator-answers";
import { bubbleRadius } from "./orchestrator-thread";
import { answerQuestion } from "./orchestrator-waiting-sheet";
import { useAnswers } from "./use-orchestrator-board";
import { useTheme } from "./theme";
import { ErrorNotice, pressStyle } from "./ui";

/** The question Angelo asks before starting a task, answered right in the conversation: tap an option, or reply with your own. */
export function AskedQuestion({
  task,
  answer,
  onType,
}: {
  task: OrchestratorTask;
  answer: (taskId: string, label: string) => Promise<unknown>;
  onType?: () => void;
}) {
  const { colors } = useTheme();
  const sending = useAnswers();
  const key = answerKey({ task, ask: null, kind: "needs-answer" });
  const mark = sending.marks.get(key);
  if (!task.question || mark?.state === "sent") return null;
  const question = answerQuestion(task).questions[0]!;
  const error = sending.errors.get(key);
  return (
    <View
      accessibilityLabel={`${task.title}: ${task.question.text}`}
      style={{
        alignSelf: "flex-start",
        width: "94%",
        backgroundColor: colors.surface,
        borderRadius: bubbleRadius,
        borderCurve: "continuous",
        paddingHorizontal: space.lg,
        paddingTop: space.lg,
        paddingBottom: space.sm,
        gap: space.xs,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} />
        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
          Before I start: {task.title}
        </Text>
      </View>
      <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>
        {task.question.text}
      </Text>
      {question.options.length ? (
        <QuestionOptions
          question={question}
          picked={[]}
          busy={mark?.state === "sending"}
          scrolls={false}
          onChoose={(label) => void sentAnswers.send(key, () => answer(task.id, label))}
        />
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
      {onType ? (
        <Pressable
          accessibilityRole="button"
          onPress={onType}
          hitSlop={6}
          style={({ pressed }) => [
            { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 36, alignSelf: "flex-start" },
            pressStyle({ pressed }),
          ]}
        >
          <Icon icon={PencilEdit02Icon} tone="ink2" size={16} />
          <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Type your own answer</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
