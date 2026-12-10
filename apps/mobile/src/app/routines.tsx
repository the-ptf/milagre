import { useMemo, useState } from "react";
import { Platform, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Add01Icon, ArrowRight01Icon, RepeatIcon } from "../icon-data";
import { projectOfKey, sessionIdFromKey } from "@milagre/shared/agent-runs";
import { canEditRoutine, canRunNow, unreadRunChatsOf, unreadRunRoutines } from "@milagre/shared/routines";
import { useSession } from "../session";
import { useDetailPaneWidth } from "../detail-pane";
import { RoutineDetail } from "../routine-detail";
import { RoutineForm } from "../routine-form-view";
import { useRoutines, type RoutineWithRuns } from "../use-routines";
import { useProjectStates } from "../use-project-states";
import { useActivityClock } from "../chat-row-store";
import { isHeartbeat, routineDeleteMessage, routineIcon, routineMeta } from "../routine-rows";
import { ChatMarkIcon } from "../status-indicators";
import { confirm } from "../confirm-store";
import { Icon } from "../icons";
import { Chip, EmptyState, ErrorNotice, Group, HeaderButton, PageScroll, PullDown, useStyles } from "../ui";
import { lineHeight, radius, space, type } from "../design-tokens";
import { useTheme } from "../theme";
import { RailToolbar } from "../side-rail";

type Filter = "all" | "heartbeats" | "triggers" | "paused";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "heartbeats", label: "Heartbeats" },
  { id: "triggers", label: "Triggers" },
  { id: "paused", label: "Paused" },
];
export const LID_HELP = "Routines run while your computer is awake. Closing the lid on battery pauses them.";
const ORCHESTRATOR_HELP = "Each Run sends its prompt to Angelo as a new task, on a schedule or when something happens in Linear.";

const openRoutine = (routine: RoutineWithRuns) => router.push({ pathname: "/routine", params: { id: routine.id } });

const runProjects = (routines: RoutineWithRuns[]) => routines.flatMap((routine) => (routine.target.kind === "new-chat" ? [routine.target.projectPath] : []));

function chatOf(routine: RoutineWithRuns) {
  if (routine.target.kind === "chat") return routine.target.chatId;
  let last: RoutineWithRuns["runs"][number] | undefined;
  for (const run of routine.runs ?? []) if (run.chatId && (!last || run.startedAt > last.startedAt)) last = run;
  return last?.chatId;
}

