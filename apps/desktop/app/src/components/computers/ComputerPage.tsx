import { useState } from "react";
import { formatDisk } from "@milagre/shared/computer-resources";
import { idleList, sizeOf } from "@milagre/shared/computer-items";
import { formatMemory } from "@milagre/shared/computer-resources";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { MilagreBridge } from "../../electron";
import { useComputerItems, useComputerSettings } from "../../lib/use-computer";
import { buttonClass } from "../primitives/Button";
import { Segmented } from "../primitives/Segmented";
import { ComputerAutomatic } from "./ComputerAutomatic";
import { ComputerGauges } from "./ComputerGauges";
import { UsingDisk } from "./UsingDisk";
import { UsingMemory } from "./UsingMemory";

type Tab = "memory" | "disk";

/** A computer's page: the Memory and Disk gauges, what uses each, and its Automatic settings. `bridge` acts on that computer. */
export function ComputerPage({ bridge, computerId, name, online = true }: { bridge: MilagreBridge; computerId: string; name: string; online?: boolean }) {
  const here = computerId === LOCAL_COMPUTER;
  const { resources, refresh } = useComputerItems(bridge, online, computerId);
  const { settings, ready, save } = useComputerSettings(bridge);
  const [tab, setTab] = useState<Tab>("memory");
  const [canGo, setCanGo] = useState<number | null>(null);
  if (!online) return null;
  if (ready && !settings.enabled)
    return (
      <div data-computers-off className="mt-6 flex items-center justify-between gap-4 rounded-card border border-line px-4 py-3">
        <span className="text-13 text-ink-2">Memory, disk and the automatic part are off on this computer.</span>
        <button type="button" onClick={() => void save({ enabled: true })} className={buttonClass({ variant: "secondary", size: 28 })}>
          Turn on
        </button>
      </div>
    );
  const idle = idleList(resources?.items);
  return (
    <>
      <ComputerGauges resources={resources} settings={settings} canGo={canGo} />
      <div className="mt-6 flex items-center justify-between gap-4">
        <Segmented<Tab>
          label="Using"
          value={tab}
          options={[
            { value: "memory", label: `Using memory${idle.length ? ` · ${formatMemory(sizeOf(idle))} unused` : ""}` },
            { value: "disk", label: `Using disk${canGo ? ` · ${formatDisk(canGo)} can go` : ""}` },
          ]}
          onChange={setTab}
        />
      </div>
      {tab === "memory" && resources?.items && (
        <UsingMemory items={resources.items} others={resources.others} othersRest={resources.othersRest} bridge={bridge} refresh={refresh} />
      )}
      {tab === "disk" && <UsingDisk bridge={bridge} freeBytes={resources?.disk?.available ?? null} here={here} onChange={(check) => setCanGo(check.canGo)} />}
      <ComputerAutomatic bridge={bridge} name={name} here={here} resources={resources} />
    </>
  );
}
