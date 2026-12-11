import { useRef, useState } from "react";
import { MASCOT_AVATARS } from "@milagre/shared/orchestrator";
import { saveOrchestratorSettings, useMascotLook } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { MenuLabel, MenuRow, Popover } from "../primitives/Popover";
import { CHIP } from "../PromptChip";
import { Mascot } from "./Mascot";

const MASCOT_SIZE = 14;

/** `@Angelo` in a message: Angelo's mascot and name. With `pickable`, a click opens its avatar choices. */
export function AngeloChip({ pickable = false }: { pickable?: boolean }) {
  const look = useMascotLook();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const className = `${CHIP} border-line-strong bg-hover text-ink`;
  const content = (
    <>
      <Mascot size={MASCOT_SIZE} color={look.color} avatar={look.avatar} still className="self-center" />
      <span className="truncate self-baseline">{look.name}</span>
    </>
  );
  if (!pickable)
    return (
      <span data-chip="orchestrator" data-mascot-avatar={look.avatar} className={className}>
        {content}
      </span>
    );
  const pick = (avatar: string) => {
    setOpen(false);
    if (avatar === look.avatar) return;
    void saveOrchestratorSettings({ mascotAvatar: avatar }).catch((error: Error) => undoHistory.notify(`Couldn't change the avatar: ${error.message}`));
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-chip="orchestrator"
        data-mascot-avatar={look.avatar}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Choose ${look.name}'s avatar`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((shown) => !shown);
        }}
        className={`${className} cursor-pointer`}
      >
        {content}
      </button>
      {open && (
        <Popover anchor={trigger} align="start" width={200} label={`${look.name}'s avatar`} onClose={() => setOpen(false)} data-angelo-avatar-menu>
          <MenuLabel>Avatar</MenuLabel>
          {MASCOT_AVATARS.map((avatar) => (
            <MenuRow
              key={avatar.id}
              role="menuitemradio"
              checked={avatar.id === look.avatar}
              data-mascot-avatar-option={avatar.id}
              icon={<Mascot size={18} color={look.color} avatar={avatar.id} still />}
              title={avatar.name}
              onClick={() => pick(avatar.id)}
            />
          ))}
        </Popover>
      )}
    </>
  );
}
