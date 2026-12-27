import type { FleetIdentity, FleetPermission } from "./fleet.mjs";
export const FLEET_PROTOCOL: 2;
/** `body` is the exact JSON text that was signed. */
export type FleetRecord = { body: string; sig: string };
type SignedHost = { hostId: string; key: string };
export type ChainMember = Pick<FleetIdentity, "id" | "name" | "kind" | "key"> & FleetPermission & { sign: string | null; host: SignedHost | null };
export type FleetChain = { root: string; head: string; count: number; members: ChainMember[] };
/** The list after one more record; throws unless a member allowed to make the change signed it. */
export function extendChain(chain: FleetChain | null, record: FleetRecord): FleetChain;
export function openRoute(chain: FleetChain, record: FleetRecord): SignedHost & { id: string; at: number };
