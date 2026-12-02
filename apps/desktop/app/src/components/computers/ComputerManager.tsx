import type { MilagreBridge } from "../../electron";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { useComputerItems } from "../../lib/use-computer";
import { ComputerAutomatic } from "./ComputerAutomatic";
import { UsingMemory } from "./UsingMemory";

/** What runs on one computer and what can be done about it, in its Settings page. `bridge` acts on that computer. */
export function ComputerManager({ bridge, computerId, name, online = true }: { bridge: MilagreBridge; computerId: string; name: string; online?: boolean }) {
  const { resources, refresh } = useComputerItems(bridge, online, computerId);
  if (!online) return null;
  return (
    <>
      {resources?.items && (
        <UsingMemory items={resources.items} others={resources.others} othersRest={resources.othersRest} bridge={bridge} refresh={refresh} />
      )}
      <ComputerAutomatic bridge={bridge} name={name} here={computerId === LOCAL_COMPUTER} resources={resources} />
    </>
  );
}
