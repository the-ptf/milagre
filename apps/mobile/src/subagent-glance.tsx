import { useEffect, useRef, useState } from "react";
import { useDisplayNow } from "./display-clock";
import { formatElapsed } from "@milagre/shared/display-clock";
import { isSubagentSummary } from "@milagre/shared/subagent-transcript";
import { Pressable, Text, View } from "react-native";
import { withAlpha } from "@milagre/shared/themes";
import {
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  CommandLineIcon,
  File01Icon,
  Image01Icon,
  PencilEdit01Icon,
  ScrollIcon,
  Search01Icon,
  Tick02Icon,
  WrenchIcon,
} from "@hugeicons/core-free-icons";
import { subagentActivityLabel } from "@milagre/shared/agent-activity";
import { agentByline, subagentKind } from "@milagre/shared/agents-pill";
import { subagentState } from "@milagre/shared/subagent-identity";
import { SubagentFace } from "./subagent-face";
import type { AgentTask, ModelProvider, Subagent, ToolCategory } from "@milagre/shared/model";
import { qaPersona, qaPersonaMood, type QaPersona } from "@milagre/shared/qa-personas";
import { PersonaAvatar } from "./persona-avatar";
import { lastSaid, planCounts, plainTitle, subagentOutcome, subagentSteps, toolChips, toolSummary, type SubagentStep } from "@milagre/shared/subagent-glance";
import { Icon, SpinnerRing, type IconData } from "./icons";
import { hitSlopFor, lineHeight, radius, type } from "./design-tokens";
import { fonts, useTheme } from "./theme";
import { pressStyle, SectionLabel, useStyles } from "./ui";

const chipIcons: Record<ToolCategory, IconData> = {
  commands: CommandLineIcon,
  images: Image01Icon,
  reads: File01Icon,
  searches: Search01Icon,
  edits: PencilEdit01Icon,
  other: WrenchIcon,
};
const PHASES = new Set(["Responding", "Thinking", "Finished"]);
const entries = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

export const subagentRunning = (agent: Subagent) => ["initializing", "running", "waiting"].includes(agent.status);

export function elapsed(agent: Subagent, now: number) {
  return formatElapsed((agent.endedAt ?? now) - agent.startedAt);
}

