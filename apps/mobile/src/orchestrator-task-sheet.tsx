import { useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import { ArrowMoveUpRightIcon, ShuffleIcon, SidebarLeftIcon } from "./icon-data";
import { activeRoles, taskRoomFacts, type OrchestratorSettings, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { allComputers } from "./all-computers";
import { accountName, openTaskChat, taskChatKey, taskHost, useAccountNames, useSavedTaskChat } from "./orchestrator-actions";
import { BOARD_TABS, opensChat, modelAndEffort, projectName, type BoardItem, type TaskAway } from "./orchestrator-board";
import { TaskAwayNotice } from "./orchestrator-task-away";
import { TaskMark } from "./orchestrator-cards";
import type { OrchestratorStore } from "./orchestrator-store";
import { DELETE_MESSAGE } from "./orchestrator-task-actions";
import { confirm } from "./confirm-store";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { CheckRow, ErrorNotice, Group, ListRow, PageScroll, PillButton, PullDown, SectionLabel, useSheetBottomInset } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { useOrchestratorProjects } from "./use-orchestrator-lists";

type Projects = readonly { path: string; name?: string }[];

function Routed({ task, projects, settings, away }: { task: OrchestratorTask; projects: Projects; settings: OrchestratorSettings; away: TaskAway | null }) {
  const session = useSession();
  const home = useOrchestratorClient();
  const accounts = useAccountNames(home.client);
  const role = settings.roles.find((entry) => entry.id === task.role);
  const account = accountName(accounts, task) ?? "Project's account";
  const row = (title: string, value: string, why?: string | null, lines = 2) => (
    <ListRow key={title} title={title} value={value} subtitle={why || undefined} subtitleLines={lines} chevron={false} />
  );
  return (
    <Group title="How I routed it" inset={0}>
      {row("Project", projectName(task.projectPath, projects), task.reason.project)}
      {row("Role", role?.name ?? task.role, [role?.description, task.reason.role].filter(Boolean).join(" "), 3)}
      {row("Model", modelAndEffort(task.provider, task.model, task.effort, session.models), [account, task.reason.account].filter(Boolean).join(" · "))}
      {row(
        "Computer",
        task.computer ?? (home.hostName || "This computer"),
        [away ? null : taskRoomFacts(task.room).join(" · "), task.reason.computer].filter(Boolean).join(". "),
        3,
      )}
    </Group>
  );
}

function RerouteMenu({
  task,
  projects,
  settings,
  onPick,
}: {
  task: OrchestratorTask;
  projects: Projects;
  settings: OrchestratorSettings;
  onPick: (id: string) => void;
}) {
  const routable = projects.filter((project) => settings.projects[project.path]?.included !== false);
  return (
    <PullDown
      label="Re-route"
      sections={[
        { items: [{ id: "again", title: "Route it again", systemImage: "shuffle" }] },
        {
          items: [
            {
              id: "projects",
              title: "Another Project",
              systemImage: "folder",
              submenu: routable.map((project) => ({
                id: `project:${project.path}`,
                title: projectName(project.path, projects),
                checked: project.path === task.projectPath,
              })),
            },
            {
              id: "roles",
              title: "Another role",
              systemImage: "person.crop.circle",
              submenu: activeRoles(settings.roles).map((role) => ({ id: `role:${role.id}`, title: role.name, checked: role.id === task.role })),
            },
          ],
        },
      ]}
      onSelect={onPick}
    >
      <MenuPill icon={ShuffleIcon} title="Re-route" />
    </PullDown>
  );
}

function MenuPill({ icon, title }: { icon: typeof ShuffleIcon; title: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        minHeight: 52,
        borderRadius: radius.full,
        borderCurve: "continuous",
        backgroundColor: colors.field,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space.md,
      }}
    >
      <Icon icon={icon} tone="ink" size={18} />
      <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600" }}>{title}</Text>
    </View>
  );
}

function MoveMenu({ item, onPick }: { item: BoardItem; onPick: (column: string) => void }) {
  return (
    <PullDown
      label="Move to"
      sections={[{ items: BOARD_TABS.map((tab) => ({ id: tab.id, title: tab.label, checked: tab.id === item.column })) }]}
      onSelect={(id) => id !== item.column && onPick(id)}
    >
      <MenuPill icon={ArrowMoveUpRightIcon} title="Move to" />
    </PullDown>
  );
}

