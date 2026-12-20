import { useEffect, useState } from "react";
import type { SkillCatalog } from "../model";
import type { RoutineFormState } from "@milagre/shared/routine-form";
import type { MilagreBridge } from "../electron";
import { bridgeForKey, isRemoteKey, useBridge } from "../lib/computer-bridge";

const EMPTY_CATALOG: SkillCatalog = { skills: [], warnings: [] };

/** The skills a prompt can call in `projectPath`, or with null only your own and Milagre's. Read from `owner`'s computer when given: a Project or Routine key. */
export function useSkills(projectPath: string | null, open: boolean, revision = 0, owner: string | null = null) {
  const shown = useBridge();
  const key = owner ?? (isRemoteKey(projectPath) ? projectPath : null);
  const bridge = key === null ? shown : bridgeForKey(key);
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
export function useSkillNames({ runIn, projectPath, trigger }: Pick<RoutineFormState, "runIn" | "projectPath" | "trigger">, routine?: { id: string }) {
  const folder = runIn === "orchestrator" ? "" : projectPath;
  const { skills } = useSkills(folder || null, trigger === "skill", 0, routine?.id ?? folder);
  return skills.map((skill) => skill.name);
}
