import { useEffect, useMemo } from "react";
import { chatKey } from "./agent-runs";
import type { CoordinatorState } from "../model";
import { notificationView } from "./run-pane";
import { useAngeloView } from "./orchestrator-store";

/** Tells the main process what the window shows, for completion alerts, Angelo's notices and the Dock badge. */
export function useNotificationSync({
  state,
  project,
  link,
  view,
  runPane,
  runPaneOpen,
  sessionId,
  notifyOnCompletion,
  showDockBadge,
  hiddenProjects,
}: {
  state: CoordinatorState | null;
  project: { path: string } | null;
  link: { link: { id: string } } | null;
  view: string;
  runPane: string | null;
  runPaneOpen: boolean;
  sessionId: number | null;
  notifyOnCompletion: boolean;
  showDockBadge: boolean;
  hiddenProjects: ReadonlySet<string>;
}) {
  const projectPath = project?.path ?? null;
  const linkId = link?.link.id ?? null;
  const sessions = state?.sessions;
  const angeloView = useAngeloView();
  const unread = useMemo(
    () =>
      sessions && projectPath
        ? Object.values(sessions)
            .filter((session) => session.unread && !session.archived)
            .map((session) => chatKey(projectPath, session.id))
        : [],
    [sessions, projectPath],
  );
  useEffect(() => {
    if (!projectPath || linkId) return;
    void window.milagre
      .syncNotifications({
        projectPath,
        ...notificationView({ view, angeloView, runPane: runPaneOpen ? runPane : null, projectPath, sessionId }),
        unread,
        notifyOnCompletion,
        showDockBadge,
        hidden: [...hiddenProjects],
      })
      .catch(() => {});
  }, [linkId, projectPath, view, angeloView, runPaneOpen, runPane, sessionId, unread.join("\n"), notifyOnCompletion, showDockBadge, hiddenProjects]);
}
