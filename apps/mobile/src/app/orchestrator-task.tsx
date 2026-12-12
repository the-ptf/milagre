import { useLocalSearchParams } from "expo-router";
import { OrchestratorTaskSheet } from "../orchestrator-task-sheet";

export default function OrchestratorTaskScreen() {
  const { id, from, error } = useLocalSearchParams<{ id?: string; from?: string; error?: string }>();
  return <OrchestratorTaskSheet taskId={typeof id === "string" ? id : ""} inChat={from === "chat"} error={typeof error === "string" ? error : ""} />;
}
