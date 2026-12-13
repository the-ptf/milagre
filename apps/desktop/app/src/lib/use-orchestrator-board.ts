import { useEffect, useMemo, useState } from "react";
import { activeRoles, type BoardColumn, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { useComputers } from "./computers";
import { useDoneSettings } from "./done-settings";
import { boardCards, boardCounts, taskProjectPaths, withTaskConnection } from "./orchestrator-board";
import { useRuns } from "./agent-runs-store";
import { useOrchestratorNames } from "./orchestrator-names";
import { moveTask, useOrchestrator } from "./orchestrator-store";
import { undoHistory } from "./undo-history";
import { useScopeStates } from "./sidebar-scopes";
import { useTaskPullRequests } from "./use-task-pull-requests";

const TICK_MS = 30_000;
const COUNTDOWN_TICK_MS = 1000;
const MOVE_SETTLE_MS = 10_000;

export function useOrchestratorBoard() {
  const orchestrator = useOrchestrator();
  const runs = useRuns(orchestrator.settings.enabled && orchestrator.tasks.length > 0);
  const names = useOrchestratorNames();
  const { thisMac, computers } = useComputers();
  const paths = taskProjectPaths(orchestrator.tasks);
  const { states } = useScopeStates(orchestrator.settings.enabled && paths.length > 0, paths);
  const pullRequests = useTaskPullRequests(paths, orchestrator.settings.enabled);
  const { retentionHours } = useDoneSettings().settings;
  const [now, setNow] = useState(() => Date.now());
  const counting = orchestrator.tasks.some((task) => task.state === "waiting");
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, counting ? COUNTDOWN_TICK_MS : TICK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [counting]);
  const derived = useMemo(
    () => boardCards(orchestrator.tasks, states, runs, now, pullRequests, retentionHours).map((card) => withTaskConnection(card, computers)),
    [orchestrator.tasks, states, runs, now, pullRequests, retentionHours, computers],
  );
  const [moved, setMoved] = useState<Readonly<Record<string, { column: BoardColumn; from: BoardColumn }>>>({});
  const forget = (taskId: string) =>
    setMoved((previous) => {
      const { [taskId]: _gone, ...rest } = previous;
      return rest;
    });
  const cards = useMemo(
    () =>
      derived.map((card) => {
        const move = moved[card.task.id];
        return move && card.column === move.from ? { ...card, column: move.column } : card;
      }),
    [derived, moved],
  );
  const counts = useMemo(() => boardCounts(cards), [cards]);
  const roles = useMemo(() => activeRoles(orchestrator.settings.roles), [orchestrator.settings.roles]);
  const env = {
    color: orchestrator.settings.mascotColor,
    now,
    roles,
    projects: names.projects,
    accountLabels: names.accountLabels.length ? names.accountLabels : [names.accountLabel(null)],
    projectName: names.projectName,
    accountLabel: names.accountLabel,
    computerName: (task: OrchestratorTask) => task.computer ?? thisMac,
    here: thisMac,
    onMove: (taskId: string, column: BoardColumn) => {
      const current = derived.find((card) => card.task.id === taskId);
      if (!current || current.offline) return;
      const from = current.column;
      setMoved((previous) => ({ ...previous, [taskId]: { column, from } }));
      window.setTimeout(() => forget(taskId), MOVE_SETTLE_MS);
      moveTask(taskId, column).catch((error: Error) => {
        forget(taskId);
        undoHistory.notify(`Couldn't move the task: ${error.message}`);
      });
    },
  };
  return { orchestrator, cards, counts, env, names };
}
