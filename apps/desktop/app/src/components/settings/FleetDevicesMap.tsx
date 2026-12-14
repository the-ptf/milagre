import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { MoreHorizontalIcon, RefreshIcon, SecurityCheckIcon } from "@hugeicons/core-free-icons";
import type { MapState } from "@milagre/shared/computer-map";
import { machineKindOf } from "@milagre/shared/computer-map";
import type { FleetMember, FleetSnapshot } from "@milagre/shared/fleet";
import { FLEET_GHOSTS, fleetDirectPairings, fleetKindLabel, fleetMapMachines, fleetSeenLine, type FleetMapMachine } from "@milagre/shared/fleet-devices";
import type { ComputerView } from "../../electron";
import { useComputers } from "../../lib/computers";
import { thisMacMachines } from "../../lib/computer-map";
import { useMotionScale } from "../../lib/ease";
import { thisComputer } from "../../lib/shortcut-hints";
import { Button, IconButton } from "../primitives/Button";
import { Popover } from "../primitives/Popover";
import { ComputerMap } from "./ComputerMap";
import { KIND_ICON } from "../fleet/FleetRequestCard";
import { Icon } from "./settings-parts";
import { usePairedDeviceRoutes } from "./ThisMacMap";

const STATE_TEXT: Record<MapState, string> = {
  active: "In use",
  standby: "Standby",
  offline: "Offline",
  degraded: "Access removed",
  waiting: "Waiting",
  connecting: "Connecting…",
};
const CHIP: Record<MapState, string> = {
  active: "bg-green-tint text-green-ink",
  standby: "bg-field text-ink-2",
  offline: "bg-field text-ink-3",
  degraded: "bg-red-tint text-red-ink",
  waiting: "bg-orange-tint text-orange-ink",
  connecting: "bg-field text-ink-2",
};
const ORDER: MapState[] = ["waiting", "connecting", "active", "degraded", "standby", "offline"];
const SIDE = { in: "Uses this computer", both: "Two-way", out: "Reached from here" } as const;

const directIds = (machine: FleetMapMachine): FleetMapMachine => ({
  ...machine,
  computerId: machine.computerId ?? (machine.id.startsWith("computer:") ? machine.id.slice("computer:".length) : undefined),
  deviceKey: machine.deviceKey ?? (machine.id.startsWith("device:") ? machine.id.slice("device:".length) : undefined),
  access: machine.access ?? "Paired directly",
});

export function useFleetMachines(snapshot: FleetSnapshot | null, hidden: ReadonlySet<string>) {
  const { computers } = useComputers();
  const { devices, replaceDevices, relayHost } = usePairedDeviceRoutes();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const machines = useMemo(() => {
    if (!snapshot) return [];
    const direct = fleetDirectPairings({ snapshot, computers, devices });
    const others = thisMacMachines(direct.computers, direct.devices, now, relayHost);
    return fleetMapMachines({ snapshot, computers, devices, others, now, relayHost })
      .map(directIds)
      .filter((machine) => !hidden.has(machine.id));
  }, [snapshot, computers, devices, now, relayHost, hidden]);
  return { machines, replaceDevices };
}

export function computerDetailFor(computers: ComputerView[], me: FleetMember) {
  return (member: FleetMember) => {
    if (member.id === me.id) return "This computer";
    const view = computers.find((computer) => computer.hostId === member.host?.hostId);
    if (!view) return member.host ? "Not connected" : "Not sharing yet";
    return view.state === "online" ? "Online" : "Offline";
  };
}

export type DeviceActions = {
  canChangeAccess: (machine: FleetMapMachine) => boolean;
  canRemove: (machine: FleetMapMachine) => boolean;
  connect: (machine: FleetMapMachine) => void;
  remove: (machine: FleetMapMachine) => void;
  tryNow: (machine: FleetMapMachine) => void;
  changeAccess: (machine: FleetMapMachine) => void;
  showRequest: (machine: FleetMapMachine) => void;
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-2.5 py-1.5 text-12">
      <span className="text-ink-3">{label}</span>
      <span className="truncate text-right font-medium text-ink">{children}</span>
    </div>
  );
}

function StateChip({ state }: { state: MapState }) {
  return (
    <span
      data-device-state={state}
      className={`flex h-[22px] shrink-0 items-center gap-1 rounded-full px-2 text-11 font-medium whitespace-nowrap ${CHIP[state]}`}
    >
      {STATE_TEXT[state]}
    </span>
  );
}

function lastSeenText(machine: FleetMapMachine, now: number) {
  if (machine.state === "connecting") return "Reconnecting…";
  if (machine.state === "active") return "Now";
  return machine.lastSeen ? fleetSeenLine(machine.lastSeen, now).replace(/^Seen /, "") : "—";
}

