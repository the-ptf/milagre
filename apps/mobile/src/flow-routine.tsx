import { useState } from "react";
import { Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowRight01Icon, Folder01Icon, GitBranchIcon, PauseCircleIcon, PlayIcon } from "./icon-data";
import { currentStep, flowChanges, needsAnswer, stepSubtitle, stepTitle } from "@milagre/shared/routine-flows";
import { canRunNow, routineTimes, routineWhereText, triggerChipText } from "@milagre/shared/routines";
import type { ModelProvider, RoutineRun } from "@milagre/shared/model";
import { useSession } from "./session";
import { useRoutines, type RoutineWithRuns } from "./use-routines";
import { FlowCanvas } from "./flow-canvas";
import { FlowRunList } from "./flow-runs";
import { runName, triggerTitle } from "./flow-looks";
import { routineIcon } from "./routine-rows";
import { useActivityClock } from "./chat-row-store";
import { modelsFor } from "./turn-options";
import { Icon } from "./icons";
import { lineHeight, radius, space, type } from "./design-tokens";
import { EmptyState, ErrorNotice, PageScroll, RowCheckbox, Segmented, Tag, pressStyle, tap, useStyles } from "./ui";
import { useTheme } from "./theme";
import { ToolbarAction } from "./toolbar-action";

export type FlowTab = "steps" | "runs" | "settings";

const deviceZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
const failure = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

const openFlowRun = (routineId: string, runId: string) => router.push({ pathname: "/flow-run", params: { id: routineId, run: runId } });

