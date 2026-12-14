import { router } from "expo-router";
import { projectOfKey, sessionIdFromKey } from "@milagre/shared/agent-runs";

import { familyStep, type StackLike } from "./family-step";

export function openFamilyRoute(
  key: string,
  {
    stack,
    hostId,
    secondary,
    beside,
    closeBeside,
  }: { stack: StackLike | undefined; hostId?: string; secondary: boolean; beside: (key: string) => void; closeBeside: () => void },
) {
  if (secondary) return beside(key);
  closeBeside();
  const target = { projectPath: projectOfKey(key), hostId, id: String(sessionIdFromKey(key)) };
  if (familyStep(stack, target) === "back") router.back();
  else router.push({ pathname: "/chat", params: target });
}
