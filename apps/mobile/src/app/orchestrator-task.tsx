import { useLocalSearchParams } from "expo-router";
import { OrchestratorTaskSheet } from "../orchestrator-task-sheet";

export default function OrchestratorTaskScreen() {
  const { id, from, owner, error } = useLocalSearchParams<{ id?: string; from?: string; owner?: string; error?: string }>();
  return (
    <OrchestratorTaskSheet
      taskId={typeof id === "string" ? id : ""}
      owner={typeof owner === "string" ? owner : undefined}
      inChat={from === "chat"}
      error={typeof error === "string" ? error : ""}
    />
  );
}