export function FlowRoutineScreen({ routine, initialTab = "steps" }: { routine: RoutineWithRuns; initialTab?: FlowTab }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const session = useSession();
  const { client } = session;
  const routines = useRoutines(client);
  const [tab, setTab] = useState<FlowTab>(initialTab);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [panning, setPanning] = useState(false);
  const now = useActivityClock(true);
  const flow = routine.flow!;
  const revision = flow.revision;
  const runs = [...(routine.runs ?? [])].sort((a, b) => b.startedAt - a.startedAt);
  const changes = flowChanges(flow.steps, flow.draft?.steps ?? flow.steps);
  const changeCount = revision === 0 ? 0 : changes.length;
  const waiting = runs.find((run) => needsAnswer(run));
  const waitingStep = waiting ? currentStep(waiting.flow) : null;
  const modelName = (provider: ModelProvider | undefined, model: string) =>
    (provider ? modelsFor(provider, session.models).find((item) => item.id === model)?.name : undefined) ?? model;

  async function act(id: string, run: () => Promise<unknown>, fallback: string) {
    if (busy) return;
    setError("");
    setBusy(id);
    try {
      await run();
    } catch (caught) {
      setError(failure(caught, fallback));
    } finally {
      setBusy("");
    }
  }
  const runNow = () =>
    client &&
    void act(
      "run",
      async () => {
        await client.call("routines:run-now", [routine.id]);
        await routines.refresh();
      },
      "Could not run this Routine.",
    );
  const resume = (run: RoutineRun) =>
    client &&
    void act(
      `resume:${run.id}`,
      async () => {
        await client.call("routines:flow-act", [routine.id, run.id, "resume", {}]);
        await routines.refresh();
      },
      "Could not resume this Run.",
    );
  const flip = () => void act("flip", () => routines.update(routine.id, { enabled: !routine.enabled }), "Could not change this Routine.");

  const steps = revision === 0 ? (flow.draft?.steps ?? flow.steps) : flow.steps;
  const canStart = client && canRunNow(routine) && routine.enabled && revision > 0 && !busy;

  const statusText = revision === 0 ? "Off, not published" : `${routine.enabled ? "On" : "Off"}, revision ${revision}`;
  const times = routineTimes(routine, now);
  const problem = routine.pausedReason && !routine.enabled ? routine.pausedReason : routine.lastError;

  return (
    <View collapsable={false} style={styles.screen}>
      <Stack.Screen options={{ title: routine.name }} />
      <ToolbarAction label="Run now" symbol="play.fill" icon={PlayIcon} onPress={canStart ? runNow : undefined} />
      <PageScroll scrollEnabled={!panning} style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 36 }}>
        {routines.error ? <ErrorNotice message={routines.error} retry={() => void routines.refresh()} retryTitle="Reload" /> : null}
        {error ? <ErrorNotice message={error} /> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md }}>
          <Tag label={statusText} tone={routine.enabled && revision > 0 ? "green" : "neutral"} dot />
          {changeCount > 0 ? <Tag label={`Draft, ${changeCount} ${changeCount === 1 ? "change" : "changes"}`} /> : null}
        </View>
        {problem ? <ErrorNotice message={problem} /> : null}
        {waiting ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${runName(routine, waiting)} waits for you${waitingStep ? ` at ${stepTitle(waitingStep)}` : ""}. Open it`}
            onPress={() => {
              tap();
              openFlowRun(routine.id, waiting.id);
            }}
            style={({ pressed }) => [
              {
                flexDirection: "row",
                alignItems: "center",
                gap: space.lg,
                minHeight: 44,
                paddingHorizontal: space.xl,
                paddingVertical: space.lg,
                borderRadius: radius.control,
                borderCurve: "continuous",
                backgroundColor: colors.orangeTint,
              },
              pressStyle({ pressed }),
            ]}
          >
            <Icon icon={PauseCircleIcon} tone="orangeInk" size={18} />
            <Text numberOfLines={2} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
              {`${runName(routine, waiting)} waits for you${waitingStep ? ` at ${stepTitle(waitingStep)}` : ""}`}
            </Text>
            <Icon icon={ArrowRight01Icon} tone="orangeInk" size={16} />
          </Pressable>
        ) : null}
        <Segmented
          label="Show"
          value={tab}
          options={[
            { value: "steps", title: "Steps" },
            { value: "runs", title: runs.length ? `Runs ${runs.length}` : "Runs" },
            { value: "settings", title: "Settings" },
          ]}
          onChange={(value) => setTab(value as FlowTab)}
        />
        {tab === "steps" ? (
          steps.length === 0 ? (
            <EmptyState title="No steps yet">Add steps in Milagre on your computer.</EmptyState>
          ) : (
            <FlowCanvas
              steps={steps}
              trigger={{ title: triggerTitle(routine.trigger), subtitle: triggerChipText(routine.trigger, deviceZone()) }}
              subtitle={(step) => stepSubtitle(step, { modelName })}
              height={Math.max(380, height - insets.bottom - 300)}
              onInteract={setPanning}
            />
          )
        ) : tab === "runs" ? (
          <FlowRunList
            routine={routine}
            onOpen={(run) => openFlowRun(routine.id, run.id)}
            onResume={resume}
            resuming={busy.startsWith("resume:") ? busy.slice(7) : ""}
          />
        ) : (
          <FlowSettingsTab routine={routine} revision={revision} times={times} onFlip={flip} />
        )}
      </PageScroll>
    </View>
  );
}

function FlowSettingsTab({ routine, revision, times, onFlip }: { routine: RoutineWithRuns; revision: number; times: string | null; onFlip: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={{ gap: 12 }}>
      <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>{routine.enabled ? "On" : "Off"}</Text>
          <Text style={styles.footnote}>
            {revision === 0
              ? "Publish the flow in Milagre on your computer to turn it on."
              : routine.enabled
                ? `New Runs use revision ${revision}.`
                : "The trigger starts no Runs while it is off."}
          </Text>
        </View>
        <RowCheckbox label={`${routine.name} on`} selected={routine.enabled} disabled={revision === 0} onPress={onFlip} />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -space.gutter }}
        contentContainerStyle={{ gap: space.md, paddingHorizontal: space.gutter }}
      >
        <Tag icon={routineIcon(routine)} label={triggerChipText(routine.trigger, deviceZone())} />
        <Tag
          icon={routine.target.kind === "new-chat" && routine.target.workspace === "worktree" ? GitBranchIcon : Folder01Icon}
          label={routineWhereText(routine.target)}
        />
      </ScrollView>
      {times ? <Text style={[styles.footnote, { paddingHorizontal: space.xs }]}>{times}</Text> : null}
      <Text style={[styles.footnote, { paddingHorizontal: space.xs }]}>
        Each step picks its own model and permissions. Runs in progress keep the revision they started on.
      </Text>
    </View>
  );
}
