import { useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Cancel01Icon, HourglassIcon, LaptopIcon } from "@hugeicons/core-free-icons";
import type { BoardColumn, OrchestratorTask } from "@milagre/shared/orchestrator";
import { orchestratorStats } from "@milagre/shared/orchestrator-thread";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { columnItems, modelName, projectName, relativeAge, type BoardItem } from "./orchestrator-board";
import { TaskMark, type Projects } from "./orchestrator-cards";
import { askAbout } from "./orchestrator-question-card";
import { useTicker } from "./orchestrator-thread";
import { ProjectIcon } from "./project-icon";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { CircleButton, SheetHeader, pressStyle, useSheetBottomInset } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";

const NO_TASKS: OrchestratorTask[] = [];
const SECTIONS: { column: BoardColumn; title: string }[] = [
  { column: "needs", title: "Needs you" },
  { column: "running", title: "Running" },
  { column: "review", title: "In review" },
  { column: "done", title: "Done" },
];
const SPARK_HEIGHT = 18;

function Spark({ series }: { series: readonly number[] }) {
  const { colors } = useTheme();
  const top = Math.max(1, ...series);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: "row", alignItems: "flex-end", gap: space.xs, height: SPARK_HEIGHT, marginTop: space.md }}
    >
      {series.map((count, index) => (
        <View
          key={`day-${series.length - index}`}
          style={{
            width: 6,
            height: Math.max(2, Math.round((count / top) * SPARK_HEIGHT)),
            borderRadius: radius.full,
            backgroundColor: index === series.length - 1 ? colors.accent : colors.lineStrong,
          }}
        />
      ))}
    </View>
  );
}

function Tile({ value, label, series, first }: { value: number; label: string; series?: readonly number[]; first: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{
        flex: 1,
        alignItems: "center",
        gap: space.xxs,
        paddingVertical: space.lg,
        paddingHorizontal: space.xs,
        borderLeftWidth: first ? 0 : 1,
        borderLeftColor: colors.line,
      }}
    >
      <Text style={{ color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{value}</Text>
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{label}</Text>
      {series ? <Spark series={series} /> : <View style={{ height: SPARK_HEIGHT, marginTop: space.md }} />}
    </View>
  );
}

function Label({ title, aside }: { title: string; aside?: string | number }) {
  const { colors } = useTheme();
  const text = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        gap: space.md,
        marginTop: space.xl,
        marginBottom: space.sm,
        paddingHorizontal: space.xxs,
      }}
    >
      <Text style={[text, { fontWeight: "600" }]}>{title}</Text>
      {aside !== undefined ? <Text style={[text, { fontVariant: ["tabular-nums"] }]}>{aside}</Text> : null}
    </View>
  );
}