function DevicePopover({
  machine,
  anchor,
  actions,
  onClose,
}: {
  machine: FleetMapMachine;
  anchor: RefObject<HTMLButtonElement | null>;
  actions: DeviceActions;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => Date.now());
  const offlineComputer = machine.state === "offline" && machine.direction !== "in" && Boolean(machine.computerId);
  const connectable = Boolean(machine.member?.host) && machine.direction !== "in" && !machine.computerId;
  const act = (run: (machine: FleetMapMachine) => void) => () => {
    onClose();
    run(machine);
  };
  return (
    <Popover anchor={anchor} align="start" width={248} role="dialog" label={machine.name} onClose={onClose} data-device-popover={machine.id}>
      <div className="p-1.5">
        <div className="mb-1 flex items-center gap-2.5 border-b border-line pb-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-field text-ink-2">
            <Icon icon={KIND_ICON[machine.kind]} size={16} />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate text-13 font-medium text-ink">{machine.name}</span>
            <span className="truncate text-11 text-ink-3">{fleetKindLabel(machine.kind)}</span>
          </span>
          <StateChip state={machine.state} />
        </div>
        {machine.state === "waiting" ? (
          <p className="py-1.5 text-12 text-ink-2">Asking to join your fleet. Answer the request at the top right.</p>
        ) : (
          <>
            <Row label="Access">{machine.access}</Row>
            <Row label="Route">{machine.state === "active" ? machine.route : "—"}</Row>
            <Row label="Last seen">{lastSeenText(machine, openedAt)}</Row>
          </>
        )}
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2.5">
          {machine.state === "waiting" && (
            <Button variant="secondary" size={28} className="flex-1" data-device-show-request onClick={act(actions.showRequest)}>
              Show request
            </Button>
          )}
          {offlineComputer && (
            <Button variant="secondary" size={28} className="flex-1" data-device-try-now onClick={act(actions.tryNow)}>
              <Icon icon={RefreshIcon} size={14} />
              Try now
            </Button>
          )}
          {connectable && (
            <Button variant="secondary" size={28} className="flex-1" data-device-connect onClick={act(actions.connect)}>
              Connect
            </Button>
          )}
          {!offlineComputer && actions.canChangeAccess(machine) && (
            <Button variant="secondary" size={28} className="flex-1" data-device-change-access onClick={act(actions.changeAccess)}>
              <Icon icon={SecurityCheckIcon} size={14} />
              Change access
            </Button>
          )}
          {actions.canRemove(machine) && (
            <Button variant="danger-ghost" size={28} data-device-remove onClick={act(actions.remove)}>
              Remove
            </Button>
          )}
        </div>
      </div>
    </Popover>
  );
}

export function FleetDevicesMap({
  hubName,
  me,
  machines,
  empty,
  actions,
  onAdd,
}: {
  hubName: string;
  me: FleetMember | null;
  machines: FleetMapMachine[];
  empty: boolean;
  actions: DeviceActions;
  onAdd: () => void;
}) {
  const live = useMotionScale() > 0;
  const [selected, setSelected] = useState<string | null>(null);
  const label = thisComputer.charAt(0).toUpperCase() + thisComputer.slice(1);
  return (
    <div className="overflow-hidden rounded-card shadow-card">
      <ComputerMap
        hubName={hubName}
        hubKind={machineKindOf(hubName)}
        hubLabel={me ? `${label} · ${me.role}` : label}
        machines={empty ? FLEET_GHOSTS : machines}
        height={360}
        searchLabel="Find a device"
        fleet={{
          live,
          selected,
          onSelect: setSelected,
          onGhost: onAdd,
          renderPopover: (machine, anchor) => <DevicePopover machine={machine} anchor={anchor} actions={actions} onClose={() => setSelected(null)} />,
        }}
      />
    </div>
  );
}

function ListRow({ machine, actions }: { machine: FleetMapMachine; actions: DeviceActions }) {
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div data-device-list-row={machine.id} className="flex min-h-14 items-center gap-3 px-4 py-2 not-first:border-t not-first:border-line">
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-control bg-field text-ink-2">
        <Icon icon={KIND_ICON[machine.kind]} size={16} />
      </span>
      <span className="grid min-w-0 flex-1 gap-px">
        <span className="truncate text-13 font-medium text-ink">{machine.name}</span>
        <span className="truncate text-12 text-ink-2">
          {machine.related ? SIDE[machine.direction] : "Not connected to this computer"}
          <span className="mx-1.5 text-ink-4">·</span>
          {machine.access ?? "Waiting for an admin"}
        </span>
      </span>
      <StateChip state={machine.state} />
      <IconButton ref={more} label={`More for ${machine.name}`} icon={MoreHorizontalIcon} aria-expanded={open} onClick={() => setOpen((shown) => !shown)} />
      {open && <DevicePopover machine={machine} anchor={more} actions={actions} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function FleetDevicesList({ machines, actions }: { machines: FleetMapMachine[]; actions: DeviceActions }) {
  const sorted = [...machines].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  return (
    <div data-device-list className="rounded-card bg-surface shadow-card">
      {sorted.length ? (
        sorted.map((machine) => <ListRow key={machine.id} machine={machine} actions={actions} />)
      ) : (
        <div className="px-4 py-8 text-center">
          <p className="text-13 font-medium text-ink">No devices yet</p>
          <p className="mt-1 text-12 text-ink-2">Create a fleet, then add your phone and computers.</p>
        </div>
      )}
    </div>
  );
}
