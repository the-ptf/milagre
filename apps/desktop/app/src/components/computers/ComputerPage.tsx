import { useState } from "react";
import { formatDisk } from "@milagre/shared/computer-resources";
import { idleList, sizeOf } from "@milagre/shared/computer-items";
import { formatMemory } from "@milagre/shared/computer-resources";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { MilagreBridge } from "../../electron";
import { useComputerItems, useComputerSettings } from "../../lib/use-computer";
import { Segmented } from "../primitives/Segmented";
import { ComputerAutomatic } from "./ComputerAutomatic";
import { ComputerGauges } from "./ComputerGauges";
import { UsingDisk } from "./UsingDisk";
import { UsingMemory } from "./UsingMemory";

type Tab = "memory" | "disk";

/** On a computer's Settings page while Computers is on in Church: the Memory and Disk gauges, what uses each, and its Automatic settings. `bridge` acts on that computer. */
export function ComputerPage({ bridge, computerId, name, online = true }: { bridge: MilagreBridge; computerId: string; name: string; online?: boolean }) {
  const here = computerId === LOCAL_COMPUTER;
  const { settings, ready } = useComputerSettings(bridge);
  const on = online && ready && settings.enabled;
  const { resources, refresh } = useComputerItems(bridge, on, computerId);
  const [tab, setTab] = useState<Tab>("memory");
  const [canGo, setCanGo] = useState<number | null>(null);
  if (!on) return null;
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
