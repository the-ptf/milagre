import { localEndpoint, relayAddress, validAccess, validRelay, type Access, type RelayLink } from "./client.ts";
import { validLanRoute, type LanRoute } from "./lan-route.ts";

export type SavedHost = {
  id: string;
  name: string;
  address: string;
  token: string;
  access?: Access;
  relay?: RelayLink;
  routes?: { lan?: LanRoute };
  hidden?: boolean;
  lastUsed: number;
};
type SecureStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};
const hostsKey = "milagre.hosts.v1";
const legacyKey = "milagre.connection.v1";
const MAX_HOSTS = 12;

function validate(value: unknown): SavedHost {
  const host = value as Partial<SavedHost>;
  if (!/^[a-f0-9]{64}$/i.test(String(host?.token ?? ""))) throw new Error("A saved computer has no valid token.");
  const lastUsed = Number(host.lastUsed) || 0;
  const lan = validLanRoute((host as { routes?: { lan?: unknown } }).routes?.lan);
  const routes = lan ? { routes: { lan } } : {};
  const hidden = host.hidden === true ? { hidden: true } : {};
  if (host.relay) {
    const relay = validRelay(host.relay);
    const address = relayAddress(relay.hostId);
    return { id: address, name: String(host.name || "Computer").slice(0, 80), address, token: String(host.token), relay, ...routes, ...hidden, lastUsed };
  }
  const address = localEndpoint(String(host?.address ?? ""));
  const access = validAccess(host.access);
  return {
    id: address,
    name: String(host.name || new URL(address).hostname).slice(0, 80),
    address,
    token: String(host.token),
    ...(access ? { access } : {}),
    ...routes,
    ...hidden,
    lastUsed,
  };
}
/** How a relay pairing link differs from the computer this phone already saved under the same host id. */
export function pairingConflict(hosts: readonly SavedHost[], pairing: { relay?: RelayLink }): "key" | "relay" | null {
  if (!pairing.relay) return null;
  const relay = validRelay(pairing.relay);
  const saved = hosts.find((host) => host.relay?.hostId === relay.hostId)?.relay;
  if (!saved) return null;
  if (saved.key !== relay.key) return "key";
  return saved.url !== relay.url ? "relay" : null;
}

const sorted = (hosts: SavedHost[]) => [...hosts].sort((a, b) => b.lastUsed - a.lastUsed);
const pairingOf = ({ name, address, token, access, relay }: SavedHost) => JSON.stringify([name, address, token, access, relay]);
const routeOf = (lan?: LanRoute) => JSON.stringify([lan?.hostId, lan?.key, lan?.endpoints]);

export function createHostsStore(storage: SecureStorage, now = () => Date.now()) {
  // A late native write must finish before a later Forget removes its token.
  let pending: Promise<unknown> = Promise.resolve();
  function ordered<T>(work: () => Promise<T>): Promise<T> {
    const next = pending.then(work);
    pending = next.catch(() => {});
    return next;
  }
  async function read(): Promise<SavedHost[]> {
    const value = await storage.getItemAsync(hostsKey);
    if (value === null) {
      const legacy = await storage.getItemAsync(legacyKey);
      if (legacy === null) return [];
      try {
        return [validate({ ...JSON.parse(legacy), lastUsed: 0 })];
      } catch {
        return [];
      }
    }
    let entries: unknown[];
    try {
      entries = JSON.parse(value);
    } catch {
      entries = [];
    }
    return sorted(
      (Array.isArray(entries) ? entries : []).flatMap((entry) => {
        try {
          return [validate(entry)];
        } catch {
          return [];
        }
      }),
    );
  }
  async function write(hosts: SavedHost[]) {
    await storage.setItemAsync(hostsKey, JSON.stringify(sorted(hosts).slice(0, MAX_HOSTS)));
    await storage.deleteItemAsync(legacyKey);
  }
  return {
    list: () => ordered(read),
    save: (host: { name: string; address: string; token: string; access?: Access; relay?: RelayLink }) =>
      ordered(async () => {
        const hosts = await read();
        const saved = validate({ ...host, lastUsed: now() });
        const known = hosts.find((item) => item.id === saved.id);
        if (known?.lastUsed && pairingOf(known) === pairingOf(saved)) return known;
        const next = { ...saved, ...(known?.routes ? { routes: known.routes } : {}), ...(known?.hidden ? { hidden: true } : {}) };
        await write([next, ...hosts.filter((item) => item.id !== saved.id)]);
        return next;
      }),
    learn: (id: string, lan: LanRoute | undefined) =>
      ordered(async () => {
        const hosts = await read();
        const found = hosts.find((item) => item.id === id);
        if (!found || routeOf(found.routes?.lan) === routeOf(lan)) return;
        const { routes: _old, ...rest } = found;
        await write(hosts.map((item) => (item === found ? (lan ? { ...rest, routes: { lan } } : rest) : item)));
      }),
    rename: (id: string, name: string) =>
      ordered(async () => {
        const trimmed = name.trim();
        if (!trimmed) throw new Error("Give this computer a name.");
        await write((await read()).map((item) => (item.id === id ? { ...item, name: trimmed.slice(0, 80) } : item)));
      }),
    setHidden: (id: string, hidden: boolean) =>
      ordered(async () => {
        await write(
          (await read()).map((item) => {
            if (item.id !== id) return item;
            const { hidden: _old, ...rest } = item;
            return hidden ? { ...rest, hidden: true } : rest;
          }),
        );
      }),
    forget: (id: string) => ordered(async () => write((await read()).filter((item) => item.id !== id))),
  };
}