function Actions({
  item,
  store,
  settings,
  projects,
  initialError,
}: {
  item: BoardItem;
  store: OrchestratorStore;
  settings: OrchestratorSettings;
  projects: Projects;
  initialError: string;
}) {
  const session = useSession();
  const home = useOrchestratorClient();
  const [error, setError] = useState(initialError);
  const { task } = item;
  const act = (method: string, args: unknown[], close = false) => {
    setError("");
    if (close) router.back();
    store.act(method, args, close ? { optimisticDrop: task.id } : {}).catch((failure: Error) => setError(failure.message || "That didn't work. Try again."));
  };
  const reroute = (id: string) => {
    if (id === "again") act("orchestrator:task:reroute", [task.id, {}]);
    else if (id.startsWith("project:")) act("orchestrator:task:reroute", [task.id, { projectPath: id.slice("project:".length) }]);
    else if (id.startsWith("role:")) act("orchestrator:task:reroute", [task.id, { role: id.slice("role:".length) }]);
  };
  const key = taskChatKey(task);
  const live = item.mark === "running" || item.mark === "waiting" || item.mark === "question" || item.mark === "background";
  return (
    <View style={{ gap: space.md }}>
      {error ? <ErrorNotice message={error} /> : null}
      {item.kind === "chat" || item.kind === "loading" || item.kind === "remote" ? (
        <PillButton
          title={item.inSidebar ? "Back to board only" : "Move to sidebar"}
          icon={SidebarLeftIcon}
          size="large"
          variant="tinted"
          onPress={() => act("orchestrator:task:sidebar", [task.id, !item.inSidebar])}
        />
      ) : null}
      {item.kind === "chat" || item.kind === "remote" ? <MoveMenu item={item} onPick={(column) => act("orchestrator:task:move", [task.id, column])} /> : null}
      {item.kind !== "deciding" && item.column !== "done" ? <RerouteMenu task={task} projects={projects} settings={settings} onPick={reroute} /> : null}
      {live && key ? (
        <PillButton
          title="Stop"
          size="large"
          variant="tinted"
          destructive
          onPress={() => {
            const at = taskHost(task, home.hostId, allComputers.views());
            const client = at === session.client?.url ? session.client : at ? allComputers.clientFor(at) : null;
            client?.call("agent:interrupt", [key]).catch((failure: Error) => setError(failure.message));
          }}
        />
      ) : null}
      {item.kind === "waiting" ? <PillButton title="Start now" size="large" onPress={() => act("orchestrator:task:start", [task.id])} /> : null}
      {item.kind === "deciding" || item.kind === "waiting" || item.kind === "needs-answer" ? (
        <PillButton
          title="Cancel"
          size="large"
          variant="tinted"
          destructive
          onPress={() => act(item.kind === "deciding" ? "orchestrator:task:undo" : "orchestrator:task:cancel", [task.id], true)}
        />
      ) : null}
      {item.kind === "failed" || item.kind === "needs-project" || item.column === "done" ? (
        <PillButton title="Remove from board" size="large" variant="plain" muted onPress={() => act("orchestrator:task:dismiss", [task.id], true)} />
      ) : null}
      {item.kind === "chat" || item.kind === "loading" || item.kind === "remote" ? (
        <PillButton
          title="Delete task"
          size="large"
          variant="plain"
          destructive
          onPress={async () => {
            if (await confirm(`Delete ${task.title}?`, DELETE_MESSAGE, "Delete")) act("orchestrator:task:delete", [task.id], true);
          }}
        />
      ) : null}
    </View>
  );
}

