import type { MilagreBridge } from "../../electron";
import { useComputerItems } from "../../lib/use-computer";
import { UsingMemory } from "./UsingMemory";

/** What runs on one computer and what can be done about it, in its Settings page. `bridge` acts on that computer. */
export function ComputerManager({ bridge, computerId, online = true }: { bridge: MilagreBridge; computerId: string; online?: boolean }) {
  const { resources, refresh } = useComputerItems(bridge, online, computerId);
  if (!online || !resources?.items) return null;
  return <UsingMemory items={resources.items} bridge={bridge} refresh={refresh} />;
}
