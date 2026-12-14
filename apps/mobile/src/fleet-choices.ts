import { FLEET_CHANNEL_TOKEN, FLEET_LEASE_MS, canReach, type FleetMember, type FleetSnapshot, type FleetState } from "@milagre/shared/fleet";
import { machineKindOf, routeName, type MapMachine } from "@milagre/shared/computer-map";
import type { SavedHost } from "./hosts-store";
import { seenAgo } from "./seen-ago.ts";

export type FleetChoice = { name?: string; hidden?: boolean; forgotten?: boolean };
type Choices = Record<string, FleetChoice>;
const key = "milagre.fleet-choices.v1";

export function createFleetChoices(storage: { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> }) {
  let pending: Promise<unknown> = Promise.resolve();
  async function read(): Promise<Choices> {
    try {
      const parsed = JSON.parse((await storage.getItemAsync(key)) ?? "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {
    read,
    update(id: string, change: FleetChoice) {
      const next = pending.then(async () => {
        const choices = await read();
        const merged = { ...choices[id], ...change };
        const kept = Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== false && value !== undefined));
        if (Object.keys(kept).length) choices[id] = kept;
        else delete choices[id];
        await storage.setItemAsync(key, JSON.stringify(choices));
      });
      pending = next.catch(() => {});
      return next;
    },
  };
}

export function applyFleetChoices(hosts: SavedHost[], choices: Choices): SavedHost[] {
  return hosts.flatMap((host) => {
    const choice = choices[host.id];
    if (choice?.forgotten) return [];
    return [{ ...host, ...(typeof choice?.name === "string" ? { name: choice.name } : {}), ...(choice?.hidden ? { hidden: true } : {}) }];
  });
}

export function unpairedFleetHosts(fleet: SavedHost[], paired: SavedHost[]): SavedHost[] {
  const ids = new Set(paired.map((host) => host.id));
  const hostIds = new Set(paired.flatMap((host) => [host.relay?.hostId, host.routes?.lan?.hostId]).filter(Boolean));
  return fleet.filter((host) => !ids.has(host.id) && !(host.relay && hostIds.has(host.relay.hostId)));
}

type PairedHosts = {
  list(): Promise<SavedHost[]>;
  rename(id: string, name: string): Promise<unknown>;
  setHidden(id: string, hidden: boolean): Promise<unknown>;
  forget(id: string): Promise<unknown>;
};

export function createSavedHosts(paired: PairedHosts, fleet: () => Promise<SavedHost[]>, choices: ReturnType<typeof createFleetChoices>) {
  const isPaired = async (id: string) => (await paired.list()).some((host) => host.id === id);
  return {
    async list(): Promise<SavedHost[]> {
      const [own, shared, chosen] = await Promise.all([paired.list(), fleet().catch(() => []), choices.read()]);
      return [...own, ...applyFleetChoices(unpairedFleetHosts(shared, own), chosen)];
    },
    async rename(id: string, name: string) {
      if (await isPaired(id)) return void (await paired.rename(id, name));
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Give this computer a name.");
      await choices.update(id, { name: trimmed.slice(0, 80) });
    },
    async setHidden(id: string, hidden: boolean) {
      if (await isPaired(id)) return void (await paired.setHidden(id, hidden));
      await choices.update(id, { hidden });
    },
    async forget(id: string) {
      if (await isPaired(id)) return void (await paired.forget(id));
      await choices.update(id, { forgotten: true });
    },
    restoreFleet: (id: string) => choices.update(id, { forgotten: false }),
  };
}

export type FleetMembership = "none" | "member" | "checking";

export function fleetMembership(enabled: boolean, state: Pick<FleetState, "fleet" | "snapshot" | "checked">, now = Date.now()): FleetMembership {
  if (!enabled || !state.fleet || !state.snapshot || !("members" in state.snapshot)) return "none";
  return now < state.checked || now - state.checked >= FLEET_LEASE_MS ? "checking" : "member";
}

export type FleetEmpty = "no-computers" | "not-sharing" | "out-of-scope";

export function fleetEmptyReason(enabled: boolean, state: Pick<FleetState, "fleet" | "snapshot" | "checked">, now = Date.now()): FleetEmpty | null {
  if (fleetMembership(enabled, state, now) !== "member" || !state.snapshot || !("members" in state.snapshot)) return null;
  const { me: id, members } = state.snapshot;
  const me = members.find((member) => member.id === id);
  const computers = members.filter((member) => member.kind === "computer" && member.id !== id);
  if (!me || !computers.length) return "no-computers";
  const sharing = computers.filter((member) => member.host);
  if (!sharing.length) return "not-sharing";
  return sharing.some((member) => canReach(me, member)) ? null : "out-of-scope";
}

