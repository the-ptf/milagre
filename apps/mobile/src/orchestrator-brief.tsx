import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { File01Icon, Tick02Icon } from "./icon-data";
import type { AgentModels } from "@milagre/shared/model";
import { checksEditable, type OrchestratorBrief, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { startLabel } from "@milagre/shared/orchestrator-thread";
import { providerName } from "@milagre/shared/providers";
import type { Client } from "./client";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { answerKey } from "./orchestrator-answers";
import { modelName, projectName } from "./orchestrator-board";
import { DoneWhen } from "./orchestrator-done-when";
import type { Projects } from "./orchestrator-cards";
import { bubbleRadius, useTicker } from "./orchestrator-thread";
import { replyAccessibility } from "./orchestrator-reply";
import { ProjectIcon } from "./project-icon";
import { useAnswers } from "./use-orchestrator-board";
import { fonts, useTheme } from "./theme";
import { PillButton, pressStyle } from "./ui";

type Act = (method: string, args: unknown[]) => void;

function where(task: OrchestratorTask, projects: Projects, models: AgentModels | null, hostName: string) {
  const computer = task.computer ?? (hostName || "this computer");
  const agent = task.provider ? `${providerName(task.provider)} on ${computer}` : computer;
  return [projectName(task.projectPath, projects), agent, task.model ? modelName(task.provider, task.model, models) : null].filter(Boolean).join(" · ");
}

function Countdown({ task, act }: { task: OrchestratorTask; act: Act }) {
  const { colors } = useTheme();
  const now = useTicker(1000);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.md, flexWrap: "wrap" }}>
      <PillButton title="Start now" size="small" onPress={() => act("orchestrator:task:start", [task.id])} />
      <PillButton title="Cancel" size="small" variant="secondary" onPress={() => act("orchestrator:task:cancel", [task.id])} />
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}
      >
        {startLabel(task, now)}
      </Text>
    </View>
  );
}

/** What the Orchestrator will send the agent: the summary, what it assumed, and the full prompt on request. */
export function BriefCard({
  brief,
  task,
  client,
  projects,
  models,
  hostName,
  act,
  onOpen,
  onReply,
}: {
  brief: OrchestratorBrief;
  task: OrchestratorTask | undefined;
  client: Client | null;
  projects: Projects;
  models: AgentModels | null;
  hostName: string;
  act: Act;
  onOpen?: () => void;
  onReply?: () => void;
}) {
  const { colors } = useTheme();
  const [full, setFull] = useState(false);
  const sending = useAnswers();
  const asking = task?.state === "needs-answer" && !sending.marks.has(answerKey({ task, ask: null, kind: "needs-answer" }));
  const title = brief.title ?? task?.title ?? "";
  const row = { flexDirection: "row", alignItems: "flex-start", gap: space.md, paddingVertical: space.xs } as const;
  const rowText = { flex: 1, color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline } as const;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: "94%",
        backgroundColor: colors.surface,
        borderRadius: bubbleRadius,
        borderCurve: "continuous",
        paddingHorizontal: space.lg,
        paddingVertical: space.lg,
      }}
    >
      <Pressable
        accessibilityRole={onOpen ? "button" : undefined}
        {...replyAccessibility(onReply)}
        disabled={!onOpen}
        onPress={onOpen}
        style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.md }, pressStyle({ pressed, kind: "row" })]}
      >
        {task?.projectPath ? <ProjectIcon client={client} path={task.projectPath} name={projectName(task.projectPath, projects)} size={24} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={2} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
            {title}
          </Text>
          {task ? (
            <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
              {where(task, projects, models, hostName)}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {brief.summary ? (
        <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, marginBottom: space.md }}>
          {brief.summary}
        </Text>
      ) : null}
      {brief.assumptions.length || asking ? (
        <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontWeight: "600", marginTop: space.sm }}>I assumed</Text>
      ) : null}
      {brief.assumptions.map((assumption) => (
        <View key={assumption} style={row}>
          <View style={{ paddingTop: space.xxs }}>
            <Icon icon={Tick02Icon} tone="green" size={16} />
          </View>
          <Text style={rowText}>{assumption}</Text>
        </View>
      ))}
      {asking && task.question ? (
        <View style={row}>
          <View style={{ width: 16, alignItems: "center", paddingTop: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} />
          </View>
          <Text style={rowText}>
            {`${task.question.text} `}
            <Text style={{ color: colors.orangeInk, fontWeight: "600" }}>Asked below</Text>
          </Text>
        </View>
      ) : null}
      <DoneWhen checks={brief.checks} editable={checksEditable(task)} onChange={(change) => task && act("orchestrator:task:checks", [task.id, change])} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: full }}
        onPress={() => setFull(!full)}
        hitSlop={6}
        style={({ pressed }) => [
          { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32, alignSelf: "flex-start", marginTop: space.sm },
          pressStyle({ pressed }),
        ]}
      >
        <Icon icon={File01Icon} tone="ink2" size={16} />
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
          {full ? "Hide the full prompt" : "See the full prompt"}
        </Text>
      </Pressable>
      {full ? (
        <Text
          selectable
          style={{
            marginTop: space.sm,
            padding: space.md,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: colors.field,
            color: colors.ink2,
            fontFamily: fonts.mono,
            fontSize: type.caption1,
            lineHeight: lineHeight.caption1,
          }}
        >
          {task?.prompt ?? brief.prompt}
        </Text>
      ) : null}
      {task?.state === "waiting" ? <Countdown task={task} act={act} /> : null}
    </View>
  );
}