function Row({ item, projects, now, onPress }: { item: BoardItem; projects: Projects; now: number; onPress: () => void }) {
  const { colors } = useTheme();
  const session = useSession();
  const { client } = useOrchestratorClient();
  const { task } = item;
  const project = projectName(task.projectPath, projects);
  const sub = [task.projectPath ? project : null, task.model ? modelName(task.provider, task.model, session.models) : item.detail].filter(Boolean).join(" · ");
  const time = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] } as const;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${task.title}. ${item.detail}${item.column === "needs" ? ". Answer" : ""}`}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: space.lg,
          minHeight: 60,
          paddingHorizontal: space.xs,
          borderBottomWidth: 1,
          borderBottomColor: colors.line,
        },
        pressStyle({ pressed, kind: "row" }),
      ]}
    >
      <View style={{ width: 16, alignItems: "center" }}>
        <TaskMark item={item} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
          {task.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          {task.projectPath ? <ProjectIcon client={client} path={task.projectPath} name={project} size={16} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {sub}
          </Text>
        </View>
      </View>
      {item.column === "needs" ? (
        <Text style={{ color: colors.orangeInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Answer</Text>
      ) : item.countdown ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs }}>
          <Icon icon={HourglassIcon} tone="ink3" size={12} />
          <Text style={time}>{item.countdown}</Text>
        </View>
      ) : (
        <Text style={time}>{relativeAge(task.createdAt, now)}</Text>
      )}
    </Pressable>
  );
}

/** Today's numbers with a week of bars, where the work ran, then every task by state: the phone's Tasks sheet and the iPad's side panel. */
export function TasksOverview({
  items,
  projects,
  now,
  here,
  onOpen,
}: {
  items: readonly BoardItem[];
  projects: Projects;
  now: number;
  here: string;
  onOpen: (item: BoardItem) => void;
}) {
  const { colors } = useTheme();
  const stats = useMemo(
    () =>
      orchestratorStats(
        items.map((item) => ({ createdAt: item.task.createdAt, doneAt: item.doneAt, column: item.column, computer: item.task.computer })),
        now,
      ),
    [items, now],
  );
  return (
    <View style={{ paddingHorizontal: space.gutter }}>
      <Label title="Today" aside="Bars: last 7 days" />
      <View
        style={{
          flexDirection: "row",
          borderWidth: 1,
          borderColor: colors.lineStrong,
          borderRadius: radius.card,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: colors.surface,
        }}
      >
        <Tile first value={stats.started.today ?? 0} label="Started" series={stats.started.series} />
        <Tile first={false} value={stats.done.today ?? 0} label="Done" series={stats.done.series} />
        <Tile first={false} value={stats.review} label="PRs in review" />
      </View>
      {stats.computers.length ? (
        <>
          <Label title="By computer" aside="Last 7 days" />
          <View style={{ gap: space.lg }}>
            {stats.computers.map((computer) => (
              <View
                key={computer.name ?? here}
                accessible
                accessibilityLabel={`${computer.name ?? here}: ${computer.count} tasks, ${computer.share}%`}
                style={{ gap: space.sm }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                  <Icon icon={LaptopIcon} tone="ink3" size={16} />
                  <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
                    {computer.name ?? here}
                  </Text>
                  <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}>
                    {`${computer.count} · ${computer.share}%`}
                  </Text>
                </View>
                <View style={{ height: 4, borderRadius: radius.full, backgroundColor: colors.field, overflow: "hidden" }}>
                  <View style={{ width: `${computer.share}%`, height: "100%", borderRadius: radius.full, backgroundColor: colors.accent }} />
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {SECTIONS.map(({ column, title }) => {
        const rows = columnItems(items, column);
        if (!rows.length) return null;
        return (
          <View key={column}>
            <Label title={title} aside={rows.length} />
            {rows.map((item) => (
              <Row key={item.task.id} item={item} projects={projects} now={now} onPress={() => onOpen(item)} />
            ))}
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
export function openListedTask(item: BoardItem) {
  if (item.column === "needs") askAbout(item.task.id);
  else router.push({ pathname: "/orchestrator-task", params: { id: item.task.id } });
}

/** From the conversation's capsule on a phone. */
export function OrchestratorTasksSheet() {
  const home = useOrchestratorClient();
  const bottom = useSheetBottomInset();
  const now = useTicker(30_000);
  const { snapshot } = useOrchestrator(home.client);
  const listed = useOrchestratorProjects(home.client);
  const projects = routableProjects(listed, home.recent);
  const { items } = useOrchestratorBoard(snapshot?.settings.enabled ? snapshot.tasks : NO_TASKS, home.hostId);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: bottom }}>
      <SheetHeader title="Tasks" trailing={<CircleButton label="Close" icon={Cancel01Icon} onPress={() => router.back()} />} />
      <TasksOverview
        items={items}
        projects={projects}
        now={now}
        here={home.hostName || "This computer"}
        onOpen={(item) => {
          router.back();
          openListedTask(item);
        }}
      />
    </ScrollView>
  );
}
