import { useEffect, useMemo, useState } from "react";
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { formatMemory, type ComputerResources } from "@milagre/shared/computer-resources";
import { busyRows, idleList, idleRow, sizeOf, usageLine } from "@milagre/shared/computer-items";
import type { ComputerSettings } from "@milagre/shared/computer-settings";
import type { FreeResult } from "../../computers-bridge";
import type { MilagreBridge } from "../../electron";
import { focusedOn } from "../../lib/focused-chat";
import { Icon } from "../primitives/Icon";
import { Segmented } from "../primitives/Segmented";
import { buttonClass } from "../primitives/Button";
import { PopoverHeader } from "./PopoverHeader";
import { PopoverAutomatic, PopoverDisk } from "./PopoverAutomaticDisk";
import { PopoverInUse } from "./PopoverInUse";
import { PopoverOthers } from "./PopoverOthers";
import { PopoverRunList, type Run } from "./PopoverRunList";

const size = (bytes: number) => formatMemory(bytes);
type Phase = "pick" | "work" | "done";

export function ComputersCard({
  settings,
  resources,
  refresh,
  save,
  onClose,
  onOpenSettings,
}: {
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
  settings: ComputerSettings;
  resources: ComputerResources | null;
  refresh: () => void;
  onClose: () => void;
  onOpenSettings: (id: string | null) => void;
}) {
  const bridge = window.milagre as MilagreBridge;
  const [restartError, setRestartError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("pick");
  const [tab, setTab] = useState<"idle" | "busy">("idle");
  const [picks, setPicks] = useState<Set<string> | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [outcome, setOutcome] = useState<{ before: number | null; after: number | null; freed: number; results: FreeResult[] } | null>(null);
  const idle = useMemo(() => idleList(resources?.items), [resources]);
  const rows = useMemo(() => idle.map(idleRow), [idle]);
  const chosen = picks ?? new Set(idle.map((item) => item.id));
  const selected = idle.filter((item) => chosen.has(item.id));
  const busyCount = busyRows(resources?.items).length;
  const onBusy = phase === "pick" && tab === "busy" && busyCount > 0;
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
    <PopoverRunList
      phase={phase}
      rows={rows}
      runs={runs}
      chosen={chosen}
      restartable={(id) => Boolean(outcome?.results.find((result) => result.id === id)?.restartable)}
      onPick={(id, on) =>
        setPicks((current) => {
          const next = new Set(current ?? chosen);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        })
      }
      onError={setRestartError}
      bridge={bridge}
    />
  );

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <PopoverHeader usage={usage} warn={settings.warn} cleanup={settings.cleanup} />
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
      {phase === "pick" && busyCount > 0 ? (
        <Segmented<"idle" | "busy">
          label="Show"
          value={tab}
          options={[
            { value: "idle", label: `Not in use · ${rows.length}` },
            { value: "busy", label: `In use · ${busyCount}` },
          ]}
          onChange={setTab}
        />
      ) : (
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
      )}
      {onBusy && <PopoverInUse items={resources?.items} bridge={bridge} refresh={refresh} />}
      {!onBusy && (
        <>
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
      {phase === "pick" && (
        <>
          <div className="-mx-4 mt-1 border-t border-line" />
          <PopoverAutomatic settings={settings} save={save} onOpenSettings={() => (onClose(), onOpenSettings(null))} />
          <PopoverDisk
            bridge={bridge}
            free={resources?.disk?.available ?? null}
            total={resources?.disk?.total ?? null}
            onOpenSettings={() => (onClose(), onOpenSettings(null))}
          />
        </>
      )}
      <div className="-mx-4 border-t border-line" />
      <PopoverOthers warn={settings.warn} onClose={onClose} onOpenSettings={onOpenSettings} />
    </div>
  );
}
