import type { CanvasLink } from "@milagre/shared/chat-links";
import type { RegisteredProject } from "./client";

/** What reads a computer's Links: its client. Kept apart from React Native, so the store runs in unit tests. */
type Caller = { call: <T>(method: string, args: unknown[]) => Promise<T> };
export type LinksState = { available: boolean; links: CanvasLink[]; projects: RegisteredProject[] };

const linksUnsupported = (error: unknown) => /not available from mobile/i.test((error as Error)?.message ?? "");

/** One of a computer's paired computers. `hostId` is its global id, which a computer too old to send it leaves out. */
export type FleetComputer = { id: string; name: string; hostId?: string };

const states = new WeakMap<Caller, LinksState>();
const fleets = new WeakMap<Caller, FleetComputer[]>();
const listeners = new Set<() => void>();
const reading = new Map<Caller, { work: Promise<void>; again: boolean }>();

function changed() {
  view = { linksOf, fleetComputersOf };
  for (const listener of listeners) listener();
}

function set(client: Caller, next: LinksState) {
  states.set(client, next);
  changed();
}

export function fleetComputersOf(client: Caller | null): FleetComputer[] | null {
  return client ? (fleets.get(client) ?? null) : null;
}

/** Every computer's Links state as of the last change: a new object each time, for useSyncExternalStore. */
let view = { linksOf, fleetComputersOf };
export const linksView = () => view;

/** The computer's paired computers that carry a hostId: the ones a Link from it can reach. */
export async function readFleetComputers(client: Caller): Promise<FleetComputer[]> {
  try {
    const listed = await client.call<FleetComputer[]>("orchestrator:computers", []);
    const computers = Array.isArray(listed) ? listed.filter((computer) => typeof computer?.id === "string" && typeof computer.hostId === "string") : [];
    fleets.set(client, computers);
    changed();
    return computers;
  } catch {
    return fleets.get(client) ?? [];
  }
}

export function linksOf(client: Caller | null): LinksState | null {
  return client ? (states.get(client) ?? null) : null;
}

export function subscribeLinks(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function refreshLinks(client: Caller): Promise<void> {
  const running = reading.get(client);
  if (running) {
    running.again = true;
    return running.work;
  }
  const entry = { work: Promise.resolve(), again: false };
  entry.work = (async () => {
    try {
      do {
        entry.again = false;
        await read(client);
      } while (entry.again);
    } finally {
      reading.delete(client);
    }
  })();
  reading.set(client, entry);
  return entry.work;
}

/** Reads the computer's Links unless a good copy is already kept: a missing or unavailable one is read again. */
export function ensureLinks(client: Caller): Promise<void> {
  return linksOf(client)?.available ? Promise.resolve() : refreshLinks(client);
}

async function read(client: Caller) {
  try {
    const [links, projects] = await Promise.all([client.call<CanvasLink[]>("canvas:links", []), client.call<RegisteredProject[]>("project:registry", [])]);
    const available = Array.isArray(links) && Array.isArray(projects);
    set(client, { available, links: available ? links : [], projects: available ? projects : [] });
  } catch (error) {
    if (linksUnsupported(error) || !states.has(client)) set(client, { available: false, links: [], projects: [] });
  }
}

export function setLinks(client: Caller, links: CanvasLink[]) {
  const current = states.get(client);
  if (current) set(client, { ...current, links });
  const running = reading.get(client);
  if (running) running.again = true;
  else if (!current) void refreshLinks(client);
}
