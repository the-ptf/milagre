import { useMemo } from "react";
import { useOpenPage } from "./panel-page";
import { sessionIdFromKey } from "@milagre/shared/agent-runs";
import { Text, View } from "react-native";
import { liveThoughtLine, loaderActivity } from "@milagre/shared/reply-parts";
import { currentActivityStep, stepDisplayTitle, waitingStepIds } from "@milagre/shared/tool-activity";
import { ActivityTitle } from "./activity-item";
import { useExpandReasoning, useToolCallDisplay } from "./chat-display-setting";
import { lineHeight, radius, type } from "./design-tokens";
import { ThinkingIndicator } from "./running-logo";
import { useRun } from "./session";
import { useTheme } from "./theme";

export function RunIndicator({ chatKey, startedAt, phase, model }: { chatKey: string; startedAt?: number; phase?: string | null; model: string }) {
  const { colors } = useTheme();
  const run = useRun(chatKey);
  const label = phase ?? (run?.waitingForSubagents ? "Waiting on subagents" : `Working with ${model}`);
  const showLabel = Boolean(phase);
  const since = startedAt ?? run?.startedAt;
  const openPage = useOpenPage();
  const onPress = () => openPage("/activity", { id: String(sessionIdFromKey(chatKey)), message: "run" }, "Activity");
  const [toolCallDisplay] = useToolCallDisplay();
  const [expandReasoning] = useExpandReasoning();
  const steps = useMemo(
    () => (run && !run.questions.length && toolCallDisplay !== "full" ? loaderActivity(run.text, run.steps, waitingStepIds(run.approvals)) : []),
    [run, toolCallDisplay],
  );
  if (!steps.length || showLabel) return <ThinkingIndicator label={label} showLabel={showLabel} startedAt={since} />;
  const running = steps.filter((step) => step.status === "running").length;
  const current = currentActivityStep(steps) ?? steps.at(-1);
  const title = running > 1 ? `Running ${running} calls` : current ? stepDisplayTitle(current, current.status === "running") : label;
  const caption = { color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 };
  const dot = <View style={{ width: 3, height: 3, borderRadius: radius.full, backgroundColor: colors.ink4 }} />;
  const thought = expandReasoning ? liveThoughtLine(steps) : "";
  const indicator = (
    <ThinkingIndicator
      label={`${title.replace(/`/g, "")}, ${steps.length === 1 ? "1 call" : `${steps.length} calls`}`}
      startedAt={since}
      onPress={onPress}
      detail={
        <>
          <View style={{ flexShrink: 1 }}>
            <ActivityTitle
              key={current?.id}
              title={title}
              shimmer={running > 0}
              style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}
            />
          </View>
          {running < steps.length || running < 2 ? (
            <>
              {dot}
              <Text style={caption}>{steps.length === 1 ? "1 call" : `${steps.length} calls`}</Text>
            </>
          ) : null}
          {dot}
        </>
      }
    />
  );
  if (!thought) return indicator;
  return (
    <View style={{ gap: 2 }}>
      <Text numberOfLines={3} style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1, paddingHorizontal: 4 }}>
        {thought}
      </Text>
      {indicator}
    </View>
  );
}
