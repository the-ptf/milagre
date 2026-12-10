import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import { Stack, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  AiChat02Icon,
  BubbleChatIcon,
  Folder01Icon,
  GitBranchIcon,
  PencilEdit02Icon,
  PlayIcon,
  Refresh01Icon,
  SecurityCheckIcon,
  SparklesIcon,
} from "./icon-data";
import type { RoutineRun } from "@milagre/shared/model";
import { PERMISSION_MODES } from "@milagre/shared/model-copy";
import { projectOfKey, sessionIdFromKey } from "@milagre/shared/agent-runs";
import {
  canEditRoutine,
  canOpenRunChat,
  canRunNow,
  clock,
  fallbackText,
  filterRuns,
  routineRetries,
  routineTimes,
  routineWhereText,
  runFilterCounts,
  triggerChipText,
  unreadRunChats,
  type RunFilter,
} from "@milagre/shared/routines";
import { useSession } from "./session";
import { useRoutines, type RoutineWithRuns } from "./use-routines";
import { useProjectStates } from "./use-project-states";
import { useRpc } from "./use-rpc";
import { useActivityClock } from "./chat-row-store";
import { modelsFor } from "./turn-options";
import { routineIcon } from "./routine-rows";
import { RunList } from "./run-list";
import { useOrchestrator } from "./use-orchestrator";
import { taskChatKey } from "./orchestrator-actions";
import { FlowRoutineScreen } from "./flow-routine";
import { DetailPane } from "./detail-pane";
import type { IconData } from "./icons";
import { CircleButton, EmptyState, ErrorNotice, HeaderButton, InlineError, PageScroll, RowCheckbox, SectionLabel, Segmented, Tag, useStyles } from "./ui";
import { RailToolbar } from "./side-rail";

type Targets = { projects: { path: string; chats: { chatId: string; title: string }[] }[] };
type Routines = ReturnType<typeof useRoutines>;
/** Set when the Routine sits in a card beside the Routines list on an iPad, instead of on its own page. */
export type RoutinePane = { width: number; onClose: () => void; onEdit: () => void };

function routineProjects(routine: RoutineWithRuns | undefined) {
  if (!routine) return [];
  const own = routine.target.kind === "chat" ? [projectOfKey(routine.target.chatId)] : routine.target.kind === "new-chat" ? [routine.target.projectPath] : [];
  return [...own, ...(routine.runs ?? []).flatMap((run) => (run.chatId ? [projectOfKey(run.chatId)] : []))];
}

function leave(left: { current: boolean }) {
  if (left.current) return;
  left.current = true;
  if (router.canGoBack()) router.back();
  else router.replace("/routines");
}

function SettingChip({ icon, text }: { icon: IconData; text: string }) {
  return <Tag icon={icon} label={text} />;
}

function StatePill({ on }: { on: boolean }) {
  return <Tag tone={on ? "green" : "neutral"} dot label={on ? "On" : "Paused"} />;
}

const failureText = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback);
const deviceZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

type Actions = { runNow?: (() => void) | null; edit?: (() => void) | null };

