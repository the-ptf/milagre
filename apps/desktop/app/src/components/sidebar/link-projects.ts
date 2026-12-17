import { useEffect, useMemo, useState } from "react";
import { computerOfKey, LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { ComputerView } from "@/electron";
import { bridgeFor } from "../../lib/computer-bridge";
import type { SidebarRecent } from "./ChatRow";
import type { LinkScopeChats } from "./SidebarLinks";

type Registered = { id: string; path: string; name: string };

type LinkProject = { projectId: string; host?: string; computer?: string };
type LinkProjectName = { id: string; name: string; host?: string };
type LinkComputer = { hostId: string; name: string };

/**
 * Which Project each sidebar scope is in the registry of the computer that has it, so Chats on this computer and on
 * the other computers can be Linked. Another computer's registry lists its Projects under qualified keys.
 */
export function useLinkProjects(
  local: readonly Registered[],
  computers: readonly ComputerView[],
  remoteScopes: readonly { key: string }[],
): {
  of: (key: string | undefined | null) => LinkProject | null;
  scope: (key: string | undefined | null, name: string, rows: SidebarRecent[]) => LinkScopeChats[];
  projects: LinkProjectName[];
  computers: LinkComputer[];
} {
  const [registries, setRegistries] = useState<Record<string, Registered[]>>({});
  const reachable = computers
    .filter((computer) => computer.state !== "off")
    .map((computer) => computer.id)
    .join("\n");
  const wanted = remoteScopes.map((scope) => scope.key).join("\n");
  useEffect(() => {
    let live = true;
    for (const id of reachable ? reachable.split("\n") : []) {
      void bridgeFor(id)
        .listProjects()
        .then(
          (list) => live && Array.isArray(list) && setRegistries((current) => ({ ...current, [id]: list })),
          () => {},
        );
    }
    return () => {
      live = false;
    };
  }, [reachable, wanted]);
  return useMemo(() => {
    const byComputer = new Map(computers.map((computer) => [computer.id, computer]));
    const of = (key: string | undefined | null): LinkProject | null => {
      if (!key || key.startsWith("milagre-link:")) return null;
      const computerId = computerOfKey(key);
      if (computerId === LOCAL_COMPUTER) {
        const project = local.find((item) => item.path === key);
        return project ? { projectId: project.id } : null;
      }
      const computer = byComputer.get(computerId);
      const project = registries[computerId]?.find((item) => item.path === key);
      return computer?.hostId && project ? { projectId: project.id, host: computer.hostId, computer: computer.name } : null;
    };
    return {
      of,
      scope: (key, name, rows) => {
        const project = of(key);
        return project && key ? [{ ...project, scopeKey: key, projectName: name, rows }] : [];
      },
      projects: [
        ...local.map(({ id, name }) => ({ id, name })),
        ...Object.entries(registries).flatMap(([computerId, list]) => {
          const host = byComputer.get(computerId)?.hostId;
          return host ? list.map(({ id, name }) => ({ id, name, host })) : [];
        }),
      ],
      computers: computers.map(({ hostId, name }) => ({ hostId, name })),
    };
  }, [local, computers, registries]);
}
