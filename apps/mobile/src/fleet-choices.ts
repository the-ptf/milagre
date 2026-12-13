import { FLEET_LEASE_MS, canReach, type FleetState } from "@milagre/shared/fleet";
import type { SavedHost } from "./hosts-store";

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