function routineFrame(title: string, width: number | null, onClose: (() => void) | undefined, { runNow, edit }: Actions, children: ReactNode) {
  const showRun = runNow !== undefined;
  const showEdit = edit !== undefined;
  if (width !== null)
    return (
      <DetailPane
        width={width}
        title={title}
        onClose={onClose}
        trailing={
          <>
            {showRun ? <CircleButton label="Run now" icon={PlayIcon} disabled={!runNow} onPress={runNow ?? undefined} /> : null}
            {showEdit ? <CircleButton label="Edit" icon={PencilEdit02Icon} disabled={!edit} onPress={edit ?? undefined} /> : null}
          </>
        }
      >
        {children}
      </DetailPane>
    );
  return (
    <>
      <Stack.Screen options={{ title }} />
      <RailToolbar
        buttons={[
          ...(showRun ? [{ label: "Run now", icon: PlayIcon, onPress: runNow ?? undefined, disabled: !runNow }] : []),
          ...(showEdit ? [{ label: "Edit", icon: PencilEdit02Icon, onPress: edit ?? undefined, disabled: !edit }] : []),
        ]}
      >
        <Stack.Toolbar placement="right">
          {showRun ? (
            Platform.OS === "ios" ? (
              <Stack.Toolbar.Button icon="play.fill" accessibilityLabel="Run now" disabled={!runNow} onPress={() => runNow?.()} />
            ) : (
              <Stack.Toolbar.View>
                <HeaderButton label="Run now" icon={PlayIcon} onPress={runNow ?? undefined} />
              </Stack.Toolbar.View>
            )
          ) : null}
          {!showEdit ? null : Platform.OS === "ios" ? (
            <Stack.Toolbar.Button icon="pencil" accessibilityLabel="Edit" disabled={!edit} onPress={() => edit?.()} />
          ) : (
            <Stack.Toolbar.View>
              <HeaderButton label="Edit" icon={PencilEdit02Icon} onPress={edit ?? undefined} />
            </Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
      </RailToolbar>
      {children}
    </>
  );
}

/** A Routine's state, settings and Runs: the Routine page (its id from the route), or the card beside the Routines list on an iPad. */
export function RoutineDetail({ id: picked, pane }: { id?: string; pane?: RoutinePane } = {}) {
  const close = pane?.onClose;
  const width = pane?.width ?? null;
  const params = useLocalSearchParams<{ id: string; tab?: string }>();
  const id = picked ?? params.id;
  const styles = useStyles();
  const session = useSession();
  const { client } = session;
  const routines = useRoutines(client);
  const routine = routines.routines.find((item) => item.id === id);
  const orchestratorTasks = useOrchestrator(routine?.target.kind === "orchestrator" ? client : null).snapshot?.tasks;
  const runs = routine?.runs ?? [];
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [filter, setFilter] = useState<RunFilter>("all");
  const now = useActivityClock(true);
  const states = useProjectStates(routineProjects(routine), runs.map((run) => `${run.id}:${run.status}`).join(","));
  const unreadChats = useMemo(() => unreadRunChats(states), [states]);
  const targets = useRpc<Targets>(routine?.target.kind === "chat" ? client : null, "routines:targets", []).data;
  const left = useRef(false);
  const gone = !routine && routines.enabled !== null && !routines.loading && !routines.error;
  const paned = width !== null;
  useFocusEffect(
    useCallback(() => {
      if (gone && !paned) leave(left);
    }, [gone, paned]),
  );

  const edit = () => {
    if (!routine) return;
    if (pane) pane.onEdit();
    else router.push({ pathname: "/routine-form", params: { id: routine.id } });
  };
  const runNow = async () => {
    if (!routine || !client || starting) return;
    setError("");
    setStarting(true);
    try {
      await client.call("routines:run-now", [routine.id]);
      await routines.refresh();
    } catch (failure) {
      setError(failureText(failure, "Could not run this Routine."));
    } finally {
      setStarting(false);
    }
  };
  const runnable = Boolean(routine && client && canRunNow(routine));
  const canStart = runnable && Boolean(routine?.enabled) && !starting;
  const editable = !routine || canEditRoutine(routine);
  const actions: Actions = {
    runNow: runnable ? (canStart ? () => void runNow() : null) : undefined,
    edit: editable ? (routine && client ? edit : null) : undefined,
  };
  if (!routine || !client)
    return routineFrame(
      "Routine",
      width,
      close,
      actions,
      <PageScroll>
        {routines.error ? <ErrorNotice message={routines.error} retry={() => void routines.refresh()} retryTitle="Reload" /> : null}
        <Text style={styles.muted}>
          {!client ? "Connect to your computer to see its Routines." : routines.loading ? "Loading…" : "This Routine is no longer on your computer."}
        </Text>
      </PageScroll>,
    );

  if (routine.flow && !pane)
    return <FlowRoutineScreen routine={routine} initialTab={params.tab === "runs" || params.tab === "settings" ? params.tab : "steps"} />;

  const flip = () => {
    setError("");
    void routines.update(routine.id, { enabled: !routine.enabled }).catch((failure) => setError(failureText(failure, "Could not change this Routine.")));
  };
  const openChat = (key: string) =>
    router.push({ pathname: "/chat", params: { projectPath: projectOfKey(key), hostId: client.url, id: String(sessionIdFromKey(key)), back: "1" } });
  const taskOf = (taskId: string) => {
    const task = orchestratorTasks?.find((entry) => entry.id === taskId);
    return task ? { title: task.title, chatKey: task.remoteComputerId ? null : taskChatKey(task) } : undefined;
  };
  const chatTitle = (chatId: string) => targets?.projects.flatMap((project) => project.chats).find((chat) => chat.chatId === chatId)?.title;
  const modelName = (provider: RoutineWithRuns["provider"], modelId: string) =>
    provider ? modelsFor(provider, session.models).find((item) => item.id === modelId)?.name : undefined;
  return routineFrame(
    routine.name,
    width,
    close,
    actions,
    routineBody({ routine, routines, styles, error, now, states, unreadChats, filter, setFilter, flip, openChat, chatTitle, modelName, taskOf }),
  );
}

function routineBody({
  routine,
  routines,
  styles,
  error,
  now,
  states,
  unreadChats,
  filter,
  setFilter,
  flip,
  openChat,
  chatTitle,
  modelName,
  taskOf,
}: {
  routine: RoutineWithRuns;
  routines: Routines;
  styles: ReturnType<typeof useStyles>;
  error: string;
  now: number;
  states: ReturnType<typeof useProjectStates>;
  unreadChats: ReadonlySet<string>;
  filter: RunFilter;
  setFilter: (filter: RunFilter) => void;
  flip: () => void;
  openChat: (key: string) => void;
  chatTitle: (chatId: string) => string | undefined;
  modelName: (provider: RoutineWithRuns["provider"], modelId: string) => string | undefined;
  taskOf: (taskId: string) => { title: string; chatKey: string | null } | undefined;
}) {
  const runs = routine.runs ?? [];
  const canOpen = (key: string) => canOpenRunChat(states, key);
  const unread = (run: RoutineRun) => Boolean(run.chatId && unreadChats.has(run.chatId) && canOpen(run.chatId));
  const counts = runFilterCounts(runs, unread);
  const shownFilter = filter !== "all" && counts[filter] === 0 ? "all" : filter;
  const filters = (
    [
      { value: "all", title: `All ${counts.all}` },
      { value: "acted", title: `Acted ${counts.acted}` },
      { value: "failed", title: `Failed ${counts.failed}` },
      { value: "unread", title: `Unread ${counts.unread}` },
    ] as const
  ).filter((option) => option.value === "all" || counts[option.value] > 0);
  const { target } = routine;
  const model = routine.model ? (modelName(routine.provider, routine.model) ?? routine.model) : "Default model";
  const mode = routine.permissionMode ? (PERMISSION_MODES.find((item) => item.id === routine.permissionMode)?.name ?? routine.permissionMode) : "Default mode";
  const times = routineTimes(routine, now);
  const problem = routine.pausedReason && !routine.enabled ? routine.pausedReason : routine.lastError;

  return (
    <PageScroll style={{ flex: 1 }} contentContainerStyle={{ gap: 12 }}>
      {routines.error ? <ErrorNotice message={routines.error} retry={() => void routines.refresh()} retryTitle="Reload" /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, flexDirection: "row" }}>
          <StatePill on={routine.enabled} />
        </View>
        <RowCheckbox label={`${routine.name} on`} selected={routine.enabled} onPress={flip} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
        <SettingChip icon={routineIcon(routine)} text={triggerChipText(routine.trigger, deviceZone())} />
        <SettingChip
          icon={
            target.kind === "chat"
              ? BubbleChatIcon
              : target.kind === "orchestrator"
                ? AiChat02Icon
                : target.workspace === "worktree"
                  ? GitBranchIcon
                  : Folder01Icon
          }
          text={routineWhereText(target, chatTitle)}
        />
        {target.kind === "orchestrator" ? null : <SettingChip icon={SparklesIcon} text={model} />}
        {routineRetries(routine) ? <SettingChip icon={Refresh01Icon} text={fallbackText(routine, modelName)} /> : null}
        <SettingChip icon={SecurityCheckIcon} text={mode} />
      </ScrollView>
      {times ? <Text style={styles.footnote}>{times}</Text> : null}
      <InlineError message={problem} />
      <SectionLabel flush>Runs</SectionLabel>
      {runs.length ? (
        <>
          {filters.length > 1 ? (
            <Segmented label="Show" value={shownFilter} options={[...filters]} onChange={(value) => setFilter(value as RunFilter)} />
          ) : null}
          <RunList
            key={shownFilter}
            runs={filterRuns(runs, shownFilter, unread)}
            routineName={routine.name}
            now={now}
            unreadChats={unreadChats}
            canOpen={canOpen}
            onOpenChat={openChat}
            taskOf={routine.target.kind === "orchestrator" ? taskOf : undefined}
          />
        </>
      ) : (
        <EmptyState title="No Runs yet">
          {routine.enabled && typeof routine.nextRunAt === "number" ? `Next Run ${clock(routine.nextRunAt)}` : undefined}
        </EmptyState>
      )}
    </PageScroll>
  );
}
