import { canReach, type FleetCommand, type FleetIdentity, type FleetMember, type FleetPermission, type FleetSnapshot, type FleetState } from "./fleet.mjs";
import { machineKindOf, routeName, type MapMachine, type MapMachineKind, type MapState } from "./computer-map.ts";

export type FleetRequest = FleetSnapshot["requests"][number];
export type FleetAccess = FleetPermission["access"];
export type FleetComputerChoice = "all" | string[];
export type FleetMembership =
  | { status: "none" }
  | { status: "pending"; code: string; until: number }
  | { status: "unavailable" }
  | { status: "member"; snapshot: FleetSnapshot; me: FleetMember };

export const FLEET_ACCESS_OPTIONS: { value: FleetAccess; label: string; description: string }[] = [
  { value: "chats", label: "Chats only", description: "Use Chats in the shared Projects" },
  { value: "full", label: "Full control", description: "Also files, uploads and new worktrees" },
];
export const FLEET_ALL_COMPUTERS = { label: "All computers", description: "Includes computers that join later" } as const;
export const FLEET_ARM_MS = 500;
export const FLEET_ANSWERED_MS = 3000;
export const FLEET_CODE_CAPTION = "Allow only if the device shows this code.";

export function fleetMembership(state: FleetState | null | undefined): FleetMembership {
  const snapshot = state?.snapshot;
  if (!state?.fleet) return { status: "none" };
  if (snapshot && "pending" in snapshot) return { status: "pending", code: snapshot.code, until: snapshot.until };
  const me = snapshot?.members.find((member) => member.id === snapshot.me);
  return snapshot && me ? { status: "member", snapshot, me } : { status: "unavailable" };
}

export const fleetAccessLabel = (access: FleetAccess) => (access === "full" ? "Full control" : "Chats only");
export const fleetRoleLabel = (role: FleetPermission["role"]) => (role === "admin" ? "admin" : role === "approver" ? "approver" : "member");
export const canAnswerRequests = (me: FleetMember) => me.role !== "member";

export const fleetClock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function fleetCountdown(until: number, now: number) {
  const left = until - now;
  return { text: `${fleetClock(left)} left`, low: left < 60_000, expired: left <= 0 };
}

export function fleetSeenLine(lastSeen: number | null | undefined, now: number) {
  if (!lastSeen) return "Not seen yet";
  const minutes = Math.max(0, Math.floor((now - lastSeen) / 60_000));
  if (minutes < 2) return "Seen just now";
  if (minutes < 60) return `Seen ${minutes} min ago`;
  if (minutes < 1440) return `Seen ${Math.floor(minutes / 60)} h ago`;
  return `Seen ${Math.floor(minutes / 1440)} d ago`;
}

export const fleetKindOf = (identity: Pick<FleetIdentity, "name" | "kind">): MapMachineKind =>
  identity.kind === "phone" ? machineKindOf(identity.name, { phone: true }) : machineKindOf(identity.name);

export const fleetKindLabel = (kind: MapMachineKind) => ({ phone: "Phone", tablet: "Tablet", laptop: "Laptop", desktop: "Computer" })[kind];

const listed = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Whether only the Fleet's own devices can change its members, or what an administrator still has to update for that. */
export function fleetProtectionLine({ signed, unsigned }: FleetSnapshot) {
  if (signed) return "Protected: only your devices can change who is in it.";
  return unsigned?.length ? `Update Milagre on ${listed(unsigned)} to protect this fleet.` : null;
}

export function fleetAdminsLine(snapshot: FleetSnapshot) {
  const count = snapshot.members.length;
  const admins = snapshot.members.filter((member) => member.role === "admin");
  const names = [...admins.filter((m) => m.id === snapshot.me).map(() => "you"), ...admins.filter((m) => m.id !== snapshot.me).map((m) => m.name)];
  const members = `${count} ${count === 1 ? "member" : "members"}`;
  if (!names.length) return members;
  const list = listed(names);
  const verb = names.length === 1 ? (names[0] === "you" ? "are the admin" : "is the admin") : "are admins";
  return `${members} · ${list} ${verb}`;
}

export type FleetComputerOption = { id: string; name: string; member: FleetMember };

export function fleetComputerOptions(snapshot: FleetSnapshot, me: FleetMember): FleetComputerOption[] {
  return snapshot.members
    .filter((member) => member.kind === "computer" && (me.scope === "all" || me.scope.includes(member.id)))
    .map((member) => ({ id: member.id, name: member.name, member }));
}

