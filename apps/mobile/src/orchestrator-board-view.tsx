import { useCallback, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import type { AgentModels } from "@milagre/shared/model";
import type { BoardColumn, OrchestratorRole, OrchestratorTask } from "@milagre/shared/orchestrator";
import { lineHeight, radius, space, type } from "./design-tokens";
import { accountName, openBoardItem, useAccountNames } from "./orchestrator-actions";
import { BOARD_TABS, columnItems, type BoardItem } from "./orchestrator-board";
import { DecidingCard, TaskCard, type Projects } from "./orchestrator-cards";
import { lastAngeloBoard, rememberAngeloView } from "./orchestrator-home";
import { useTicker } from "./orchestrator-thread";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { Chip, PageScroll, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";

const NO_TASKS: OrchestratorTask[] = [];

const EMPTY: Record<BoardColumn, string> = {
  running: "Nothing running.",
  needs: "Nothing needs you.",
  review: "No PRs waiting for review.",
  done: "Nothing finished yet.",
};

function BoardTabs({ tab, counts, onTab }: { tab: BoardColumn; counts: Record<BoardColumn, number>; onTab: (tab: BoardColumn) => void }) {
  const { colors } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      style={{ marginHorizontal: -space.gutter }}
      contentContainerStyle={{ gap: space.md, paddingHorizontal: space.gutter }}
    >
      {BOARD_TABS.map(({ id, label }) => (
        <Chip
          key={id}
          role="tab"
          label={`${label} ${counts[id]}`}
          accessibilityLabel={`${label}, ${counts[id]}`}
          selected={tab === id}
          onPress={() => onTab(id)}
          leading={
            id === "needs" && counts.needs > 0 ? <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} /> : undefined
          }
        />
      ))}
    </ScrollView>
  );
}

function BoardList({
  tab,
  items,
  landing,
  projects,
  roles,
  models,
  color,
  now,
  accountOf,
  onLanded,
  onOpen,
}: {
  tab: BoardColumn;
  items: readonly BoardItem[];
  landing: ReadonlySet<string>;
  projects: Projects;
  roles: readonly OrchestratorRole[];
  models: AgentModels | null;
  color: string;
  now: number;
  accountOf: (task: OrchestratorTask) => string | null;
  onLanded: (task: OrchestratorTask) => void;
  onOpen: (item: BoardItem) => void;
}) {
  const { colors } = useTheme();
  const landingItems = tab === "running" ? items.filter((item) => landing.has(item.task.id) && item.task.state === "started") : [];
  const shown = columnItems(items, tab).filter((item) => !landingItems.includes(item));
  const list = [...landingItems, ...shown];
  if (!list.length)
    return (
      <Text style={{ color: colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center", paddingVertical: space.xxl }}>
        {EMPTY[tab]}
      </Text>
    );
  return (
    <View style={{ gap: space.md }}>
      {list.map((item) =>
        item.kind === "deciding" || landingItems.includes(item) ? (
          <DecidingCard
            key={item.task.id}
            task={item.task}
            projects={projects}
            roles={roles}
            models={models}
            color={color}
            accountName={accountOf(item.task)}
            onDone={() => onLanded(item.task)}
          />
        ) : (
          <TaskCard key={item.task.id} item={item} projects={projects} roles={roles} models={models} now={now} onPress={() => onOpen(item)} />
        ),
      )}
    </View>
  );
}

/** The four-column board, from the conversation's ⋯ menu once Settings › Show the board is on. */
export function OrchestratorBoardScreen() {
  const styles = useStyles();
  const session = useSession();
  const home = useOrchestratorClient();
  const { snapshot } = useOrchestrator(home.client);
  const listed = useOrchestratorProjects(home.client);
  const projects = routableProjects(listed, home.recent);
  const { items, counts } = useOrchestratorBoard(snapshot?.settings.enabled ? snapshot.tasks : NO_TASKS, home.hostId);
  const accounts = useAccountNames(home.client);
  const now = useTicker(30_000);
  const [tab, setTab] = useState<BoardColumn>(() => lastAngeloBoard(home.hostId, !!snapshot?.settings.boardHidden) ?? "running");
  useFocusEffect(useCallback(() => rememberAngeloView(home.hostId, tab), [home.hostId, tab]));
  const [landing, setLanding] = useState<ReadonlySet<string>>(() => new Set());
  const routingKey = items
    .filter((item) => item.kind === "deciding")
    .map((item) => item.task.id)
    .join(",");
  const [seenRouting, setSeenRouting] = useState("");
  if (routingKey !== seenRouting) {
    setSeenRouting(routingKey);
    if (routingKey)
      setLanding((current) => {
        const next = new Set(current);
        for (const id of routingKey.split(",")) next.add(id);
        return next.size === current.size ? current : next;
      });
  }
  const landed = useCallback((task: OrchestratorTask) => {
    setLanding((current) => {
      const next = new Set(current);
      next.delete(task.id);
      return next;
    });
  }, []);
  const settings = snapshot?.settings;
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: "Board" }} />
      <PageScroll contentContainerStyle={{ gap: space.lg }}>
        <BoardTabs tab={tab} counts={counts} onTab={setTab} />
        {settings ? (
          <BoardList
            tab={tab}
            items={items}
            landing={landing}
            projects={projects}
            roles={settings.roles}
            models={session.models}
            color={settings.mascotColor}
            now={now}
            accountOf={(task) => accountName(accounts, task)}
            onLanded={landed}
            onOpen={(item) => openBoardItem(item, item.task.id, session, home.hostId)}
          />
        ) : null}
      </PageScroll>
    </View>
  );
}
