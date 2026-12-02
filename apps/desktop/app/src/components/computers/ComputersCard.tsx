import { useEffect, useMemo, useState } from "react";
import { CheckmarkCircle02Icon, Globe02Icon, ServerStack01Icon, SourceCodeSquareIcon, Tick02Icon, UnavailableIcon, BotIcon } from "@hugeicons/core-free-icons";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { ipcErrorMessage } from "@milagre/shared/result";
import { formatMemory, type ComputerResources } from "@milagre/shared/computer-resources";
import { idleList, idleRow, sizeOf, usageLine, type PopoverRow } from "@milagre/shared/computer-items";
import { memoryPercent, type ComputerSettings } from "@milagre/shared/computer-settings";
import type { FreeResult, FreeState } from "../../computers-bridge";
import type { MilagreBridge } from "../../electron";
import { bridgeFor } from "../../lib/computer-bridge";
import { focusedOn } from "../../lib/focused-chat";
import { useComputers } from "../../lib/computers";
import { useComputerItems } from "../../lib/use-computer";
import { Checkbox } from "../primitives/Checkbox";
import { Icon } from "../primitives/Icon";
import { ScrollArea } from "../primitives/ScrollArea";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { buttonClass } from "../primitives/Button";
import { MemoryBar, MiniBar } from "./MemoryBar";

const ICONS = { agent: BotIcon, browser: Globe02Icon, terminal: SourceCodeSquareIcon, server: ServerStack01Icon } as const;
type Phase = "pick" | "work" | "done";
type Run = { row: PopoverRow; pid: number; state: FreeState | "wait" };

const size = (bytes: number) => formatMemory(bytes);

function OtherComputer({ id, name, online, warn, onOpen }: { id: string; name: string; online: boolean; warn: number; onOpen: () => void }) {
  const { resources } = useComputerItems(bridgeFor(id), online, id);
  const percent = resources ? memoryPercent(resources.memory) : null;
  const hot = percent !== null && percent >= warn;
  return (
    <button type="button" onClick={onOpen} className="flex h-8 w-full items-center gap-3 rounded-control px-2 text-12 hover:bg-hover">
      <span className="min-w-0 flex-1 truncate text-left text-ink">{name}</span>
      {online && percent !== null ? (
        <>
          <span className="w-16 shrink-0">
            <MiniBar percent={percent} hot={hot} />
          </span>
          <span className={`w-8 shrink-0 text-right tabular-nums ${hot ? "text-orange-ink" : "text-ink-2"}`}>{percent}%</span>
        </>
      ) : (
        <span className="text-ink-3">{online ? "Checking…" : "Not connected"}</span>
      )}
    </button>
  );
}

function RunMark({ state }: { state: Run["state"] }) {
  if (state === "ok")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-green/20 text-green-ink">
        <Icon icon={Tick02Icon} size={12} />
      </span>
    );
  if (state === "forced")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-orange/20 text-orange-ink">
        <Icon icon={Tick02Icon} size={12} />
      </span>
    );
  if (state === "quitting" || state === "forcing") return <SpinnerRing size={14} />;
  if (state === "wait") return <span className="size-3 rounded-full border border-line-strong" />;
  return <Icon icon={UnavailableIcon} size={14} className="text-ink-3" />;
}

function runDetail(run: Run): string {
  const kind = run.row.detail.split(" · ")[0];
  switch (run.state) {
    case "quitting":
      return "Closing…";
    case "forcing":
      return "Taking a while, closing it now…";
    case "ok":
      return `${kind} · closed`;
    case "forced":
      return `${kind} · closed (it needed a push)`;
    case "busy":
      return "Working right now, left open";
    case "refused":
      return "Left open";
    case "failed":
      return "Couldn't close it";
    default:
      return run.row.detail;
  }
}

