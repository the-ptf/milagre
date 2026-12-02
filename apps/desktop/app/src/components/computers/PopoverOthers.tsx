import { memoryPercent } from "@milagre/shared/computer-settings";
import { bridgeFor } from "../../lib/computer-bridge";
import { useComputers } from "../../lib/computers";
import { useComputerItems } from "../../lib/use-computer";
import { buttonClass } from "../primitives/Button";
import { ScrollArea } from "../primitives/ScrollArea";
import { MiniBar } from "./MemoryBar";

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

/** The other paired computers by memory, connected ones first, in a list that scrolls so six or more never stretch the card. */
export function PopoverOthers({ warn, onClose, onOpenSettings }: { warn: number; onClose: () => void; onOpenSettings: (id: string | null) => void }) {
  const { computers } = useComputers();
  const open = (id: string | null) => {
    onClose();
    onOpenSettings(id);
  };
  return (
    <>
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
              warn={warn}
              onOpen={() => open(computer.id)}
            />
          ))}
      </ScrollArea>
      <button type="button" onClick={() => open(null)} className={`${buttonClass({ variant: "secondary", size: 28 })} w-full`}>
        See all computers
      </button>
    </>
  );
}
