import { useLocalSearchParams } from "expo-router";
import { OrchestratorWaitingSheet } from "../orchestrator-waiting-sheet";

export default function OrchestratorWaitingScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <OrchestratorWaitingSheet focusId={typeof id === "string" ? id : null} />;
}
