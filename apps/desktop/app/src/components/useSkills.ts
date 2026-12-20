import { useEffect, useState } from "react";
import type { SkillCatalog } from "../model";
import type { RoutineFormState } from "@milagre/shared/routine-form";
import type { MilagreBridge } from "../electron";
import { bridgeForKey, isRemoteKey, useBridge } from "../lib/computer-bridge";

const EMPTY_CATALOG: SkillCatalog = { skills: [], warnings: [] };

/** The skills a prompt can call in `projectPath`, or with null only your own and Milagre's. */
export function useSkills(projectPath: string | null, open: boolean, revision = 0, scope: "worktree" | "project" = "worktree") {
  const shown = useBridge();
  const bridge = projectPath !== null && (scope === "project" || isRemoteKey(projectPath)) ? bridgeForKey(projectPath) : shown;
  const [result, setResult] = useState<{ bridge: MilagreBridge; path: string | null; catalog: SkillCatalog } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    if (typeof bridge.listSkills !== "function") {
      setResult({ bridge, path: projectPath, catalog: { skills: [], warnings: ["Restart Milagre to enable skill discovery."] } });
      setLoading(false);
      return;
    }
    setLoading(true);
    bridge
      .listSkills(projectPath)
      .then((catalog) => {
        if (!cancelled) setResult({ bridge, path: projectPath, catalog });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Could not load skills. Reopen the menu to retry.";
        const warning = message.includes("No handler registered") ? "Restart Milagre to enable skill discovery." : message;
        if (!cancelled) setResult({ bridge, path: projectPath, catalog: { skills: [], warnings: [warning] } });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, projectPath, open, revision]);

  const catalog = result?.bridge === bridge && result.path === projectPath ? result.catalog : EMPTY_CATALOG;
  return { skills: catalog.skills, shadowed: catalog.shadowed ?? [], warnings: catalog.warnings, loading };
}

/** Skill names where the form's Routine would put its own: its Project, or the home folder for Angelo. Loaded only while the trigger is a skill. */
export function useSkillNames({ runIn, projectPath, trigger }: Pick<RoutineFormState, "runIn" | "projectPath" | "trigger">) {
  const { skills } = useSkills(runIn === "orchestrator" ? null : projectPath || null, trigger === "skill");
  return skills.map((skill) => skill.name);
}
