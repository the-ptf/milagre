import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ipcErrorMessage } from "@milagre/shared/result";
import { machineKindOf } from "@milagre/shared/computer-map";
import {
  FLEET_ANSWERED_MS,
  FLEET_ARM_MS,
  FLEET_CODE_CAPTION,
  accessOptionsFor,
  answeredDetail,
  answeredTitle,
  canAllow,
  canAnswerRequests,
  canChooseAllComputers,
  defaultComputerChoice,
  fleetComputerOptions,
  fleetCountdown,
  fleetKindLabel,
  fleetKindOf,
  type FleetAccess,
  type FleetComputerChoice,
  type FleetRequest,
} from "@milagre/shared/fleet-devices";
import type { FleetMember, FleetSnapshot } from "@milagre/shared/fleet";
import type { ComputerView, PendingDevice } from "../../electron";
import { useComputers } from "../../lib/computers";
import { answerFleetRequest, dismissFleetAnswer, useFleetDirectory, type FleetDirectory } from "../../lib/fleet-store";
import { allowQuestion } from "../../lib/pending-devices";
import { usePendingDevices } from "../../lib/use-pending-devices";
import { FleetAccessSelect, FleetComputersSelect, type ComputerOption } from "./FleetAccessPickers";
import { FleetAnsweredCard, FleetCardBehind, FleetRequestCard } from "./FleetRequestCard";
import { useTopLayerHost } from "./useTopLayerHost";

const OUT_MS = 240;
type Choice = { access: FleetAccess; computers: FleetComputerChoice };
type Item = { id: string; fleet?: FleetRequest; direct?: PendingDevice };