export const defaultComputerChoice = (me: FleetMember): FleetComputerChoice => (me.scope === "all" ? "all" : [...me.scope]);
export const canChooseAllComputers = (me: FleetMember) => me.scope === "all";
export const accessOptionsFor = (me: FleetMember) => FLEET_ACCESS_OPTIONS.filter((option) => option.value === "chats" || me.access === "full");

export const toggleAllComputers = (choice: FleetComputerChoice): FleetComputerChoice => (choice === "all" ? [] : "all");

export function toggleComputer(choice: FleetComputerChoice, id: string, allIds: string[]): FleetComputerChoice {
  if (choice === "all") return allIds.filter((other) => other !== id);
  return choice.includes(id) ? choice.filter((other) => other !== id) : allIds.filter((other) => other === id || choice.includes(other));
}

export const computerChosen = (choice: FleetComputerChoice, id: string) => choice === "all" || choice.includes(id);
export const canAllow = (choice: FleetComputerChoice) => choice === "all" || choice.length > 0;

export function computerChoiceLabel(choice: FleetComputerChoice, options: Pick<FleetComputerOption, "id" | "name">[]) {
  if (choice === "all") return FLEET_ALL_COMPUTERS.label;
  if (!choice.length) return "No computers";
  if (choice.length === 1) return options.find((option) => option.id === choice[0])?.name ?? "1 computer";
  return `${choice.length} computers`;
}

export const fleetAllowCommand = (request: FleetRequest, choice: { access: FleetAccess; computers: FleetComputerChoice }): FleetCommand => ({
  op: "allow",
  id: request.member.id,
  code: request.code,
  access: choice.access,
  scope: choice.computers === "all" ? "all" : [...choice.computers],
  role: "member",
});

export const fleetDenyCommand = (request: FleetRequest): FleetCommand => ({ op: "deny", id: request.member.id, code: request.code });

export type FleetAnswer = { request: FleetRequest; outcome: "allowed" | "denied"; member?: FleetMember };

export function answeredElsewhere(previous: FleetRequest[], snapshot: FleetSnapshot, answeredHere: ReadonlySet<string>, now: number): FleetAnswer[] {
  const open = new Set(snapshot.requests.map((request) => request.member.id));
  return previous.flatMap((request): FleetAnswer[] => {
    const id = request.member.id;
    if (open.has(id) || answeredHere.has(id)) return [];
    const member = snapshot.members.find((m) => m.id === id);
    if (member) return [{ request, outcome: "allowed", member }];
    return request.until > now ? [{ request, outcome: "denied" }] : [];
  });
}

export const answeredTitle = (answer: FleetAnswer) => (answer.outcome === "allowed" ? "Allowed on another computer" : "Denied on another computer");
export const answeredDetail = (answer: FleetAnswer) =>
  `${answer.request.member.name}${answer.member ? ` · ${fleetAccessLabel(answer.member.access)}` : ""}. Nothing to do here.`;

export type FleetMapMachine = MapMachine<MapState> & {
  member?: FleetMember;
  request?: FleetRequest;
  computerId?: string;
  deviceKey?: string;
  access?: string;
  lastSeen?: number | null;
  related: boolean;
  ghost?: boolean;
};

export type FleetComputerInput = {
  id: string;
  hostId: string;
  name: string;
  state: "off" | "connecting" | "online" | "reconnecting" | "offline" | "refused";
  route: "lan" | "relay" | null;
  address?: string | null;
  relayHost: string;
  lastSeen: number | null;
  message: string | null;
};
export type FleetDeviceInput = { key: string; kind: "phone" | "computer"; name: string | null; lastSeen: number | null; route: "lan" | "relay" | null };

const computerState = (state: FleetComputerInput["state"] | undefined): MapState => {
  if (state === "online") return "active";
  if (state === "connecting" || state === "reconnecting") return "connecting";
  if (state === "off") return "standby";
  if (state === "refused") return "degraded";
  return "offline";
};

function drivenLine(view: FleetComputerInput | undefined, now: number) {
  if (!view) return { state: "offline" as const, route: "Offline", detail: "Not shared yet" };
  const state = computerState(view.state);
  const route =
    state === "active"
      ? routeName(view.route, view)
      : state === "connecting"
        ? "Connecting"
        : state === "standby"
          ? "Off"
          : state === "degraded"
            ? "Refused"
            : "Offline";
  const detail =
    state === "active"
      ? "Active now"
      : state === "connecting"
        ? "Connecting…"
        : state === "standby"
          ? "Drive other computers is off"
          : (view.message ?? fleetSeenLine(view.lastSeen, now));
  return { state, route, detail };
}

