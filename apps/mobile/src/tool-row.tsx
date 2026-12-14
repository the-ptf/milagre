import { stepDisplayTitle, stepDuration, stepSource } from "@milagre/shared/tool-activity";
import { useDisplayValue } from "./display-clock";
import { ActivityIcon } from "./activity-source";
import { StepOutput } from "./step-output";
import { AiBrainIcon, CommandLineIcon, File01Icon, FileEditIcon, Image01Icon, Search01Icon, Wrench01Icon, PaintBoardIcon, Pulse01Icon } from "./icon-data";
import type { ChatStep, StepKind } from "@milagre/shared/model";
import type { IconData } from "./icons";
import { ActivityItem } from "./activity-item";
import { Markdown } from "./markdown";
import { useExpandReasoning } from "./chat-display-setting";
import { SubagentStepRow, useStepSubagent } from "./subagent-step-row";

const icons: Record<StepKind, IconData> = {
  shell: CommandLineIcon,
  setup: CommandLineIcon,
  read: File01Icon,
  edit: FileEditIcon,
  search: Search01Icon,
  thinking: AiBrainIcon,
  image: Image01Icon,
  artifact: PaintBoardIcon,
  other: Wrench01Icon,
};

type ToolRowProps = {
  step: ChatStep;
  live: boolean;
  waiting: boolean;
  onPress?: () => void;
  expanded?: boolean;
};

export function ToolRow(props: ToolRowProps) {
  const subagent = useStepSubagent(props.step);
  return subagent ? <SubagentStepRow {...subagent} /> : <PlainToolRow {...props} />;
}

const NO_REASONING = "_The model didn't share its reasoning._";

function PlainToolRow({ step, live, waiting, onPress, expanded }: ToolRowProps) {
  const [expandReasoning] = useExpandReasoning();
  const running = live && step.status === "running";
  const duration = useDisplayValue(1000, (now) => stepDuration(step, now), running && step.startedAt != null);
  const pending = live && !!step.hasDetail && !step.detail;
  return (
    <ActivityItem
      title={stepDisplayTitle(step, running && !waiting, running && waiting)}
      icon={step.routine ? Pulse01Icon : icons[step.kind]}
      leading={step.source || stepSource(step).linear ? <ActivityIcon source={stepSource(step)} /> : undefined}
      summary={step.summary}
      duration={duration}
      error={step.error}
      status={running && waiting ? "Needs approval" : undefined}
      state={step.status === "failed" ? "failed" : running ? (waiting ? "waiting" : "running") : "idle"}
      note={[running && waiting ? "Waiting for approval" : "", step.note, pending && !onPress ? "Output appears when the turn finishes." : ""]
        .filter(Boolean)
        .join(" · ")}
      loading={!!step.hasDetail && !pending}
      expanded={expanded ?? (expandReasoning && step.kind === "thinking")}
      onPress={onPress}
    >
      {step.detail || step.input || step.kind === "thinking" ? (
        step.kind === "thinking" ? (
          <Markdown text={step.detail || (running ? "" : NO_REASONING)} streaming={running} />
        ) : (
          <StepOutput step={step} />
        )
      ) : undefined}
    </ActivityItem>
  );
}
