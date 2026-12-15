import { useState } from "react";
import type { TodayAction as Action } from "@milagre/shared/orchestrator-today";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { bridgeFor, bridgeForKey } from "../../lib/computer-bridge";
import { sendOrchestratorTask, startTaskNow } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { Button } from "../primitives/Button";

type Stage = "idle" | "confirm" | "busy" | "done";

const BUSY: Partial<Record<Action["kind"], string>> = { allow: "Allowing…", merge: "Merging…", start: "Starting…", give: "Sending…" };
const DONE: Partial<Record<Action["kind"], string>> = { allow: "Allowed", merge: "Merged" };

async function merge(action: Extract<Action, { kind: "merge" }>) {
  if (!action.cwd) throw new Error("No Project here has this repository.");
  const result = (await bridgeFor(LOCAL_COMPUTER).pr.merge({ cwd: action.cwd, number: action.number, method: "squash", head: action.head })) as {
    ok?: boolean;
    message?: string;
  };
  if (result && result.ok === false) throw new Error(result.message ?? "GitHub didn't merge it.");
}

async function allow(action: Extract<Action, { kind: "allow" }>) {
  if (!(await bridgeForKey(action.chatId).respondToPermission(action.chatId, action.requestId, "allow"))) throw new Error("This is no longer waiting.");
}

/** The row's one button. Merge asks once more, as the Angelo thread's does; the other kinds run at once. */
export function TodayActionButton({
  action,
  primary,
  onAnswer,
  onOpenTask,
}: {
  action: Action;
  primary: boolean;
  onAnswer: (taskId: string) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const [stage, setStage] = useState<Stage>("idle");
  const fail = (message: string) => (error: Error) => {
    setStage("idle");
    undoHistory.notify(`${message}: ${error.message}`);
  };
  const run = (work: Promise<unknown>, failure: string, after: Stage = "idle") => {
    setStage("busy");
    void work.then(() => setStage(after), fail(failure));
  };
  const click = () => {
    switch (action.kind) {
      case "allow":
        return run(allow(action), "Couldn't allow it", "done");
      case "answer":
        return onAnswer(action.taskId);
      case "open-task":
        return onOpenTask(action.taskId);
      case "open-pr":
        window.open(action.url, "_blank", "noopener,noreferrer");
        return;
      case "merge":
        if (!action.cwd) {
          window.open(action.url, "_blank", "noopener,noreferrer");
          return;
        }
        if (stage === "idle") return setStage("confirm");
        return run(merge(action), `Couldn't merge #${action.number}`, "done");
      case "start":
        return run(startTaskNow(action.taskId), "Couldn't start it");
      case "give":
        return run(sendOrchestratorTask(action.prompt), "Couldn't give it to Angelo");
    }
  };
  const labels: Record<Stage, string | undefined> = { idle: action.label, confirm: "Confirm merge", busy: BUSY[action.kind], done: DONE[action.kind] };
  return (
    <Button
      variant={primary || stage === "confirm" ? "primary" : "secondary"}
      size={24}
      disabled={stage === "busy" || stage === "done"}
      className="shrink-0"
      onClick={(event) => {
        event.stopPropagation();
        click();
      }}
    >
      {labels[stage] ?? action.label}
    </Button>
  );
}
