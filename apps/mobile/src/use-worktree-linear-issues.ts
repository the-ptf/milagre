import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { LinearIssue } from "@milagre/shared/linear";
import type { Client } from "./client";
import { appActive, repeatWork } from "./app-activity.ts";

type Loaded = Record<string, Record<string, LinearIssue>>;

export function useWorktreeLinearIssues(client: Client | null, projectPaths: string[], refreshKey = 0): Record<string, LinearIssue> {
  const [loaded, setLoaded] = useState<Loaded>({});
  const pathsKey = JSON.stringify(projectPaths);
  useFocusEffect(
    useCallback(() => {
      if (!client) return;
      const paths: string[] = JSON.parse(pathsKey);
      if (!paths.length) return;
      let focused = true;
      const active = () => focused && appActive();
      const refresh = () => {
        if (!active()) return;
        for (const projectPath of paths) {
          client
            .call<Record<string, LinearIssue>>("linear:worktree-issues", [projectPath])
            .then((issues) => active() && setLoaded((previous) => ({ ...previous, [projectPath]: issues || {} })))
            .catch(() => {});
        }
      };
      const stop = repeatWork(refresh, 30000);
      return () => {
        focused = false;
        stop();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
    }, [client, pathsKey, refreshKey]),
  );
  return useMemo(() => {
    const merged: Record<string, LinearIssue> = {};
    for (const projectPath of JSON.parse(pathsKey) as string[]) Object.assign(merged, loaded[projectPath]);
    return merged;
  }, [loaded, pathsKey]);
}
