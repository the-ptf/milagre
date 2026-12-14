import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { ArrowDown01Icon, Cancel01Icon, HourglassIcon, LaptopIcon } from "./icon-data";
import type { BoardColumn, OrchestratorTask } from "@milagre/shared/orchestrator";
import { DONE_PREVIEW } from "@milagre/shared/orchestrator-thread";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { columnItems, projectName, relativeAge, type BoardItem } from "./orchestrator-board";
import { TaskMark, type Projects } from "./orchestrator-cards";
import { openBoardItem } from "./orchestrator-actions";
import { askAbout } from "./orchestrator-question-card";
import { useTicker } from "./orchestrator-thread";
import type { OrchestratorStore } from "./orchestrator-store";
import { TaskSwipeRow } from "./orchestrator-task-swipe";
import { ProjectIcon } from "./project-icon";
import { useSession, type Session } from "./session";
import { useTheme } from "./theme";
import { CircleButton, SheetHeader, pressStyle, useSheetBottomInset } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorSections } from "./orchestrator-sections";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";

const NO_TASKS: OrchestratorTask[] = [];
const SECTIONS: { column: BoardColumn; title: string }[] = [
  { column: "needs", title: "Needs you" },
  { column: "running", title: "Running" },
  { column: "review", title: "In review" },
  { column: "done", title: "Done" },
];
function SectionHeader({ title, count, open, onToggle }: { title: string; count: number; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${title}, ${count}`}
      onPress={onToggle}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, marginTop: space.sm, paddingHorizontal: space.xxs },
        pressStyle({ pressed, kind: "row" }),
      ]}
    >
      <View style={{ transform: [{ rotate: open ? "0deg" : "-90deg" }] }}>
        <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
      </View>
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}>{count}</Text>
    </Pressable>
  );
}

function Row({ item, projects, now, store, onPress }: { item: BoardItem; projects: Projects; now: number; store?: OrchestratorStore; onPress: () => void }) {
  const { colors } = useTheme();
  const { client } = useOrchestratorClient();
  const { task } = item;
  const project = projectName(task.projectPath, projects);
  const sub = task.projectPath && !item.away ? project : item.detail;
  const time = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] } as const;
  const label = `${task.title}. ${item.detail}${!item.away && item.column === "needs" ? ". Answer" : ""}`;
  const row = {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    minHeight: 60,
    paddingHorizontal: space.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  } as const;
  const body = (
    <>
      <View style={{ width: 16, alignItems: "center" }}>
        <TaskMark item={item} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
          {task.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          {task.projectPath ? <ProjectIcon client={client} path={task.projectPath} name={project} size={16} /> : null}
          <Text numberOfLines={item.away ? 2 : 1} style={{ flexShrink: 1, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {sub}
          </Text>
          {task.computer && !item.away ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space.xxs,
                paddingHorizontal: space.xs,
                borderRadius: radius.chip,
                backgroundColor: colors.field,
              }}
            >
              <Icon icon={LaptopIcon} tone="ink2" size={12} />
              <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.caption2, lineHeight: lineHeight.caption2 }}>
                {task.computer}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {!item.away && item.column === "needs" ? (
        <Text style={{ color: colors.orangeInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Answer</Text>
      ) : item.countdown ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs }}>
          <Icon icon={HourglassIcon} tone="ink3" size={12} />
          <Text style={time}>{item.countdown}</Text>
        </View>
      ) : (
        <Text style={time}>{relativeAge(task.createdAt, now)}</Text>
      )}
    </>
  );
  if (store && !item.away)
    return (
      <TaskSwipeRow item={item} store={store} label={label} onOpen={onPress}>
        <View style={row}>{body}</View>
      </TaskSwipeRow>
    );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [row, pressStyle({ pressed, kind: "row" })]}>
      {body}
    </Pressable>
  );
}

/** Every task by state in sections that fold: the phone's Tasks sheet and the iPad's side panel. With `store`, rows swipe and hold to delete. */
function TasksOverview({
  items,
  projects,
  now,
  store,
  onOpen,
}: {
  items: readonly BoardItem[];
  projects: Projects;
  now: number;
  store?: OrchestratorStore;
  onOpen: (item: BoardItem) => void;
}) {
  const { colors } = useTheme();
  const sections = useOrchestratorSections();
  const [allDone, setAllDone] = useState(false);
  return (
    <View style={{ paddingHorizontal: space.gutter }}>
      {SECTIONS.map(({ column, title }) => {
        const rows = columnItems(items, column);
        if (!rows.length) return null;
        const open = sections.open(column);
        const shown = column === "done" && !allDone ? rows.slice(0, DONE_PREVIEW) : rows;
        return (
          <View key={column}>
            <SectionHeader title={title} count={rows.length} open={open} onToggle={() => sections.toggle(column)} />
            {open ? shown.map((item) => <Row key={item.task.id} item={item} projects={projects} now={now} store={store} onPress={() => onOpen(item)} />) : null}
            {open && shown.length < rows.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAllDone(true)}
                style={({ pressed }) => [{ minHeight: 44, alignItems: "center", justifyContent: "center" }, pressStyle({ pressed, kind: "row" })]}
              >
                <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{`Show all ${rows.length}`}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {!items.length ? (
        <Text style={{ color: colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center", paddingVertical: space.xxl }}>
          No tasks yet.
        </Text>
      ) : null}
    </View>
  );
}

/** A task picked from the list: a question waiting for the owner focuses its card over the composer, anything else opens the task. */
function openListedTask(item: BoardItem, session: Session, homeHostId: string | null) {
  if (!item.away && item.column === "needs") askAbout(item.task.id);
  else openBoardItem(item, item.task.id, session, homeHostId);
}

/** From the conversation's capsule on a phone. */
export function OrchestratorTasksSheet() {
  const home = useOrchestratorClient();
  const session = useSession();
  const bottom = useSheetBottomInset();
  const now = useTicker(30_000);
  const { snapshot, store, confirmed } = useOrchestrator(home.client);
  const listed = useOrchestratorProjects(home.client);
  const projects = routableProjects(listed, home.recent);
  const { items } = useOrchestratorBoard(snapshot?.settings.enabled ? snapshot.tasks : NO_TASKS, home.hostId, confirmed);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: bottom }}>
      <SheetHeader title="Tasks" trailing={<CircleButton label="Close" icon={Cancel01Icon} onPress={() => router.back()} />} />
      <TasksOverview
        items={items}
        projects={projects}
        now={now}
        store={store ?? undefined}
        onOpen={(item) => {
          router.back();
          openListedTask(item, session, home.hostId);
        }}
      />
    </ScrollView>
  );
}