type Directory = FleetSnapshot;
type Request = FleetSnapshot["requests"][number];

export function fleetDirectory(state: Pick<FleetState, "snapshot"> | null | undefined): Directory | null {
  const snapshot = state?.snapshot;
  return snapshot && "members" in snapshot ? snapshot : null;
}

export function fleetSelf(state: Pick<FleetState, "snapshot"> | null | undefined): FleetMember | null {
  const directory = fleetDirectory(state);
  return directory?.members.find((member) => member.id === directory.me) ?? null;
}

export const canInvite = (member: FleetMember | null): boolean => !!member && member.role !== "member";

export const isFleetHost = (host: Pick<SavedHost, "token">): boolean => host.token === FLEET_CHANNEL_TOKEN;

const ROLE: Record<FleetMember["role"], string> = { member: "you're a member", approver: "you approve joins", admin: "you're an admin" };

export function fleetCardDetail(directory: Directory): string {
  const me = directory.members.find((member) => member.id === directory.me);
  const count = directory.members.length === 1 ? "1 member" : `${directory.members.length} members`;
  return me ? `${count} · ${ROLE[me.role]}` : count;
}

export type JoinOutcome = "waiting" | "allowed" | "denied" | "expired";

/** Where a join stands: in once the directory lists this device, refused when it drops the request before it ran out. */
export function joinOutcome(state: Pick<FleetState, "snapshot"> | null, failure: { status?: number } | null, until: number, now = Date.now()): JoinOutcome {
  if (fleetSelf(state)) return "allowed";
  if (failure?.status === 403) return now >= until ? "expired" : "denied";
  return now >= until ? "expired" : "waiting";
}

export function fleetRemoved(before: Pick<FleetState, "snapshot"> | null, failure: { status?: number }): boolean {
  return failure.status === 403 && fleetSelf(before) !== null;
}

export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export type AnsweredRequest = { id: string; name: string; allowed: boolean };

/** One join request, told apart from a later request by the same device. */
export const requestKey = (request: Pick<Request, "member" | "code">) => `${request.member.id}:${request.code}`;

/** Requests another approver answered: gone from the directory, not answered here (by `requestKey`) and not run out. */
export function answeredElsewhere(before: Request[], after: Directory, answeredHere: ReadonlySet<string>, now = Date.now()): AnsweredRequest[] {
  const open = new Set(after.requests.map((request) => request.member.id));
  return before.flatMap((request) => {
    const id = request.member.id;
    if (open.has(id) || answeredHere.has(requestKey(request))) return [];
    const allowed = after.members.some((member) => member.id === id);
    if (!allowed && request.until <= now) return [];
    return [{ id, name: request.member.name, allowed }];
  });
}

export type FleetNode = MapMachine & { connecting: boolean };

/** A computer on the Fleet map: in use while this phone works on it, standby while it answers, connecting while checked. */
export function fleetNode(
  host: SavedHost,
  reachability: "online" | "checking" | "offline",
  { inUse, lan, address, lastSeen }: { inUse: boolean; lan: boolean; address: string | null; lastSeen?: number },
  now = Date.now(),
): FleetNode {
  const relayHost = host.relay ? host.relay.url : host.address;
  const seen = seenAgo(lastSeen ?? host.lastUsed, now);
  const online = reachability === "online";
  return {
    id: host.id,
    name: host.name,
    kind: machineKindOf(host.name),
    state: online ? (inUse ? "active" : "standby") : reachability === "checking" ? "standby" : "offline",
    route: online ? routeName(lan ? "lan" : "relay", { address, relayHost }) : reachability === "checking" ? "" : "Offline",
    detail: online
      ? inUse
        ? "In use now"
        : "Online"
      : reachability === "checking"
        ? "Connecting…"
        : seen
          ? seen.charAt(0).toUpperCase() + seen.slice(1)
          : "Offline",
    direction: "out",
    connecting: reachability === "checking",
  };
}

export function fleetMemberFor(directory: Directory | null, host: Pick<SavedHost, "relay">): FleetMember | null {
  const hostId = host.relay?.hostId;
  return (hostId && directory?.members.find((member) => member.host?.hostId === hostId)) || null;
}