export function ComputersCard({
  settings,
  resources,
  refresh,
  onClose,
  onOpenSettings,
}: {
  settings: ComputerSettings;
  resources: ComputerResources | null;
  refresh: () => void;
  onClose: () => void;
  onOpenSettings: (id: string | null) => void;
}) {
  const bridge = window.milagre as MilagreBridge;
  const [restarted, setRestarted] = useState<Set<string>>(new Set());
  const [restartError, setRestartError] = useState<string | null>(null);
  const { computers } = useComputers();
  const [phase, setPhase] = useState<Phase>("pick");
  const [picks, setPicks] = useState<Set<string> | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [outcome, setOutcome] = useState<{ before: number | null; after: number | null; freed: number; results: FreeResult[] } | null>(null);
  const idle = useMemo(() => idleList(resources?.items), [resources]);
  const rows = useMemo(() => idle.map(idleRow), [idle]);
  const chosen = picks ?? new Set(idle.map((item) => item.id));
  const selected = idle.filter((item) => chosen.has(item.id));
  const usage = resources ? usageLine(resources) : null;
  const hot = usage?.percent != null && usage.percent >= settings.warn;

  useEffect(() => {
    if (phase !== "work") return;
    return bridge.onComputerProgress((event) => setRuns((current) => current.map((run) => (run.row.id === event.id ? { ...run, state: event.state } : run))));
  }, [bridge, phase]);

  async function stop() {
    const asked = selected;
    setRuns(asked.map((item) => ({ row: idleRow(item), pid: item.pid, state: "wait" })));
    setPhase("work");
    try {
      const result = await bridge.freeComputerItems({ ids: asked.map((item) => item.id), focused: focusedOn(LOCAL_COMPUTER) });
      setRuns((current) => current.map((run) => ({ ...run, state: result.results.find((entry) => entry.id === run.row.id)?.state ?? run.state })));
      setOutcome(result);
    } catch {
      setOutcome({ before: usage?.percent ?? null, after: null, freed: 0, results: [] });
    }
    setPhase("done");
    refresh();
  }

  const stopped = runs.filter((run) => run.state === "ok" || run.state === "forced");
  const doneCount = runs.filter((run) => run.state !== "wait" && run.state !== "quitting" && run.state !== "forcing").length;
  const list = (
    <ScrollArea as="ul" className="max-h-60">
      {(phase === "pick" ? rows.map((row): Run => ({ row, pid: 0, state: "wait" })) : runs).map((run) => (
        <li key={run.row.id}>
          {phase === "pick" ? (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-control px-2 py-1.5 hover:bg-hover">
              <Checkbox
                checked={chosen.has(run.row.id)}
                aria-label={run.row.title}
                onCheckedChange={(on) =>
                  setPicks((current) => {
                    const next = new Set(current ?? chosen);
                    if (on) next.add(run.row.id);
                    else next.delete(run.row.id);
                    return next;
                  })
                }
              />
              <Icon icon={ICONS[run.row.icon]} size={14} className="shrink-0 text-ink-3" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-13 text-ink">{run.row.title}</span>
                <span className="truncate text-12 text-ink-3">{run.row.detail}</span>
              </span>
              <span className="text-12 tabular-nums text-ink-2">{size(run.row.bytes)}</span>
            </label>
          ) : (
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <span className="flex w-4 justify-center">
                <RunMark state={run.state} />
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-13 text-ink">{run.row.title}</span>
                <span className={`truncate text-12 ${run.state === "forcing" || run.state === "forced" ? "text-orange-ink" : "text-ink-3"}`}>
                  {runDetail(run)}
                </span>
              </span>
              {phase === "done" && outcome?.results.find((result) => result.id === run.row.id)?.restartable && !restarted.has(run.row.id) ? (
                <button
                  type="button"
                  className={buttonClass({ variant: "secondary", size: 24 })}
                  onClick={() =>
                    void bridge.restartComputerItem({ id: run.row.id }).then(
                      () => setRestarted((current) => new Set(current).add(run.row.id)),
                      (error) => setRestartError(ipcErrorMessage(error)),
                    )
                  }
                >
                  Open again
                </button>
              ) : (
                <span className="text-12 tabular-nums text-ink-2">
                  {restarted.has(run.row.id) ? "Opened again" : run.state === "ok" || run.state === "forced" ? `−${size(run.row.bytes)}` : size(run.row.bytes)}
                </span>
              )}
            </div>
          )}
        </li>
      ))}
    </ScrollArea>
  );

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className={`text-20 font-semibold tabular-nums ${hot ? "text-orange-ink" : "text-ink"}`}>{usage?.percent ?? "–"}%</span>
          <span className="text-12 tabular-nums text-ink-2">{usage ? `${usage.used} in use` : "Checking…"}</span>
        </div>
        <span className="text-12 text-ink-3">This computer</span>
      </div>
      <MemoryBar percent={usage?.percent ?? 0} warn={settings.warn} cleanup={settings.cleanup} />
      {phase === "done" && outcome && (
        <p className="flex items-start gap-2 text-13 tabular-nums">
          <Icon icon={CheckmarkCircle02Icon} className="mt-0.5 shrink-0 text-green-ink" />
          <span>
            Closed <b>{stopped.length}</b> {stopped.length === 1 ? "thing" : "things"}, freed{" "}
            <b>{size(sizeOf(stopped.map((run) => ({ bytes: run.row.bytes }))))}</b>.
            {outcome.before !== null && outcome.after !== null ? ` Memory went from ${outcome.before}% to ${outcome.after}%.` : ""}
          </span>
        </p>
      )}
      <div className="flex items-center justify-between text-11 font-medium text-ink-3">
        <span>
          {phase === "pick"
            ? "Not in use right now"
            : phase === "work"
              ? `Closing ${Math.min(doneCount + 1, runs.length)} of ${runs.length}…`
              : "What was closed"}
        </span>
        <span className="tabular-nums">
          {phase === "pick" ? rows.length : phase === "work" ? `${size(sizeOf(stopped.map((run) => ({ bytes: run.row.bytes }))))} freed` : ""}
        </span>
      </div>
      {phase === "pick" && rows.length === 0 ? <p className="py-2 text-12 text-ink-3">Nothing to close. Everything open is being used.</p> : list}
      {phase === "pick" && (
        <>
          <button
            type="button"
            data-computers-free
            disabled={selected.length === 0}
            onClick={() => void stop()}
            className={`${buttonClass({ variant: "ghost", size: 32 })} w-full ${hot ? "bg-orange/15 text-orange-ink" : "bg-hover text-ink"}`}
          >
            {selected.length ? `Free up ${size(sizeOf(selected))}` : "Nothing selected"}
          </button>
          <p className="text-11 text-ink-3">
            Anything your assistant is working on is left alone. Your files stay safe, and assistants open again when you message them.
          </p>
        </>
      )}
      {phase === "work" && <p className="text-11 text-ink-3">Each one gets a few seconds to close by itself first.</p>}
      {restartError && (
        <p role="alert" className="text-11 text-red-ink">
          {restartError}
        </p>
      )}
      {phase === "done" && (
        <>
          <p className="text-11 text-ink-3">Assistants open again by themselves when you message them.</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setPhase("pick");
                setPicks(null);
              }}
              className={`${buttonClass({ variant: "secondary", size: 28 })} flex-1`}
            >
              Back
            </button>
            <button type="button" onClick={onClose} className={`${buttonClass({ variant: "primary", size: 28 })} flex-1`}>
              Done
            </button>
          </div>
        </>
      )}
      <div className="-mx-4 border-t border-line" />
      <p className="text-11 font-medium text-ink-3">Other computers{computers.length > 1 ? ` · ${computers.length}` : ""}</p>
      {computers.length === 0 && <p className="text-12 text-ink-3">No other computers.</p>}
      <ScrollArea as="div" className="-mx-2 max-h-40">
        {[...computers]
          .sort((a, b) => Number(b.state === "online") - Number(a.state === "online"))
          .map((computer) => (
            <OtherComputer
              key={computer.id}
              id={computer.id}
              name={computer.name}
              online={computer.state === "online"}
              warn={settings.warn}
              onOpen={() => {
                onClose();
                onOpenSettings(computer.id);
              }}
            />
          ))}
      </ScrollArea>
      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenSettings(null);
        }}
        className={`${buttonClass({ variant: "secondary", size: 28 })} w-full`}
      >
        See all computers
      </button>
    </div>
  );
}
