import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { GridViewIcon, Menu01Icon } from "@hugeicons/core-free-icons";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { FleetMember, FleetSnapshot, FleetState } from "@milagre/shared/fleet";
import type { PairedDevice } from "../../electron";
import { fleetAdminsLine, fleetClock, fleetProtectionLine, fleetRoleLabel, type FleetMapMachine } from "@milagre/shared/fleet-devices";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { useComputers } from "../../lib/computers";
import { bridgeFor } from "../../lib/computer-bridge";
import { onFleetInvitation } from "../../lib/fleet-invitation";
import { useSettingsFindTarget } from "../../lib/settings-find";
import { connectFleetComputer, flashFleetRequest, runFleet, useFleetDirectory, watchFleetClosely } from "../../lib/fleet-store";
import { showToast } from "../../lib/toast";
import { Button } from "../primitives/Button";
import { InlineError } from "../primitives/InlineError";
import { Segmented } from "../primitives/Segmented";
import { FleetCode } from "../fleet/FleetCode";
import { AddDeviceDialog, ChangeAccessDialog, JoinFleetDialog, LeaveFleetDialog } from "./FleetDeviceDialogs";
import { computerDetailFor, FleetDevicesList, FleetDevicesMap, useFleetMachines, type DeviceActions } from "./FleetDevicesMap";
import { FleetSharingSettings } from "./FleetSharingSettings";
import { DevicesSettings, OtherComputersSetting, PublishedPagesSettings, ResourcesGroup } from "./DevicesSettings";
import { ComputerUseRow, ComputerUseSettings } from "./ComputerUseSettings";
import { BaguetteSettings } from "./BaguetteSettings";
import { SimlockSettings } from "./SimlockSettings";
import { Group } from "./SettingsGroup";
import { useComputersView } from "./ThisMacMap";

type Dialog = { kind: "add" } | { kind: "join"; link: string } | { kind: "leave" } | { kind: "access"; member: FleetMember } | null;