function computerDetail(member: FleetMember, me: FleetMember, computers: ComputerView[]) {
  if (member.id === me.id) return "This computer";
  const view = computers.find((computer) => computer.hostId === member.host?.hostId);
  if (!view) return member.host ? "Not connected" : "Not sharing yet";
  return view.state === "online" ? "Online" : view.state === "connecting" || view.state === "reconnecting" ? "Connecting…" : "Offline";
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function AnsweredItem({ answer }: { answer: FleetDirectory["answers"][number] }) {
  const [leaving, setLeaving] = useState(false);
  const id = answer.request.member.id;
  useEffect(() => {
    const leave = setTimeout(() => setLeaving(true), FLEET_ANSWERED_MS);
    const gone = setTimeout(() => dismissFleetAnswer(id), FLEET_ANSWERED_MS + OUT_MS);
    return () => {
      clearTimeout(leave);
      clearTimeout(gone);
    };
  }, [id]);
  return <FleetAnsweredCard id={id} allowed={answer.outcome === "allowed"} title={answeredTitle(answer)} detail={answeredDetail(answer)} leaving={leaving} />;
}

const laterKey = (item: Item) => (item.fleet ? `${item.id}:${item.fleet.code}` : `${item.id}:${item.direct?.code ?? ""}`);

function openItems(
  snapshot: FleetSnapshot | null,
  me: FleetMember | null,
  direct: PendingDevice[],
  later: ReadonlySet<string>,
  focus: string,
  now: number,
): Item[] {
  const fleet = me && snapshot && canAnswerRequests(me) ? snapshot.requests.filter((request) => request.until > now) : [];
  const items: Item[] = [
    ...fleet.map((request) => ({ id: `fleet:${request.member.id}`, fleet: request })),
    ...direct.map((device) => ({ id: `direct:${device.key}`, direct: device })),
  ].filter((item) => item.id === focus || !later.has(laterKey(item)));
  const focused = items.find((item) => item.id === focus);
  return focused ? [focused, ...items.filter((item) => item !== focused)] : items;
}

export function FleetRequests() {
  const directory = useFleetDirectory();
  const { requests: direct, answer: answerDirect } = usePendingDevices();
  const { computers } = useComputers();
  const [later, setLater] = useState<ReadonlySet<string>>(() => new Set());
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(() => new Map());
  const [armedId, setArmedId] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [flashing, setFlashing] = useState("");
  const [focus, setFocus] = useState("");
  const member = directory.membership.status === "member" ? directory.membership : null;
  const snapshot = member?.snapshot ?? null;
  const me = member?.me ?? null;
  const hasAny = Boolean(snapshot?.requests.length || direct.length || directory.answers.length);
  const now = useNow(hasAny);
  const items = openItems(snapshot, me, direct, later, focus, now);
  const top = items[0];
  const answers = directory.answers;
  const shown = answers.length > 0 || Boolean(top);
  const host = useTopLayerHost(
    shown,
    { "data-fleet-requests": "" },
    "fixed inset-auto top-14 right-4 m-0 w-[340px] overflow-visible border-0 bg-transparent p-0",
  );

  useEffect(() => {
    if (!top) return;
    const timer = setTimeout(() => setArmedId(top.id), FLEET_ARM_MS);
    return () => clearTimeout(timer);
  }, [top?.id]);

  useEffect(() => {
    const { id, count } = directory.flash;
    if (!count) return;
    setFocus(`fleet:${id}`);
    setFlashing(`fleet:${id}`);
    const timer = setTimeout(() => setFlashing(""), 700);
    return () => clearTimeout(timer);
  }, [directory.flash]);

  if (!shown) return null;

  const defer = (item: Item) => {
    if (focus === item.id) setFocus("");
    setLater((current) => new Set([...current, laterKey(item)]));
  };

  const run = async (item: Item, allow: boolean, choice?: Choice) => {
    setBusy(true);
    setFailure(null);
    try {
      if (item.fleet && choice) await answerFleetRequest(item.fleet, allow, choice);
      else if (item.direct) await answerDirect(item.direct.key, allow);
    } catch (cause) {
      setFailure({ id: item.id, message: ipcErrorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  const card = (item: Item) => {
    const position = { index: 0, count: items.length };
    const armed = armedId === item.id;
    const error = failure?.id === item.id ? failure.message : null;
    const flash = flashing === item.id;
    if (item.direct) {
      const device = item.direct;
      const kind = machineKindOf(device.name ?? "", { phone: device.kind === "phone" });
      return (
        <FleetRequestCard
          key={item.id}
          id={item.id}
          kind={kind}
          title={allowQuestion(device)}
          subtitle={fleetKindLabel(kind)}
          code={device.code ?? null}
          caption={FLEET_CODE_CAPTION}
          position={position}
          onLater={() => defer(item)}
          armed={armed}
          busy={busy}
          error={error}
          flash={flash}
          onDeny={() => void run(item, false)}
          onAllow={() => void run(item, true)}
        />
      );
    }
    const request = item.fleet!;
    const options: ComputerOption[] = fleetComputerOptions(snapshot!, me!).map((option) => ({
      id: option.id,
      name: option.name,
      detail: computerDetail(option.member, me!, computers),
    }));
    const choice = choices.get(item.id) ?? { access: "chats" as const, computers: defaultComputerChoice(me!) };
    const choose = (next: Choice) => setChoices((current) => new Map(current).set(item.id, next));
    const countdown = fleetCountdown(request.until, now);
    const kind = fleetKindOf(request.member);
    return (
      <FleetRequestCard
        key={item.id}
        id={item.id}
        kind={kind}
        title={`${request.member.name} wants to join your fleet`}
        subtitle={
          <>
            {fleetKindLabel(kind)}
            <span className="mx-1.5 text-ink-4">·</span>
            <span data-fleet-countdown className={`tabular-nums ${countdown.low ? "text-orange-ink" : ""}`}>
              {countdown.text}
            </span>
          </>
        }
        code={request.code}
        caption={FLEET_CODE_CAPTION}
        position={position}
        onLater={() => defer(item)}
        pickers={
          <>
            <FleetAccessSelect value={choice.access} options={accessOptionsFor(me!)} onChange={(access) => choose({ ...choice, access })} />
            <FleetComputersSelect
              value={choice.computers}
              options={options}
              allowAll={canChooseAllComputers(me!)}
              onChange={(picked) => choose({ ...choice, computers: picked })}
            />
          </>
        }
        armed={armed}
        busy={busy}
        allowDisabled={!canAllow(choice.computers)}
        error={error}
        flash={flash}
        onDeny={() => void run(item, false, choice)}
        onAllow={() => void run(item, true, choice)}
      />
    );
  };

  return createPortal(
    <div className="grid gap-3">
      {answers.map((answer) => (
        <AnsweredItem key={answer.request.member.id} answer={answer} />
      ))}
      {top && (
        <div className="relative isolate">
          {items.length > 1 && <FleetCardBehind />}
          {card(top)}
        </div>
      )}
    </div>,
    host,
  );
}
