import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { CanvasLink } from "@milagre/shared/chat-links";
import type { Client, RegisteredProject } from "./client";
import type { ProjectCopy } from "./all-computers-store";
import type { SavedHost } from "./hosts-store";
import { endNamer, fleetLinkHosts } from "./chat-links";
import { ensureLinks, fleetComputersOf, linksView, readFleetComputers, subscribeLinks } from "./links-store";

type Options = {
  client: Client | null;
  currentHostId: string | undefined;
  hosts: readonly SavedHost[];
  links: { available: boolean; links: readonly CanvasLink[]; projects: readonly RegisteredProject[] };
  clientOf: (hostId: string) => Client | null;
  copyOf: (hostId: string, projectPath: string) => ProjectCopy | undefined;
};

const branchIn = (copy: ProjectCopy | undefined, worktreePath: string) =>
  Object.values(copy?.project.state.worktrees ?? {}).find((worktree) => worktree.path === worktreePath)?.name;

/**
 * Names the ends of the current computer's Links, a Worktree on another computer with that computer's name. Reads the
 * current computer's paired computers once, and the Projects of the phone's computers among them until one answers.
 */
export function useLinkNames({ client, currentHostId, hosts, links, clientOf, copyOf }: Options) {
  const store = useSyncExternalStore(subscribeLinks, linksView);
  useEffect(() => {
    if (!client || !links.available) return;
    let live = true;
    void (async () => {
      const computers = fleetComputersOf(client) ?? (await readFleetComputers(client));
      if (!live) return;
      for (const { hostId } of fleetLinkHosts(computers, hosts, currentHostId)) {
        const other = clientOf(hostId);
        if (other) void ensureLinks(other);
      }
    })();
    return () => {
      live = false;
    };
  }, [client, links.available, hosts, currentHostId, clientOf]);
  return useMemo(
    () =>
      endNamer(
        links.projects,
        (projectPath, worktreePath) => branchIn(copyOf(currentHostId ?? "", projectPath), worktreePath),
        (host) => {
          const saved = hosts.find((item) => item.id !== currentHostId && item.relay?.hostId === host);
          return {
            computer: saved?.name || store.fleetComputersOf(client)?.find((computer) => computer.hostId === host)?.name,
            projects: (saved && store.linksOf(clientOf(saved.id))?.projects) || [],
            branchOf: (projectPath, worktreePath) => (saved ? branchIn(copyOf(saved.id, projectPath), worktreePath) : undefined),
          };
        },
      ),
    [store, links.projects, copyOf, currentHostId, hosts, client, clientOf],
  );
}
