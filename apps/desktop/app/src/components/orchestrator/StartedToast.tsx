import { useEffect, useRef } from "react";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { taskChatKey } from "../../lib/orchestrator-board";
import { undoTask, wasSentHere } from "../../lib/orchestrator-store";
import { showToast } from "../../lib/toast";
import { Mascot } from "./Mascot";

/** Says where the Orchestrator started a task sent from here, with Undo and Open. */
export function StartedToast({
  tasks,
  color,
  projectName,
  onOpen,
}: {
  tasks: readonly OrchestratorTask[];
  color: string;
  projectName: (path: string | null) => string;
  onOpen: (key: string) => void;
}) {
  const before = useRef(new Map<string, OrchestratorTask["state"]>());
  const latest = useRef({ color, projectName, onOpen });
  latest.current = { color, projectName, onOpen };

  useEffect(() => {
    let started: OrchestratorTask | null = null;
    for (const task of tasks) {
      const was = before.current.get(task.id);
      if (task.state === "started" && was && was !== "started" && wasSentHere(task.id)) started = task;
    }
    before.current = new Map(tasks.map((task) => [task.id, task.state]));
    if (!started) return;
    const task = started;
    const key = taskChatKey(task);
    showToast({
      text: (
        <>
          Started in <span className="font-semibold">{latest.current.projectName(task.projectPath)}</span>
        </>
      ),
      mark: <Mascot size={20} color={latest.current.color} mood="happy" onInk />,
      actions: [{ label: "Undo", onClick: () => void undoTask(task.id) }, ...(key ? [{ label: "Open", onClick: () => latest.current.onOpen(key) }] : [])],
      ms: 5000,
    });
  }, [tasks]);

  return null;
}
