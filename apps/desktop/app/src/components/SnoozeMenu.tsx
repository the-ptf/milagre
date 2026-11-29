import { useState, type RefObject } from "react";
import { snoozeChoices, snoozeTimeLabel } from "@milagre/shared/snooze";
import { useSettings } from "../lib/settings";
import { MenuRow, Popover } from "./primitives/Popover";

/** The Snooze options (Settings › Chat › Snooze options) under a Snooze button. */
export function SnoozeMenu({
  anchor,
  label,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  label: string;
  onPick: (until: number) => void;
  onClose: () => void;
}) {
  const { snoozePresets } = useSettings();
  const [openedAt] = useState(() => Date.now());
  return (
    <span className="contents" onKeyDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}>
      <Popover anchor={anchor} label={label} onClose={onClose} width={240} data-snooze-menu>
        {snoozeChoices(openedAt, snoozePresets).map((choice) => (
          <MenuRow
            key={choice.id}
            data-snooze-choice={choice.id}
            title={choice.label}
            trailing={snoozeTimeLabel(choice.until, openedAt)}
            onClick={(event) => {
              event.stopPropagation();
              onClose();
              onPick(choice.until);
            }}
          />
        ))}
      </Popover>
    </span>
  );
}

/** A Snooze button's press: the options menu when there are any, else Snooze for the Settings › Chat duration. */
export function useSnoozeButton(onSnooze: (until: number) => void) {
  const { snoozePresets, snoozeMinutes } = useSettings();
  const [open, setOpen] = useState(false);
  return {
    open,
    close: () => setOpen(false),
    press: () => {
      if (snoozeChoices(Date.now(), snoozePresets).length > 0) setOpen((was) => !was);
      else onSnooze(Date.now() + snoozeMinutes * 60_000);
    },
  };
}
