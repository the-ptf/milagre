import { useRef } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlarmClockIcon, AlarmClockOffIcon } from "@hugeicons/core-free-icons";
import Tooltip from "@/components/primitives/Tooltip";
import { SnoozeMenu, useSnoozeButton } from "../SnoozeMenu";

/** A row's Snooze button: the Snooze options menu, or Wake on a snoozed Chat. `act` runs a choice when the row still allows it. */
export function ChatRowSnooze({
  label,
  snoozed,
  edge,
  act,
  onSnooze,
  onWake,
}: {
  label: string;
  snoozed: boolean;
  edge: boolean;
  act: (action: () => void) => void;
  onSnooze: (until: number) => void;
  onWake: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const snooze = useSnoozeButton((until) => act(() => onSnooze(until)));
  return (
    <>
      <Tooltip label={snoozed ? "Wake" : "Snooze"} align="end" asChild>
        <button
          ref={button}
          type="button"
          data-chat-snooze={snoozed ? "wake" : "snooze"}
          aria-label={snoozed ? `Wake ${label}` : `Snooze ${label}`}
          aria-haspopup={snoozed ? undefined : "menu"}
          aria-expanded={snoozed ? undefined : snooze.open}
          onClick={(event) => {
            event.stopPropagation();
            if (snoozed) act(onWake);
            else snooze.press();
          }}
          className="flex size-5 items-center justify-center rounded-inline text-ink-2 transition-colors hover:text-ink focus-visible:text-ink aria-expanded:text-ink"
        >
          <HugeiconsIcon icon={snoozed ? AlarmClockOffIcon : AlarmClockIcon} size={edge ? 14 : 13} strokeWidth={edge ? 1.8 : 2} color="currentColor" />
        </button>
      </Tooltip>
      {snooze.open && <SnoozeMenu anchor={button} label={`Snooze ${label} until`} onPick={(until) => act(() => onSnooze(until))} onClose={snooze.close} />}
    </>
  );
}
