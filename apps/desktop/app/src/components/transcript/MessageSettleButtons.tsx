import { useRef } from "react";
import { AlarmClockIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import Tooltip from "../primitives/Tooltip";
import { SnoozeMenu, useSnoozeButton } from "../SnoozeMenu";

const BUTTON = "flex size-7 items-center justify-center rounded-control text-ink-3 transition-colors hover:bg-hover hover:text-ink";

export function MessageSettleButtons({ onSettle }: { onSettle: (snoozeUntil?: number) => void }) {
  const snoozeButton = useRef<HTMLButtonElement>(null);
  const snooze = useSnoozeButton((until) => onSettle(until));
  return (
    <>
      <Tooltip label="Mark Done">
        <button type="button" data-message-done aria-label="Mark Done" onClick={() => onSettle()} className={BUTTON}>
          <Icon icon={Tick02Icon} size={14} />
        </button>
      </Tooltip>
      <Tooltip label="Snooze">
        <button
          ref={snoozeButton}
          type="button"
          data-message-snooze
          aria-label="Snooze"
          aria-haspopup="menu"
          aria-expanded={snooze.open}
          onClick={snooze.press}
          className={`${BUTTON} ${snooze.open ? "bg-hover text-ink" : ""}`}
        >
          <Icon icon={AlarmClockIcon} size={14} />
        </button>
      </Tooltip>
      {snooze.open && <SnoozeMenu anchor={snoozeButton} label="Snooze until" onPick={(until) => onSettle(until)} onClose={snooze.close} />}
    </>
  );
}
