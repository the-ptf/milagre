import { useCallback } from "react";
import { Linking } from "react-native";
import { router } from "expo-router";
import type { TodayAction, TodayDone, TodayItem } from "@milagre/shared/orchestrator-today";
import { openBoardItem, taskClient } from "./orchestrator-actions";
import { answerKey, sentAnswers } from "./orchestrator-answers";
import type { BoardItem } from "./orchestrator-board";
import type { OrchestratorStore } from "./orchestrator-store";
import { openPullRequest } from "./pr-nav";
import { writePr } from "./pr-store";
import { useSession } from "./session";
import type { OrchestratorHost } from "./use-orchestrator-client";

const openUrl = (url: string) => void Linking.openURL(url).catch(() => {});

/** What a Today row's button and tap do, through the same paths as the Board, the waiting sheet and Angelo's composer. */
export function useTodayActions({
  items,
  home,
  store,
  refresh,
}: {
  items: readonly BoardItem[];
  home: OrchestratorHost;
  store: OrchestratorStore | null;
  refresh: () => void;
}) {
  const session = useSession();
  const taskOf = useCallback((taskId: string) => items.find((item) => item.task.id === taskId), [items]);
  const openTask = useCallback(
    (taskId: string) => {
      void openBoardItem(taskOf(taskId), taskId, session, home.hostId);
    },
    [taskOf, session, home.hostId],
  );
  const openPr = useCallback(
    (url: string, number: number, cwd: string | null) => {
      if (cwd && home.hostId) openPullRequest({ host: home.hostId, cwd, number: String(number) });
      else openUrl(url);
    },
    [home.hostId],
  );
  const perform = useCallback(
    async (action: TodayAction) => {
      if (action.kind === "allow") {
        const item = taskOf(action.taskId);
        if (!item) throw new Error("That task isn't on the Board any more.");
        const client = taskClient(item.task, session, home);
        const failure = await sentAnswers.send(answerKey(item), () =>
          client.call("agent:respond-permission", [{ chatId: action.chatId, requestId: action.requestId, decision: "allow" }]),
        );
        if (failure) throw new Error(failure);
      } else if (action.kind === "answer") router.push({ pathname: "/orchestrator-waiting", params: { id: action.taskId } });
      else if (action.kind === "open-task") openTask(action.taskId);
      else if (action.kind === "open-pr") openPr(action.url, action.number, action.cwd);
      else if (action.kind === "merge") {
        if (!home.client || !action.cwd) return openUrl(action.url);
        const result = await writePr(home.client, action.cwd, action.number, "pr:merge", { method: "squash", head: action.head });
        if (!result.ok) throw new Error(result.message);
      } else if (!store) throw new Error("Angelo isn't connected.");
      else if (action.kind === "give") await store.send(action.prompt);
      else if (action.kind === "start") await store.act("orchestrator:task:start", [action.taskId]);
      refresh();
    },
    [taskOf, session, home, openTask, openPr, store, refresh],
  );
  const openRow = useCallback(
    (row: TodayItem | TodayDone) => {
      const action = "action" in row ? row.action : undefined;
      if (row.taskId) openTask(row.taskId);
      else if (action && (action.kind === "merge" || action.kind === "open-pr")) openPr(action.url, action.number, action.cwd);
      else if (row.url) openUrl(row.url);
    },
    [openTask, openPr],
  );
  return { perform, openRow };
}