function ProjectPicker({
  task,
  store,
  settings,
  projects,
}: {
  task: OrchestratorTask;
  store: OrchestratorStore;
  settings: OrchestratorSettings;
  projects: Projects;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState("");
  const routable = projects.filter((project) => settings.projects[project.path]?.included !== false);
  return (
    <View style={{ gap: space.md }}>
      <Group title="Pick a Project" inset={0}>
        {routable.map((project) => (
          <CheckRow
            key={project.path}
            title={projectName(project.path, projects)}
            checked={picked === project.path}
            disabled={picked !== null}
            onPress={() => {
              setPicked(project.path);
              setError("");
              store.act("orchestrator:task:project", [task.id, project.path]).then(
                () => router.back(),
                (failure: Error) => {
                  setPicked(null);
                  setError(failure.message || "Couldn't start it there.");
                },
              );
            }}
          />
        ))}
      </Group>
      {error ? <ErrorNotice message={error} /> : null}
    </View>
  );
}

/** `inChat`: opened from the task's own Chat, so it doesn't offer to open it; `error`: why opening the Chat just failed. */
export function OrchestratorTaskSheet({ taskId, owner, inChat = false, error = "" }: { taskId: string; owner?: string; inChat?: boolean; error?: string }) {
  const { colors } = useTheme();
  const home = useOrchestratorClient();
  const bottom = useSheetBottomInset();
  const { snapshot, store, confirmed } = useOrchestrator(home.client);
  const listed = useOrchestratorProjects(home.client);
  const { items } = useOrchestratorBoard(snapshot?.tasks ?? [], home.hostId, confirmed);
  const session = useSession();
  const [openError, setOpenError] = useState("");
  const changedHome = owner && owner !== home.hostId;
  const item = changedHome ? undefined : items.find((entry) => entry.task.id === taskId || entry.task.remoteTaskId === taskId);
  const saved = useSavedTaskChat(item, session, home.hostId);
  if (!item || !snapshot || !store)
    return (
      <View style={{ padding: space.gutter, paddingBottom: bottom }}>
        <Text style={{ color: colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center" }}>
          {changedHome || (snapshot && inChat)
            ? "Can’t find this task on the current Angelo board. Reconnect to the computer that owns the original board."
            : snapshot
              ? "This task is no longer on the board."
              : "Loading…"}
        </Text>
      </View>
    );
  const { task } = item;
  const projects = listed ?? home.recent;
  return (
    <PageScroll contentContainerStyle={{ gap: space.xl, paddingTop: space.xxl, paddingBottom: bottom }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.md }}>
        <View style={{ paddingTop: space.xs }}>
          <TaskMark item={item} />
        </View>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600" }}>
          {task.title}
        </Text>
      </View>
      {item.away ? (
        <TaskAwayNotice
          away={item.away}
          saved={saved}
          inChat={inChat}
          retry={() => {
            const hostId = taskHost(task, home.hostId, allComputers.views());
            if (hostId) void allComputers.refreshHosts([hostId]);
          }}
        />
      ) : null}
      {!inChat && (
        <View style={{ backgroundColor: colors.canvas, borderRadius: radius.control, borderCurve: "continuous", padding: space.lg }}>
          <Text selectable style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
            {task.prompt}
          </Text>
        </View>
      )}
      {!item.away && item.detail && item.kind !== "deciding" ? (
        <View style={{ gap: space.sm }}>
          <SectionLabel>{item.kind === "failed" ? "What went wrong" : "Now"}</SectionLabel>
          <Text
            style={{
              color: item.kind === "failed" ? colors.redInk : item.column === "needs" ? colors.orangeInk : colors.ink2,
              fontSize: type.subheadline,
              lineHeight: lineHeight.subheadline,
              paddingHorizontal: space.xl,
            }}
          >
            {item.detail}
          </Text>
        </View>
      ) : null}
      {task.state === "started" ? <Routed task={task} projects={projects} settings={snapshot.settings} away={item.away ?? null} /> : null}
      {task.state === "needs-project" ? <ProjectPicker task={task} store={store} settings={snapshot.settings} projects={projects} /> : null}
      {openError ? <ErrorNotice message={openError} /> : null}
      {!inChat && opensChat(item, "chat") && (!item.away || saved) && (
        <PillButton
          title="Open Chat"
          size="large"
          onPress={async () => {
            setOpenError("");
            try {
              if ((await openTaskChat(task, session, home.hostId, { fromSheet: true })) === false)
                setOpenError("The saved Chat is unavailable. Try reconnecting.");
            } catch (failure) {
              setOpenError(failure instanceof Error ? failure.message : String(failure));
            }
          }}
        />
      )}
      {!item.away && <Actions item={item} store={store} settings={snapshot.settings} projects={projects} initialError={error} />}
    </PageScroll>
  );
}