const VIEW_OPTIONS = [
  { value: "map" as const, label: "Map", icon: GridViewIcon },
  { value: "list" as const, label: "List", icon: Menu01Icon },
];

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function useHidden() {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const hide = (id: string, on: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return [hidden, hide] as const;
}

type Removal = "fleet" | "pairing" | "computer";

function removalOf(machine: FleetMapMachine, me: FleetMember | null): Removal | null {
  if (machine.request || machine.ghost) return null;
  if (machine.member && me?.role === "admin" && machine.member.id !== me.id) return "fleet";
  if (machine.deviceKey) return "pairing";
  if (!machine.member && machine.computerId) return "computer";
  return null;
}

async function commitRemove(machine: FleetMapMachine, removal: Removal, replaceDevices: (devices: PairedDevice[]) => void) {
  if (removal === "fleet") await runFleet({ op: "remove", id: machine.member!.id });
  else if (removal === "pairing") replaceDevices(await bridgeFor(LOCAL_COMPUTER).removeDevice(machine.deviceKey!));
  else await window.milagre.computers.remove(machine.computerId!);
}

const REMOVED: Record<Removal, (name: string) => string> = {
  fleet: (name) => `Removed ${name} from your fleet`,
  pairing: (name) => `Unpaired ${name} from this computer`,
  computer: (name) => `Removed ${name}`,
};

function useDeviceActions(
  me: FleetMember | null,
  hide: (id: string, on: boolean) => void,
  openAccess: (member: FleetMember) => void,
  replaceDevices: (devices: PairedDevice[]) => void,
): DeviceActions {
  return useMemo(
    () => ({
      canChangeAccess: (machine) => Boolean(machine.member) && me?.role === "admin" && machine.member?.id !== me.id,
      canRemove: (machine) => removalOf(machine, me) !== null,
      connect: (machine) => {
        if (machine.member) void connectFleetComputer(machine.member.id).catch((cause: unknown) => showToast({ text: ipcErrorMessage(cause), tone: "error" }));
      },
      remove: (machine) => {
        const removal = removalOf(machine, me);
        if (!removal) return;
        hide(machine.id, true);
        let undone = false;
        showToast({
          text: REMOVED[removal](machine.name),
          actions: [
            {
              label: "Undo",
              onClick: () => {
                undone = true;
                hide(machine.id, false);
              },
            },
          ],
          onEnd: () =>
            window.setTimeout(() => {
              if (undone) return;
              commitRemove(machine, removal, replaceDevices).then(
                () => {
                  if (removal === "pairing") hide(machine.id, false);
                },
                (cause: unknown) => {
                  hide(machine.id, false);
                  showToast({ text: ipcErrorMessage(cause), tone: "error" });
                },
              );
            }, 0),
        });
      },
      tryNow: (machine) => {
        const id = machine.computerId;
        if (!id) return;
        window.milagre.computers.redial(id).then(
          (next) => {
            const online = next.computers.find((computer) => computer.id === id)?.state === "online";
            showToast(online ? { text: `${machine.name} is back online` } : { text: `${machine.name} is still offline`, tone: "error" });
          },
          (cause: unknown) => showToast({ text: ipcErrorMessage(cause), tone: "error" }),
        );
      },
      changeAccess: (machine) => {
        if (machine.member) openAccess(machine.member);
      },
      showRequest: (machine) => {
        if (machine.request) flashFleetRequest(machine.request.member.id);
      },
    }),
    [me, hide, openAccess, replaceDevices],
  );
}

function FleetChip({ me }: { me: FleetMember | null }) {
  if (!me) return null;
  return (
    <span data-fleet-role className="flex h-6 items-center rounded-full bg-field px-2.5 text-12 font-medium text-ink-2">
      Fleet · {fleetRoleLabel(me.role)}
    </span>
  );
}

function PendingGroup({ code, until, onCancel }: { code: string; until: number; onCancel: () => void }) {
  const now = useNow(true);
  const left = Math.max(0, until - now);
  return (
    <Group title="Waiting to join">
      <div data-fleet-pending className="grid justify-items-center gap-3 px-4 py-5 text-center">
        <FleetCode code={code} big />
        <p className="text-13 text-ink-2">Ask an admin to allow this computer. Their request shows this code.</p>
        <p className="text-12 text-ink-3">{left ? `Works for ${fleetClock(left)}` : "This request expired. Join again with a new link."}</p>
        <Button variant="ghost" onClick={onCancel}>
          Cancel request
        </Button>
      </div>
    </Group>
  );
}

function FleetCard({ snapshot, onLeave }: { snapshot: FleetSnapshot; onLeave: () => void }) {
  const protection = fleetProtectionLine(snapshot);
  return (
    <div data-fleet-card className="mt-6 flex items-center gap-3 rounded-card bg-surface px-4 py-3 shadow-card">
      <span className="grid min-w-0 flex-1 gap-px">
        <span className="truncate text-13 font-medium text-ink">Your fleet</span>
        <span className="truncate text-12 text-ink-2">{fleetAdminsLine(snapshot)}</span>
        {protection && <span className="text-12 text-ink-3">{protection}</span>}
      </span>
      <Button variant="danger-ghost" size={28} data-fleet-leave-open onClick={onLeave}>
        Leave fleet…
      </Button>
    </div>
  );
}

function MemberExtras({ state, snapshot }: { state: FleetState; snapshot: FleetSnapshot }) {
  const [computerUse, setComputerUse] = useState(false);
  const found = useSettingsFindTarget();
  useLayoutEffect(() => {
    if (found?.section === "fleet") setComputerUse(false);
  }, [found]);
  if (computerUse) return <ComputerUseSettings parent="Devices" onBack={() => setComputerUse(false)} />;
  return (
    <>
      <FleetSharingSettings state={state} snapshot={snapshot} />
      <DevicesSettings fleet />
      <OtherComputersSetting />
      <Group title="Automation">
        <ComputerUseRow onOpen={() => setComputerUse(true)} />
      </Group>
      <ResourcesGroup />
      <Group title="Simulators">
        <BaguetteSettings />
        <SimlockSettings />
      </Group>
      <Group title="Designs and artifacts">
        <PublishedPagesSettings />
      </Group>
    </>
  );
}

function DevicesHeader({
  me,
  member,
  onAdd,
  onJoin,
  onCreate,
}: {
  me: FleetMember | null;
  member: boolean;
  onAdd: () => void;
  onJoin: () => void;
  onCreate: () => void;
}) {
  const actions = member ? (
    me?.role !== "member" && (
      <Button data-fleet-add-open onClick={onAdd}>
        Add device
      </Button>
    )
  ) : (
    <span className="flex gap-2">
      <Button variant="secondary" data-fleet-join-open onClick={onJoin}>
        Join a fleet
      </Button>
      <Button data-fleet-create onClick={onCreate}>
        Create fleet
      </Button>
    </span>
  );
  return (
    <div data-settings-title className="flex items-start justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <div className="flex min-h-8 items-center gap-2.5">
          <h1 className="text-22 font-semibold tracking-[-0.01em] text-ink">Devices</h1>
          <FleetChip me={me} />
        </div>
        <p className="text-13 text-ink-2">
          {member
            ? "Your phones and computers, how they reach this computer, and who can join."
            : "Join a fleet to use your phones and computers together, or create one."}
        </p>
      </div>
      {actions}
    </div>
  );
}

export function FleetDevicesPage() {
  const { thisMac, computers } = useComputers();
  const { state, membership, error } = useFleetDirectory();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [view, setView] = useComputersView();
  const [hidden, hide] = useHidden();
  const [actionError, setActionError] = useState("");
  const snapshot = membership.status === "member" ? membership.snapshot : null;
  const me = membership.status === "member" ? membership.me : null;
  const { machines, replaceDevices } = useFleetMachines(snapshot, hidden);
  const related = useMemo(() => machines.filter((machine) => machine.related), [machines]);
  const openAccess = useMemo(() => (member: FleetMember) => setDialog({ kind: "access", member }), []);
  const actions = useDeviceActions(me, hide, openAccess, replaceDevices);
  useEffect(() => watchFleetClosely(), []);
  useEffect(() => onFleetInvitation((link) => setDialog({ kind: "join", link })), []);
  const run = (command: Parameters<typeof runFleet>[0]) => {
    setActionError("");
    runFleet(command).catch((cause: unknown) => setActionError(ipcErrorMessage(cause)));
  };
  const member = membership.status === "member";
  const lastAdmin = Boolean(
    snapshot && me?.role === "admin" && snapshot.members.length > 1 && snapshot.members.filter((item) => item.role === "admin").length === 1,
  );
  return (
    <div data-fleet-devices={membership.status}>
      <DevicesHeader
        me={me}
        member={member}
        onAdd={() => setDialog({ kind: "add" })}
        onJoin={() => setDialog({ kind: "join", link: "" })}
        onCreate={() => run({ op: "create" })}
      />
      {member && (
        <div className="mt-5 mb-2 flex justify-end">
          <Segmented label="View" value={view} options={VIEW_OPTIONS} onChange={setView} dataKey="fleet-view" />
        </div>
      )}
      <div className={member ? "" : "mt-5"}>
        {member && view === "list" ? (
          <FleetDevicesList machines={machines} actions={actions} />
        ) : (
          <FleetDevicesMap
            hubName={thisMac}
            me={me}
            machines={related}
            empty={!member || related.length === 0}
            actions={actions}
            onAdd={() => setDialog(member ? { kind: "add" } : { kind: "join", link: "" })}
          />
        )}
      </div>
      <InlineError size={12} className="mt-3">
        {actionError || error}
      </InlineError>
      {membership.status === "pending" && <PendingGroup code={membership.code} until={membership.until} onCancel={() => run({ op: "forget" })} />}
      {membership.status === "unavailable" && (
        <Group title="Not in the fleet">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <p className="text-13 text-ink-2">This computer was denied or removed. Clear it to join or create another fleet.</p>
            <Button variant="secondary" onClick={() => run({ op: "forget" })}>
              Clear
            </Button>
          </div>
        </Group>
      )}
      {snapshot && me && <FleetCard snapshot={snapshot} onLeave={() => setDialog({ kind: "leave" })} />}
      {snapshot && state && <MemberExtras state={state} snapshot={snapshot} />}
      {dialog?.kind === "add" && <AddDeviceDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "join" && <JoinFleetDialog key={dialog.link} initialLink={dialog.link} onClose={() => setDialog(null)} />}
      {dialog?.kind === "leave" && <LeaveFleetDialog lastAdmin={lastAdmin} onClose={() => setDialog(null)} />}
      {dialog?.kind === "access" && snapshot && me && (
        <ChangeAccessDialog
          member={dialog.member}
          me={me}
          snapshot={snapshot}
          computerDetail={computerDetailFor(computers, me)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
