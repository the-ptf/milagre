import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { QuestionOptions } from "./composer-question";
import { lineHeight, radius, space, type } from "./design-tokens";
import { ArrowUp02Icon } from "./icon-data";
import { answerKey, sentAnswers } from "./orchestrator-answers";
import { bubbleRadius } from "./orchestrator-thread";
import { answerQuestion } from "./orchestrator-waiting-sheet";
import { useAnswers } from "./use-orchestrator-board";
import { useTheme } from "./theme";
import { ErrorNotice, IconButton } from "./ui";

const drafts = new Map<string, string>();

/** Forgets this computer's Other drafts for tasks the computer says stopped asking: answered, or cancelled. */
export function dropDrafts(host: string, ended: ReadonlySet<string>) {
  for (const draft of drafts.keys()) {
    const [owner, taskId] = draft.split("\n");
    if (owner === host && ended.has(taskId!)) drafts.delete(draft);
  }
}

/** The last option: a gray "Other" the owner types their own answer into, text only. Its draft outlives the row it sits under until it is sent. */
function OtherOption({ draft, index, busy, onSend }: { draft: string; index: number; busy: boolean; onSend: (text: string) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState(() => drafts.get(draft) ?? "");
  const edit = (next: string) => {
    setText(next);
    if (next) drafts.set(draft, next);
    else drafts.delete(draft);
  };
  const typed = text.trim();
  const send = () => {
    if (typed && !busy) onSend(typed);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 44, paddingHorizontal: 6 }}>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: radius.chip,
          borderCurve: "continuous",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.field,
        }}
      >
        <Text maxFontSizeMultiplier={1.3} style={{ color: colors.ink2, fontSize: type.caption1, fontWeight: "600" }}>
          {index + 1}
        </Text>
      </View>
      <TextInput
        accessibilityLabel="Other answer"
        placeholder="Other"
        placeholderTextColor={colors.ink3}
        value={text}
        editable={!busy}
        onChangeText={edit}
        returnKeyType="send"
        submitBehavior="blurAndSubmit"
        onSubmitEditing={send}
        style={{ flex: 1, paddingVertical: space.sm, color: colors.ink, fontSize: type.subheadline, fontWeight: "500" }}
      />
      {typed ? <IconButton label="Send answer" icon={ArrowUp02Icon} size={32} disabled={busy} onPress={send} /> : null}
    </View>
  );
}

/** The question Angelo asks before starting a task, answered right in the conversation: tap an option, or type one in Other. */
export function AskedQuestion({ host, task, answer }: { host: string; task: OrchestratorTask; answer: (taskId: string, label: string) => Promise<unknown> }) {
  const { colors } = useTheme();
  const sending = useAnswers();
  const key = answerKey({ task, ask: null, kind: "needs-answer" });
  const mark = sending.marks.get(key);
  if (!task.question || mark?.state === "sent") return null;
  const question = answerQuestion(task).questions[0]!;
  const draft = `${host}\n${task.id}\n${task.question.text}`;
  const send = async (label: string) => {
    if ((await sentAnswers.send(key, () => answer(task.id, label))) === null) drafts.delete(draft);
  };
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
      <View>
        {question.options.length ? (
          <QuestionOptions
            question={question}
            picked={[]}
            busy={mark?.state === "sending"}
            scrolls={false}
            divided={false}
            onChoose={(label) => void send(label)}
          />
        ) : null}
        <OtherOption draft={draft} index={question.options.length} busy={mark?.state === "sending"} onSend={(text) => void send(text)} />
      </View>
      {error ? <ErrorNotice message={error} /> : null}
    </View>
  );
}
