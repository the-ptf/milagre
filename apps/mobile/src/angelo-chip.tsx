import { ORCHESTRATOR_DEFAULTS } from "@milagre/shared/orchestrator";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";

/** Angelo's name, mascot shape and colour from the home computer, its defaults until they load. */
export function useAngeloLook() {
  const settings = useOrchestrator(useOrchestratorClient().client).snapshot?.settings;
  return {
    name: settings?.name ?? ORCHESTRATOR_DEFAULTS.name,
    avatar: settings?.mascotAvatar ?? ORCHESTRATOR_DEFAULTS.mascotAvatar,
    color: settings?.mascotColor ?? ORCHESTRATOR_DEFAULTS.mascotColor,
  };
}