function useWholeSubagent(agent: Subagent, read: () => Promise<Subagent>): Subagent {
  const [whole, setWhole] = useState<Subagent | null>(null);
  const summary = isSubagentSummary(agent);
  const partial = summary || (typeof agent.transcriptLength === "number" && agent.transcriptLength > agent.transcript.length);
  const length = agent.transcriptLength ?? agent.transcript.length;
  const reading = useRef({ last: 0, read });
  useEffect(() => {
    reading.current.read = read;
  }, [read]);
  useEffect(() => {
    if (!partial) return;
    let live = true;
    const wait = Math.max(0, reading.current.last + 2000 - Date.now());
    const timer = setTimeout(() => {
      reading.current.last = Date.now();
      reading.current.read().then(
        (result) => live && setWhole(result),
        () => {},
      );
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [partial, length, agent.id]);
  if (!partial || !whole || whole.id !== agent.id) return agent;
  if (summary) return { ...whole, archived: agent.archived };
  return { ...agent, transcript: whole.transcript.length >= agent.transcript.length ? whole.transcript : agent.transcript, transcriptLength: undefined };
}

export function useClock(running: boolean) {
  return useDisplayNow(1000, running);
}

const BODY = { fontSize: type.subheadline, lineHeight: lineHeight.subheadline } as const;
const FOOTNOTE = { fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;

function useText() {
  const { colors } = useTheme();
  return { colors, label: [useStyles().footnote, { fontWeight: "500" as const }] };
}

function QaTag({ persona }: { persona: QaPersona }) {
  return (
    <View style={{ borderRadius: radius.chip, borderCurve: "continuous", paddingHorizontal: 6, paddingVertical: 2, backgroundColor: persona.tint }}>
      <Text style={{ color: persona.ink, fontSize: type.caption2, lineHeight: lineHeight.caption2, fontWeight: "600" }}>QA</Text>
    </View>
  );
}

function PersonaCard({ persona }: { persona: QaPersona }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 12, padding: 16, borderRadius: radius.card, borderCurve: "continuous", backgroundColor: persona.tint }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <PersonaAvatar persona={persona} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: persona.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600" }}>{persona.title}</Text>
          <Text style={{ color: persona.ink, ...BODY }}>{persona.tagline}</Text>
        </View>
      </View>
      {persona.chips && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {persona.chips.map((chip) => (
            <Text
              key={chip}
              style={{
                color: persona.ink,
                ...FOOTNOTE,
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: radius.chip,
                overflow: "hidden",
                backgroundColor: withAlpha(colors.onMedia, 0.6),
              }}
            >
              {chip}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

/** The subagents a row's agent started: how many, whether they're folded away and what's going on inside. */
export type SubagentBranch = { count: number; folded: boolean; hidden?: "running" | "failed"; onToggle: () => void };

function BranchChip({ branch, title }: { branch: SubagentBranch; title: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${branch.folded ? "Show" : "Hide"} the ${branch.count} ${branch.count === 1 ? "subagent" : "subagents"} ${title} started`}
      accessibilityState={{ expanded: !branch.folded }}
      hitSlop={hitSlopFor(24)}
      onPress={branch.onToggle}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        minHeight: 24,
        paddingHorizontal: 6,
        borderRadius: radius.chip,
        borderCurve: "continuous",
        backgroundColor: pressed ? colors.hover2 : colors.hover,
      })}
    >
      {branch.folded && branch.hidden === "running" && <SpinnerRing size={12} />}
      {branch.folded && branch.hidden === "failed" && <Icon icon={AlertCircleIcon} tone="red" size={12} />}
      <Text style={{ color: colors.ink2, ...FOOTNOTE, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{branch.count}</Text>
      <Icon icon={branch.folded ? ArrowRight01Icon : ArrowDown01Icon} tone="ink2" size={16} />
    </Pressable>
  );
}

export function SubagentRow({
  agent,
  provider,
  now,
  onPress,
  branch,
}: {
  agent: Subagent;
  provider: ModelProvider;
  now: number;
  onPress: () => void;
  branch?: SubagentBranch;
}) {
  const { colors } = useTheme();
  const running = subagentRunning(agent);
  const counts = planCounts(agent.tasks);
  const said = agent.progress?.said ?? lastSaid(subagentSteps(agent.transcript));
  const needs = subagentState(agent) === "needs";
  const line = needs
    ? "Waiting for your approval"
    : running
      ? (said ?? subagentActivityLabel(agent))
      : (subagentOutcome(agent.transcript) ?? said ?? subagentActivityLabel(agent));
  const meta = [counts ? `${counts.done} of ${counts.total}` : agent.progress?.steps ? `Step ${agent.progress.steps}` : "", toolSummary(agent.progress?.tools)]
    .filter(Boolean)
    .join(" · ");
  const persona = qaPersona(agent);
  const byline = persona ? undefined : agentByline({ type: "subagent", key: agent.id, kind: subagentKind(agent), agent }, provider);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${persona ? `${persona.name} QA persona, ${agent.title}` : `${agent.title}, ${byline}`}. ${subagentActivityLabel(agent)}. ${line}`}
      accessibilityHint="Opens what this subagent is doing"
      accessibilityState={branch ? { expanded: !branch.folded } : undefined}
      accessibilityActions={branch ? [{ name: "toggle", label: branch.folded ? "Show the subagents it started" : "Hide the subagents it started" }] : undefined}
      onAccessibilityAction={branch ? (event) => event.nativeEvent.actionName === "toggle" && branch.onToggle() : undefined}
      onPress={onPress}
      style={({ pressed }) => [{ flex: 1, flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 12 }, pressStyle({ pressed, kind: "row" })]}
    >
      {persona ? (
        <PersonaAvatar persona={persona} size={36} mood={qaPersonaMood(agent)} />
      ) : (
        <View style={{ paddingTop: 2 }}>
          <SubagentFace agent={agent} provider={provider} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: persona ? "center" : "baseline", gap: 8 }}>
          <Text
            numberOfLines={1}
            style={{
              flex: persona ? undefined : 1,
              flexShrink: 1,
              color: running ? colors.ink : colors.ink2,
              fontSize: type.body,
              lineHeight: lineHeight.body,
              fontWeight: "600",
            }}
          >
            {persona?.name ?? agent.title}
          </Text>
          {persona && (
            <>
              <QaTag persona={persona} />
              <View style={{ flex: 1 }} />
              {running ? <SpinnerRing size={16} /> : agent.status === "failed" && <Icon icon={AlertCircleIcon} tone="red" size={16} />}
            </>
          )}
          <Text style={{ color: colors.ink3, ...FOOTNOTE, fontVariant: ["tabular-nums"] }}>{elapsed(agent, now)}</Text>
        </View>
        {!!byline && (
          <Text numberOfLines={1} style={{ color: colors.ink3, ...FOOTNOTE }}>
            {byline}
          </Text>
        )}
        {!!line && (
          <Text numberOfLines={2} style={{ color: needs ? colors.orangeInk : running ? colors.ink2 : colors.ink3, ...BODY }}>
            {line}
          </Text>
        )}
        {(!!meta || branch) && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, color: colors.ink3, ...FOOTNOTE }}>
              {meta}
            </Text>
            {branch && <BranchChip branch={branch} title={agent.title} />}
          </View>
        )}
      </View>
      <View style={{ height: 22, justifyContent: "center" }}>
        <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
      </View>
    </Pressable>
  );
}

function StepNumber({ value, current }: { value: number; current?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        minWidth: 20,
        minHeight: 20,
        borderRadius: radius.chip,
        borderCurve: "continuous",
        paddingHorizontal: 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: current ? colors.hover2 : colors.hover,
      }}
    >
      <Text
        maxFontSizeMultiplier={1.3}
        style={{ color: current ? colors.ink2 : colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontVariant: ["tabular-nums"] }}
      >
        {value}
      </Text>
    </View>
  );
}

function ToolChips({ counts }: { counts?: SubagentStep["tools"] }) {
  const { colors } = useTheme();
  const chips = toolChips(counts);
  if (!chips.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {chips.map((chip) => (
        <View
          key={chip.category}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            borderRadius: radius.chip,
            borderCurve: "continuous",
            paddingHorizontal: 6,
            paddingVertical: 2,
            backgroundColor: colors.hover,
          }}
        >
          <Icon icon={chipIcons[chip.category]} tone="ink3" size={12} />
          <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{chip.label}</Text>
        </View>
      ))}
    </View>
  );
}