function incomingLine(member: FleetMember, device: FleetDeviceInput | undefined, now: number, relayHost: string | null) {
  const lastSeen = Math.max(member.lastSeen ?? 0, device?.lastSeen ?? 0) || null;
  const prefix = member.access === "chats" ? "Chats only · " : "";
  if (device?.route)
    return { state: "active" as const, route: routeName(device.route, { relayHost }), detail: `${prefix}${prefix ? "active now" : "Active now"}`, lastSeen };
  const seen = fleetSeenLine(lastSeen, now);
  return { state: "standby" as const, route: "Not connected", detail: prefix ? `${prefix}${seen.toLowerCase()}` : seen, lastSeen };
}

function memberMachine(
  member: FleetMember,
  me: FleetMember,
  computer: FleetComputerInput | undefined,
  device: FleetDeviceInput | undefined,
  now: number,
  relayHost: string | null,
): FleetMapMachine {
  const out = member.kind === "computer" && canReach(me, member) && Boolean(member.host);
  const incoming = canReach(member, me);
  const direction = out && incoming ? "both" : out ? "out" : "in";
  const line = out ? { ...drivenLine(computer, now), lastSeen: computer?.lastSeen ?? member.lastSeen ?? null } : incomingLine(member, device, now, relayHost);
  return {
    id: `member:${member.id}`,
    name: member.name,
    kind: fleetKindOf(member),
    state: line.state,
    route: line.route,
    detail: direction === "both" && line.state === "active" ? "Two-way" : line.detail,
    direction,
    member,
    computerId: computer?.id,
    deviceKey: device?.key,
    access: fleetAccessLabel(member.access),
    lastSeen: line.lastSeen,
    related: out || incoming,
  };
}

const requestMachine = (request: FleetRequest): FleetMapMachine => ({
  id: `request:${request.member.id}`,
  name: request.member.name,
  kind: fleetKindOf(request.member),
  state: "waiting",
  route: "Waiting",
  detail: "Waiting for an admin",
  direction: "in",
  request,
  related: true,
});

export function fleetMapMachines({
  snapshot,
  computers,
  devices,
  others,
  now,
  relayHost = null,
}: {
  snapshot: FleetSnapshot;
  computers: FleetComputerInput[];
  devices: FleetDeviceInput[];
  others: MapMachine<MapState>[];
  now: number;
  relayHost?: string | null;
}): FleetMapMachine[] {
  const me = snapshot.members.find((member) => member.id === snapshot.me);
  if (!me) return [];
  const members = snapshot.members
    .filter((member) => member.id !== me.id)
    .map((member) =>
      memberMachine(
        member,
        me,
        computers.find((view) => view.hostId === member.host?.hostId),
        devices.find((device) => device.key === member.key),
        now,
        relayHost,
      ),
    );
  return [...snapshot.requests.map(requestMachine), ...members, ...others.map((machine) => ({ ...machine, related: true }))];
}

export function fleetDirectPairings<C extends FleetComputerInput, D extends FleetDeviceInput>({
  snapshot,
  computers,
  devices,
}: {
  snapshot: FleetSnapshot;
  computers: C[];
  devices: D[];
}) {
  const keys = new Set(snapshot.members.map((member) => member.key));
  const hosts = new Set(snapshot.members.flatMap((member) => (member.host ? [member.host.hostId] : [])));
  return { computers: computers.filter((view) => !hosts.has(view.hostId)), devices: devices.filter((device) => !keys.has(device.key)) };
}

export const FLEET_GHOSTS: FleetMapMachine[] = [
  {
    id: "ghost:phone",
    name: "Your phone",
    kind: "phone",
    state: "standby",
    route: "",
    detail: "Joins by scanning",
    direction: "in",
    related: true,
    ghost: true,
  },
  {
    id: "ghost:computer",
    name: "Other computers",
    kind: "desktop",
    state: "standby",
    route: "",
    detail: "Join with a link",
    direction: "out",
    related: true,
    ghost: true,
  },
];

export const fleetNewRequests = (before: ReadonlySet<string>, snapshot: FleetSnapshot | null) =>
  (snapshot?.requests ?? []).filter((request) => !before.has(request.member.id));
