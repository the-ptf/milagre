import { useEffect, useSyncExternalStore } from "react";
import { allComputers, useComputerViews } from "./all-computers";
import type { Client, RecentProject } from "./client";
import { showMascotAvatar } from "./mascot-avatar";
import { chooseOrchestratorHome, shownOrchestratorHost, type OrchestratorReading } from "./orchestrator-home";
import type { OrchestratorState } from "./orchestrator-store";
import { pairingStorage } from "./pairing-storage";
import { useSession } from "./session";
import { useOrchestrator, useOrchestratorState } from "./use-orchestrator";

const KEY = "milagre.orchestrator-home.v1";
let home: string | null = null;
let loaded = false;
let chosen = false;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach((listener) => listener());
void (async () => {
  const saved = await pairingStorage.getItemAsync(KEY).catch(() => null);
  loaded = true;
  if (!chosen && saved) home = saved;
  publish();
})();

function setHome(next: string) {
  if (next === home) return;
  chosen = true;
  home = next;
  publish();
  void pairingStorage.setItemAsync(KEY, next).catch(() => {});
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const readHome = () => home;

/**
 * Shows `hostId`'s Angelo from now on, as when a notification about its conversation is opened. A computer the phone
 * holds no connection to must be the open one first: the home moves off a computer it can't reach.
 */
export const showOrchestratorOn = (hostId: string) => setHome(hostId);

/** Whether the phone holds a connection to `hostId` besides the open computer's; it holds none to a hidden computer. */
export const holdsComputer = (hostId: string) => allComputers.clientFor(hostId) !== null;

/** The computer whose Angelo conversation the phone shows (see `useOrchestratorClient`), without reading its state. */
export function useShownOrchestratorHost(): string | null {
  const session = useSession();
  const saved = useSyncExternalStore(subscribe, readHome);
  useComputerViews();
  return shownOrchestratorHost(saved, session.client?.url ?? null, (id) => allComputers.clientFor(id) !== null);
}
const readLoaded = () => loaded;

/** Show `hostId`'s Angelo from now on, as when the owner opens a notification from it. */
export const setOrchestratorHome = setHome;

/** The computer whose Angelo the phone shows, picked as useOrchestratorClient picks it, without reading its state. */
export function useOrchestratorHostId(): string | null {
  const current = useSession().client?.url ?? null;
  const saved = useSyncExternalStore(subscribe, readHome);
  useSyncExternalStore(allComputers.subscribe, allComputers.versions);
  return saved !== null && (saved === current || allComputers.clientFor(saved)) ? saved : current;
}

const reading = (state: OrchestratorState): OrchestratorReading => (state.snapshot ? state.snapshot.settings.enabled : state.unavailable ? false : undefined);

/** `recent` is the home computer's Projects, for names and icons until the Orchestrator lists its own. */
export type OrchestratorHost = { client: Client | null; hostId: string | null; hostName: string; recent: readonly RecentProject[] };
const NONE: RecentProject[] = [];

/**
 * The home computer's client for the Orchestrator, whatever Chat is open: the phone shows one Orchestrator, not the
 * open Chat's computer's. Before a home is known it is the open Chat's computer.
 */
export function useOrchestratorClient(): OrchestratorHost {
  const session = useSession();
  const saved = useSyncExternalStore(subscribe, readHome);
  const ready = useSyncExternalStore(subscribe, readLoaded);
  const views = useComputerViews();
  const current = session.client?.url ?? null;
  const hostId = shownOrchestratorHost(saved, current, (id) => allComputers.clientFor(id) !== null);
  const client = hostId !== null && hostId !== current ? (allComputers.clientFor(hostId) ?? session.client) : session.client;
  const homeClient = saved !== null && hostId === saved ? client : null;
  const shown = useOrchestratorState(client);
  const homeOff = !!homeClient && homeClient !== session.client && reading(shown) === false;
  const elsewhere = useOrchestrator(homeOff ? session.client : null);
  const shownOn = reading(shown);
  const currentOn = client === session.client ? shownOn : homeOff ? reading(elsewhere) : undefined;
  const synced = views.length > 0;
  const avatar = shown.snapshot?.settings.mascotAvatar;
  useEffect(() => {
    if (avatar) showMascotAvatar(avatar);
  }, [avatar]);
  useEffect(() => {
    if (!ready) return;
    const next = chooseOrchestratorHome({
      saved,
      current,
      reachable: (id) => id === current || !synced || allComputers.clientFor(id) !== null,
      enabled: (id) => (id === hostId ? shownOn : id === current ? currentOn : undefined),
    });
    if (next && next !== saved) setHome(next);
  }, [ready, saved, current, hostId, shownOn, currentOn, synced]);
  const view = hostId === current ? undefined : views.find((entry) => entry.hostId === hostId);
  return hostId === current
    ? { client, hostId, hostName: session.hostName, recent: session.recent }
    : { client, hostId, hostName: view?.name ?? "", recent: view?.projects ?? NONE };
}
