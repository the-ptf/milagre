export const FLEET_SETTING_DESCRIPTION: string;
import type { RelayLink } from "./pairing-link.mjs";
export const FLEET_LEASE_MS: number, FLEET_INVITE_MS: number, FLEET_CHANNEL_TOKEN: string, FLEET_ORIGIN: string;
export type FleetPermission = {
  role: "admin" | "approver" | "member";
  access: "full" | "chats";
  scope: "all" | string[];
};
export type FleetIdentity = {
  id: string;
  name: string;
  key: string;
  lastSeen?: number;
  kind: "phone" | "computer";
  host: RelayLink | null;
  /** The device's public signing key, once the signed member list has it. */
  sign?: string | null;
};
export type FleetMember = FleetIdentity & FleetPermission;
export type FleetSnapshot = {
  me: string;
  revision: number;
  members: FleetMember[];
  requests: { member: FleetIdentity; code: string; until: number; mac?: string }[];
  /** Whether your devices sign the member list, so the directory can't change it. */
  signed?: boolean;
  /** For an administrator of an unsigned Fleet: the admins and approvers still on a Milagre that can't sign. */
  unsigned?: string[];
};
export type FleetPending = { pending: true; code: string; until: number };
export type FleetCommand = { op: string; [name: string]: unknown };
export function fleetSecret(random: (n: number) => Uint8Array): string;
export function fleetId(secret: string): string;
export function fleetCode(invite: string, member: string): string;
export function parseFleetInvite(link: string): {
  fleet: string;
  invite: string;
  head?: string;
};
export function fleetInviteLink(invitation: { fleet: string; invite: string; head?: string }): string;
export function canReach(member: FleetMember, computer: FleetIdentity): boolean;
export function fleetMember(input: unknown, id: string): FleetIdentity;
export function fleetPermission(input: unknown, actor: FleetMember, members: FleetMember[]): FleetPermission;
export function fleetRequest(fleet: string, secret: string, command: FleetCommand, origin?: string): Promise<FleetSnapshot | FleetPending>;
export function localFleetRequest(origin?: string): typeof fleetRequest;
export type FleetState = {
  fleet: string | null;
  snapshot: FleetSnapshot | FleetPending | null;
  checked: number;
  excluded: string[];
  migrated: string[];
  link?: string;
  until?: number;
};
export type FleetClient = {
  view(): FleetState;
  command(command: FleetCommand): Promise<FleetState>;
  access(key: string, kind: string): { access: string; projects: string[]; expires: number } | null;
};
export function createFleetClient(options: {
  read(): Promise<unknown>;
  write(state: unknown): Promise<void>;
  discard?(): Promise<void>;
  identity(): Promise<Omit<FleetIdentity, "id">>;
  keys(): Promise<{ secretKey: Uint8Array }>;
  random(n: number): Uint8Array;
  request?: typeof fleetRequest;
  now?: () => number;
  changed?: () => void;
  shared?: () => string[];
}): FleetClient;
export function fleetDestinations(state: FleetState, now?: number): FleetMember[];
export type FleetBridge = {
  fleetSetting(enabled?: boolean): Promise<boolean>;
  onFleetSetting(callback: (enabled: boolean) => void): () => void;
  fleetCommand(input: FleetCommand): Promise<FleetState>;
  fleetConnect(id: string): Promise<unknown>;
};
