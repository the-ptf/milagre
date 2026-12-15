import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ClipboardIcon, Copy01Icon, Tick02Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { ipcErrorMessage } from "@milagre/shared/result";
import { fleetQr } from "@milagre/shared/fleet-qr";
import { FLEET_INVITE_MS, type FleetMember, type FleetSnapshot } from "@milagre/shared/fleet";
import {
  accessOptionsFor,
  canAllow,
  canChooseAllComputers,
  fleetClock,
  fleetComputerOptions,
  fleetNewRequests,
  type FleetAccess,
  type FleetComputerChoice,
} from "@milagre/shared/fleet-devices";
import { runFleet, useFleetDirectory, watchFleetClosely } from "../../lib/fleet-store";
import { useCopied } from "../../lib/use-copied";
import { Button } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { FieldGroup } from "../primitives/Field";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { Select } from "../primitives/Select";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { FleetAccessSelect, FleetComputersSelect } from "../fleet/FleetAccessPickers";
import { FleetCode } from "../fleet/FleetCode";

function useClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex items-start gap-2.5 text-13 text-ink-2">
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-11 font-semibold text-ink-2">{n}</span>
    <span>{children}</span>
  </li>
);

export function AddDeviceDialog({ onClose }: { onClose: () => void }) {
  const { membership } = useFleetDirectory();
  const snapshot = membership.status === "member" ? membership.snapshot : null;
  const [invite, setInvite] = useState<{ link: string; until: number } | null>(null);
  const [error, setError] = useState("");
  const [before] = useState(() => new Set(snapshot?.requests.map((request) => request.member.id) ?? []));
  const now = useClock(Boolean(invite));
  const { copied, copy } = useCopied(invite?.link ?? "");
  const qr = useMemo(() => (invite ? fleetQr(invite.link) : null), [invite]);
  useEffect(() => watchFleetClosely(), []);
  useEffect(() => {
    let live = true;
    runFleet({ op: "invite" }).then(
      (state) => live && state.link && state.until && setInvite({ link: state.link, until: state.until }),
      (cause) => live && setError(ipcErrorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, []);
  const arrived = fleetNewRequests(before, snapshot).length > 0;
  useEffect(() => {
    if (arrived) onClose();
  }, [arrived, onClose]);
  const left = invite ? Math.min(invite.until - now, FLEET_INVITE_MS) : 0;
  return (
    <Dialog
      data-fleet-add-device
      title="Add a device to your fleet"
      description="One code for phones, iPads and computers."
      onClose={onClose}
      width={560}
      actions={
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="mt-5 flex items-center gap-6 rounded-card bg-inset p-4.5 shadow-hairline">
        <div className="flex size-48 shrink-0 items-center justify-center rounded-window bg-paper p-3 shadow-card">
          {qr ? (
            <svg data-fleet-invite-qr aria-label="Fleet invitation QR code" width="168" height="168" viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <path d={qr.path} fill="black" />
            </svg>
          ) : (
            <SpinnerRing size={20} />
          )}
        </div>
        <ol className="grid flex-1 gap-3">
          <Step n={1}>
            <b className="font-medium text-ink">Phone or iPad:</b> open Milagre, tap <b className="font-medium text-ink">+</b> and scan this code.
          </Step>
          <Step n={2}>
            <b className="font-medium text-ink">Computer:</b> open Milagre, Settings › Devices › Join a fleet, and paste the link.
          </Step>
          <Step n={3}>Allow it when the request pops up. Any admin can.</Step>
        </ol>
      </div>
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
      <div className="mt-3.5 flex items-center gap-3 text-12 text-ink-3 tabular-nums">
        <span className="flex items-center gap-1.5 text-ink-2">
          <SpinnerRing size={14} />
          Waiting for a device…
        </span>
        {invite && (
          <span data-fleet-invite-left className="ml-auto">
            {left > 0 ? `Works for ${fleetClock(left)}` : "This code expired"}
          </span>
        )}
        <Button variant="link" size={24} disabled={!invite} onClick={() => void copy()} className={invite ? "" : "ml-auto"}>
          <Icon icon={copied ? Tick02Icon : Copy01Icon} size={12} />
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
    </Dialog>
  );
}

type JoinStep = "paste" | "wait" | "done";

export function JoinFleetDialog({ initialLink = "", onClose }: { initialLink?: string; onClose: () => void }) {
  const { membership } = useFleetDirectory();
  const [link, setLink] = useState(initialLink);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  const step: JoinStep = membership.status === "member" && joined ? "done" : membership.status === "pending" ? "wait" : "paste";
  useEffect(() => watchFleetClosely(), []);
  useEffect(() => {
    if (membership.status === "pending") setJoined(true);
  }, [membership.status]);
  const join = async () => {
    setBusy(true);
    setError("");
    try {
      if (membership.status === "unavailable") await runFleet({ op: "forget" });
      await runFleet({ op: "join", link: link.trim() });
      setJoined(true);
    } catch (cause) {
      setError(ipcErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  if (step === "wait")
    return (
      <Dialog
        data-fleet-join="wait"
        title="Waiting for an admin"
        description="A request popped up for every admin. Check they see this code."
        onClose={onClose}
        width={480}
      >
        <div className="mt-5 grid justify-items-center gap-4">
          <FleetCode code={membership.status === "pending" ? membership.code : ""} big />
          <span className="flex items-center gap-1.5 text-12 text-ink-2">
            <SpinnerRing size={14} />
            Waiting for approval…
          </span>
        </div>
        <div className="flex justify-center pt-5">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </Dialog>
    );
  if (step === "done")
    return (
      <Dialog
        data-fleet-join="done"
        title="You're in the fleet"
        description="An admin allowed this computer. Its shared computers are in your sidebar."
        onClose={onClose}
        width={480}
        actions={<Button onClick={onClose}>Done</Button>}
      />
    );
  return (
    <Dialog
      data-fleet-join="paste"
      as="form"
      onSubmit={() => void join()}
      title="Join a fleet"
      description="Paste the link an admin copied from Add a device."
      onClose={onClose}
      width={480}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !link.trim().startsWith("milagre://fleet")}>
            Join
          </Button>
        </>
      }
    >
      <FieldGroup
        className="mt-4.5 pr-1"
        aria-label="Fleet invitation"
        placeholder="milagre://fleet?…"
        value={link}
        onChange={(event) => setLink(event.target.value)}
        inputClassName="font-mono text-12"
        leading={<Icon icon={UserGroupIcon} size={14} className="shrink-0 text-ink-3" />}
        trailing={
          <Button
            variant="secondary"
            size={28}
            onClick={() =>
              void navigator.clipboard.readText().then(
                (text) => setLink(text.trim()),
                () => {},
              )
            }
          >
            <Icon icon={ClipboardIcon} size={14} />
            Paste
          </Button>
        }
      />
      <InlineError size={12} className="mt-3">
        {error || (joined && membership.status === "unavailable" ? "The request was denied or expired. Ask an admin for a new link." : "")}
      </InlineError>
    </Dialog>
  );
}

const ROLE_OPTIONS = [
  { value: "member" as const, label: "Member", description: "Uses the computers it reaches" },
  { value: "approver" as const, label: "Can approve joins", description: "Also answers join requests" },
  { value: "admin" as const, label: "Admin", description: "Also changes access and removes devices" },
];

export function ChangeAccessDialog({
  member,
  me,
  snapshot,
  computerDetail,
  onClose,
}: {
  member: FleetMember;
  me: FleetMember;
  snapshot: FleetSnapshot;
  computerDetail: (member: FleetMember) => string;
  onClose: () => void;
}) {
  const [revision, setRevision] = useState(snapshot.revision);
  const [access, setAccess] = useState<FleetAccess>(member.access);
  const [computers, setComputers] = useState<FleetComputerChoice>(member.scope);
  const [role, setRole] = useState(member.role);
  const [error, setError] = useState("");
  const reload = async () => {
    const state = await runFleet({ op: "read" });
    const latest = state.snapshot && "members" in state.snapshot ? state.snapshot : null;
    const current = latest?.members.find((candidate) => candidate.id === member.id);
    if (!latest || !current) return;
    setRevision(latest.revision);
    setAccess(current.access);
    setComputers(current.scope);
    setRole(current.role);
  };
  const [busy, setBusy] = useState(false);
  const options = fleetComputerOptions(snapshot, me)
    .filter((option) => option.id !== member.id)
    .map((option) => ({ id: option.id, name: option.name, detail: computerDetail(option.member) }));
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await runFleet({ op: "edit", id: member.id, revision, access, scope: computers, role });
      onClose();
    } catch (cause) {
      setError(ipcErrorMessage(cause));
      await reload().catch(() => {});
      setBusy(false);
    }
  };
  return (
    <Dialog
      data-fleet-change-access
      title={`Access for ${member.name}`}
      onClose={onClose}
      width={440}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !canAllow(computers)} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="mt-4 grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-2.5 text-12 text-ink-2">
        <span>Access</span>
        <FleetAccessSelect value={access} options={accessOptionsFor(me)} onChange={setAccess} />
        <span>Computers</span>
        <FleetComputersSelect value={computers} options={options} allowAll={canChooseAllComputers(me)} onChange={setComputers} />
        {me.role === "admin" && (
          <>
            <span>Role</span>
            <Select label="Role" value={role} options={ROLE_OPTIONS} onChange={setRole} compact align="start" width={260} triggerClassName="w-full min-w-0" />
          </>
        )}
      </div>
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
    </Dialog>
  );
}

export function LeaveFleetDialog({ lastAdmin, onClose }: { lastAdmin: boolean; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const leave = async () => {
    setBusy(true);
    setError("");
    try {
      await runFleet({ op: "leave" });
      onClose();
    } catch (cause) {
      setError(ipcErrorMessage(cause));
      setBusy(false);
    }
  };
  return (
    <Dialog
      data-fleet-leave
      title="Leave the fleet?"
      description={
        lastAdmin
          ? "You're the only admin. Make another device an admin first, or the fleet can't be managed."
          : "This computer stops sharing its Projects with the fleet and loses the computers it reaches through it."
      }
      onClose={onClose}
      width={440}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void leave()}>
            Leave fleet
          </Button>
        </>
      }
    >
      <InlineError size={12} className="mt-1">
        {error}
      </InlineError>
    </Dialog>
  );
}