function PlanList({ tasks, said, tool }: { tasks: AgentTask[]; said?: string; tool?: string }) {
  const { colors } = useTheme();
  const counts = planCounts(tasks)!;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <SectionLabel flush>Plan</SectionLabel>
        <Text style={{ color: colors.ink3, ...FOOTNOTE, fontVariant: ["tabular-nums"] }}>
          {counts.done} of {counts.total} done
        </Text>
      </View>
      {tasks.map((task, index) => {
        const current = task.status === "in_progress";
        return (
          <View
            key={task.id}
            accessibilityLabel={`${task.status === "completed" ? "Done" : current ? "In progress" : "Next"}: ${current && task.activeForm ? task.activeForm : task.content}`}
            style={[
              { gap: 8, padding: 8, marginHorizontal: -8, borderRadius: radius.card, borderCurve: "continuous", borderWidth: 1, borderColor: "transparent" },
              current && { backgroundColor: colors.hover, borderColor: colors.lineStrong },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
              <StepNumber value={index + 1} current={current} />
              <Text
                style={{
                  flex: 1,
                  color: task.status === "completed" ? colors.ink3 : current ? colors.ink : colors.ink2,
                  fontSize: current ? type.body : type.subheadline,
                  fontWeight: current ? "600" : "400",
                  lineHeight: current ? lineHeight.body : lineHeight.subheadline,
                }}
              >
                {current && task.activeForm ? task.activeForm : task.content}
              </Text>
              <View style={{ width: 16, height: 20, alignItems: "center", justifyContent: "center" }}>
                {current ? (
                  <SpinnerRing size={16} />
                ) : task.status === "completed" ? (
                  <Icon icon={Tick02Icon} tone="ink3" size={16} />
                ) : (
                  <View style={{ width: 12, height: 12, borderRadius: radius.full, borderWidth: 1.5, borderColor: colors.lineStrong }} />
                )}
              </View>
            </View>
            {current && (!!said || !!tool) && (
              <View style={{ paddingLeft: 32, gap: 4 }}>
                {!!said && <Text style={{ color: colors.ink2, ...BODY }}>{said}</Text>}
                {!!tool && (
                  <Text numberOfLines={2} style={{ color: colors.ink3, ...FOOTNOTE }}>
                    {tool}
                  </Text>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

function StepList({ steps, title }: { steps: SubagentStep[]; title: string }) {
  const { colors } = useTheme();
  if (!steps.length) return null;
  return (
    <View style={{ gap: 12 }}>
      <SectionLabel flush>{title}</SectionLabel>
      {steps.map((step, index) => (
        <View key={step.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
          <StepNumber value={index + 1} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text numberOfLines={2} style={{ color: colors.ink3, ...BODY }}>
              {step.said || "Getting started"}
            </Text>
            <ToolChips counts={step.tools} />
          </View>
        </View>
      ))}
    </View>
  );
}

function Clamped({ text, lines, style }: { text: string; lines: number; style: object }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  return (
    <View style={{ gap: 4, alignItems: "flex-start" }}>
      <Text selectable numberOfLines={open ? undefined : lines} style={[style, { alignSelf: "stretch" }]}>
        {text}
      </Text>
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[style, { position: "absolute", opacity: 0, left: 0, right: 0 }]}
        onTextLayout={(event) => setCut(event.nativeEvent.lines.length > lines)}
      >
        {text}
      </Text>
      {(cut || open) && (
        <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} hitSlop={12} style={({ pressed }) => pressStyle({ pressed })}>
          <Text style={{ color: colors.ink3, ...BODY }}>{open ? "Show less" : "Show all"}</Text>
        </Pressable>
      )}
    </View>
  );
}

function SubagentDetail({ agent }: { agent: Subagent }) {
  const { colors, label } = useText();
  const [log, setLog] = useState(false);
  const running = subagentRunning(agent);
  const steps = subagentSteps(agent.transcript);
  const current = steps.at(-1);
  const said = agent.progress?.said ?? current?.said;
  const latest = agent.latestActivity && !PHASES.has(agent.latestActivity) ? agent.latestActivity : current?.lastTool;
  const tool = running && latest ? plainTitle(latest) : undefined;
  let result: string | undefined;
  for (let index = agent.transcript.length - 1; index >= 0 && result === undefined; index--) {
    const entry = agent.transcript[index];
    if (entry?.kind === "message" && (entry.id === "result" || entry.id === "summary")) result = entry.text;
  }
  result ??= agent.latestActivity && !PHASES.has(agent.latestActivity) && !running ? agent.latestActivity : undefined;
  const plan = agent.tasks?.length ? agent.tasks : undefined;
  const totals = toolSummary(agent.progress?.tools);
  const persona = qaPersona(agent);
  return (
    <View style={{ gap: 24 }}>
      {persona && <PersonaCard persona={persona} />}
      {plan ? (
        <PlanList tasks={plan} said={said} tool={running ? [tool, totals && `${totals} so far`].filter(Boolean).join(" · ") : undefined} />
      ) : (
        <>
          {running && current && (
            <View
              style={{
                gap: 8,
                padding: 16,
                borderRadius: radius.card,
                borderCurve: "continuous",
                borderWidth: 1,
                borderColor: colors.lineStrong,
                backgroundColor: colors.hover,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <SpinnerRing size={12} />
                <Text style={label}>Now · step {steps.length}</Text>
              </View>
              <Text numberOfLines={3} style={{ color: colors.ink, fontSize: type.title3, fontWeight: "600", lineHeight: lineHeight.title3 }}>
                {current.said || subagentActivityLabel(agent)}
              </Text>
              {!!tool && (
                <Text numberOfLines={1} style={{ color: colors.ink3, ...BODY }}>
                  {tool}
                </Text>
              )}
            </View>
          )}
          <StepList steps={running ? steps.slice(0, -1) : steps} title={running ? "Earlier" : "Steps"} />
        </>
      )}
      {!!result && (
        <View style={{ gap: 6 }}>
          <SectionLabel flush>Result</SectionLabel>
          <Clamped text={result} lines={6} style={{ color: colors.ink2, ...BODY }} />
        </View>
      )}
      {!!agent.prompt && (
        <View style={{ gap: 6 }}>
          <SectionLabel flush>Task</SectionLabel>
          <Clamped text={agent.prompt} lines={2} style={{ color: colors.ink2, ...BODY }} />
        </View>
      )}
      {!agent.transcript.length && !plan && <Text style={{ color: colors.ink3, ...BODY }}>No child output received yet.</Text>}
      {agent.transcript.length > 0 && (
        <View style={{ gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: log }}
            onPress={() => setLog(!log)}
            style={({ pressed }) => [
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 48,
                paddingHorizontal: 16,
                borderRadius: radius.card,
                borderCurve: "continuous",
                backgroundColor: colors.hover,
              },
              pressStyle({ pressed, kind: "row" }),
            ]}
          >
            <Icon icon={ScrollIcon} tone="ink3" size={18} />
            <Text style={{ flex: 1, color: colors.ink2, ...BODY }}>{log ? "Hide full log" : `Full log (${entries(agent.transcript.length)})`}</Text>
          </Pressable>
          {log &&
            agent.transcript.map((entry) => (
              <Text
                key={entry.id}
                selectable
                style={
                  entry.kind === "tool"
                    ? { color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontFamily: fonts.mono }
                    : { color: colors.ink2, ...BODY }
                }
              >
                {entry.text}
              </Text>
            ))}
        </View>
      )}
    </View>
  );
}

export function WholeSubagentDetail({ agent, read }: { agent: Subagent; read: () => Promise<Subagent> }) {
  return <SubagentDetail agent={useWholeSubagent(agent, read)} />;
}
