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