export default function RoutinesScreen() {
  const styles = useStyles();
  const { client } = useSession();
  const routines = useRoutines(client);
  const orchestratorOnly = useLocalSearchParams<{ scope?: string }>().scope === "orchestrator";
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const paneWidth = useDetailPaneWidth();
  const now = useActivityClock(true);
  const all = orchestratorOnly ? routines.routines.filter((routine) => routine.target.kind === "orchestrator") : routines.routines;
  const states = useProjectStates(runProjects(all), all.map((routine) => routine.runs?.[0]?.id ?? "").join(","));
  const unread = useMemo(() => unreadRunRoutines(states), [states]);
  const empty = client && routines.enabled !== null && !routines.loading && !all.length && !routines.error && !routines.unavailable && !error;
  const heartbeats = all.filter(isHeartbeat);
  const triggers = all.filter((routine) => !isHeartbeat(routine));
  const counts: Record<Filter, number> = {
    all: all.length,
    heartbeats: heartbeats.length,
    triggers: triggers.length,
    paused: all.filter((routine) => !routine.enabled).length,
  };
  const shown = (list: RoutineWithRuns[]) => (filter === "paused" ? list.filter((routine) => !routine.enabled) : list);
  const groups = [
    { title: "Heartbeats", rows: filter === "triggers" ? [] : shown(heartbeats) },
    { title: "Triggers", rows: filter === "heartbeats" ? [] : shown(triggers) },
  ].filter((group) => group.rows.length);

  async function act(run: () => Promise<unknown>, fallback: string) {
    setError("");
    try {
      await run();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : fallback);
    }
  }
  function select(routine: RoutineWithRuns, id: string) {
    if (!client) return;
    if (id === "flip") flip(routine);
    else if (id === "edit") editRoutine(routine);
    else if (id === "run")
      void act(async () => {
        await client.call("routines:run-now", [routine.id]);
        await routines.refresh();
      }, "Could not run this Routine.");
    else if (id === "open") {
      const chatId = chatOf(routine);
      if (chatId)
        router.push({ pathname: "/chat", params: { projectPath: projectOfKey(chatId), hostId: client.url, id: String(sessionIdFromKey(chatId)), back: "1" } });
    } else if (id === "read")
      void act(
        () =>
          Promise.all(
            unreadRunChatsOf(states, routine.id).map((key) => client.call("chat:patch", [projectOfKey(key), sessionIdFromKey(key), { unread: false }])),
          ),
        "Could not mark this Routine read.",
      );
    else if (id === "delete")
      void act(async () => {
        if (!(await confirm(`Delete ${routine.name}?`, routineDeleteMessage(routine), "Delete"))) return;
        await client.call("routines:delete", [routine.id]);
        await routines.refresh();
      }, "Could not delete this Routine.");
  }
  const picked = paneWidth !== null && selected ? all.find((routine) => routine.id === selected && !routine.flow) : undefined;
  const inPane = (routine?: RoutineWithRuns) => paneWidth !== null && !routine?.flow;
  const open = (routine: RoutineWithRuns) => {
    if (!inPane(routine)) return openRoutine(routine);
    setEditing(null);
    setSelected(routine.id);
  };
  const newRoutine = () =>
    inPane() ? setEditing("new") : router.push(orchestratorOnly ? { pathname: "/routine-form", params: { runIn: "orchestrator" } } : "/routine-form");
  function editRoutine(routine: RoutineWithRuns) {
    if (!inPane(routine)) return router.push({ pathname: "/routine-form", params: { id: routine.id } });
    setSelected(routine.id);
    setEditing(routine.id);
  }
  const savedInPane = (id: string, flow: boolean) => {
    setEditing(null);
    setSelected(flow ? null : id);
    if (flow) router.push({ pathname: "/routine", params: { id, tab: "steps" } });
  };
  function flip(routine: RoutineWithRuns) {
    void act(() => routines.update(routine.id, { enabled: !routine.enabled }), "Could not change this Routine.");
  }

  return (
    <>
      {orchestratorOnly ? <Stack.Screen options={{ title: "Angelo's Routines" }} /> : null}
      <RailToolbar buttons={[{ label: "New Routine", icon: Add01Icon, onPress: newRoutine, disabled: !client || !!routines.unavailable || editing === "new" }]}>
        <Stack.Toolbar placement="right">
          {Platform.OS === "ios" ? (
            <Stack.Toolbar.Button
              icon="plus"
              accessibilityLabel="New Routine"
              disabled={!client || !!routines.unavailable || editing === "new"}
              onPress={newRoutine}
            />
          ) : (
            <Stack.Toolbar.View>
              <HeaderButton label="New Routine" icon={Add01Icon} onPress={client && !routines.unavailable && editing !== "new" ? newRoutine : undefined} />
            </Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
      </RailToolbar>
      <View style={[styles.screen, { flexDirection: "row" }]}>
        <View style={{ flex: 1 }}>
          {empty ? (
            <View style={[styles.screen, { justifyContent: "center", padding: 16 }]}>
              <EmptyState icon={RepeatIcon} title="No Routines yet">
                {orchestratorOnly ? ORCHESTRATOR_HELP : LID_HELP}
              </EmptyState>
            </View>
          ) : (
            <PageScroll style={{ flex: 1 }} contentContainerStyle={{ gap: 12 }}>
              {!client ? <Text style={styles.muted}>Connect to your computer to see its Routines.</Text> : null}
              {routines.error ? <ErrorNotice message={routines.error} retry={() => void routines.refresh()} retryTitle="Reload" /> : null}
              {error ? <ErrorNotice message={error} /> : null}
              {routines.unavailable ? (
                <Text style={styles.muted}>
                  {routines.unavailable === "older" ? "Update Milagre on your computer to use Routines." : "Routines aren't available on this connection."}
                </Text>
              ) : null}
              {all.length ? (
                <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {FILTERS.map((item) => (
                    <Chip
                      key={item.id}
                      label={`${item.label} ${counts[item.id]}`}
                      accessibilityLabel={`${item.label}, ${counts[item.id]}`}
                      selected={filter === item.id}
                      onPress={() => setFilter(item.id)}
                    />
                  ))}
                </View>
              ) : null}
              {groups.map((group) => (
                <Group key={group.title} title={group.title} inset="full">
                  {group.rows.map((routine) => (
                    <RoutineRow
                      key={routine.id}
                      routine={routine}
                      now={now}
                      hasChat={!!chatOf(routine)}
                      unread={unread.has(routine.id)}
                      selected={routine.id === picked?.id}
                      onOpen={() => open(routine)}
                      onSelect={(id) => select(routine, id)}
                    />
                  ))}
                </Group>
              ))}
            </PageScroll>
          )}
        </View>
        {paneWidth !== null && editing !== null ? (
          <RoutineForm
            key={editing}
            id={editing === "new" ? undefined : editing}
            {...(orchestratorOnly && editing === "new" ? { runIn: "orchestrator" as const } : {})}
            pane={{
              width: paneWidth,
              onCancel: () => setEditing(null),
              onSaved: savedInPane,
              onDeleted: () => {
                setEditing(null);
                setSelected(null);
              },
            }}
          />
        ) : paneWidth !== null && picked ? (
          <RoutineDetail key={picked.id} id={picked.id} pane={{ width: paneWidth, onClose: () => setSelected(null), onEdit: () => setEditing(picked.id) }} />
        ) : null}
      </View>
    </>
  );
}

function RoutineRow({
  routine,
  now,
  hasChat,
  unread,
  selected,
  onOpen,
  onSelect,
}: {
  routine: RoutineWithRuns;
  now: number;
  hasChat: boolean;
  unread: boolean;
  /** The Routine shown beside the list on an iPad. */
  selected: boolean;
  onOpen: () => void;
  onSelect: (id: string) => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const meta = routineMeta(routine, now);
  const label = `${routine.name}${unread ? ", unread Runs" : ""}. ${meta}`;
  const heartbeat = isHeartbeat(routine);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <PullDown
        label={label}
        title={routine.name}
        style={{ flex: 1 }}
        onPress={onOpen}
        sections={[
          {
            items: [
              { id: "flip", title: routine.enabled ? "Pause" : "Resume", systemImage: routine.enabled ? "pause.circle" : "play.circle" },
              ...(canEditRoutine(routine) ? [{ id: "edit", title: "Edit", systemImage: "pencil" }] : []),
              ...(canRunNow(routine) ? [{ id: "run", title: "Run now", systemImage: "play", disabled: !routine.enabled }] : []),
              { id: "open", title: heartbeat ? "Open Chat" : "Open last Chat", systemImage: "bubble.left", disabled: !hasChat },
              ...(unread ? [{ id: "read", title: "Mark as read", systemImage: "checkmark" }] : []),
            ],
          },
          { items: [{ id: "delete", title: "Delete", systemImage: "trash", destructive: true }] },
        ]}
        onSelect={onSelect}
      >
        <View
          accessible
          accessibilityLabel={label}
          accessibilityState={{ selected }}
          style={[
            { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 12 },
            selected && { backgroundColor: colors.hover2, marginHorizontal: -space.md, paddingHorizontal: space.md, borderRadius: radius.control },
          ]}
        >
          <Icon icon={routineIcon(routine)} tone={routine.enabled ? "ink" : "ink2"} size={20} />
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              <Text
                numberOfLines={1}
                style={[
                  styles.text,
                  { flexShrink: 1, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "500" },
                  !routine.enabled && { color: colors.ink2 },
                ]}
              >
                {routine.name}
              </Text>
              {unread ? <ChatMarkIcon mark="unread" /> : null}
            </View>
            <Text numberOfLines={routine.pausedReason || routine.lastError ? 3 : 1} style={styles.caption}>
              {meta}
            </Text>
          </View>
          <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
        </View>
      </PullDown>
    </View>
  );
}
