import { AnimatePresence } from "motion/react";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import { PillSlot } from "../primitives/StatusPill";
import Tooltip from "../primitives/Tooltip";

/** The round pill at the end of the composer's status row that scrolls the transcript back to its end, while it isn't there. */
export function JumpToBottomPill({ jump }: { jump?: () => void }) {
  return (
    <AnimatePresence initial={false}>
      {jump && (
        <PillSlot key="jump-to-bottom" slot="jump-to-bottom" className="flex">
          <Tooltip label="Go to bottom" asChild>
            <button
              type="button"
              aria-label="Go to bottom"
              data-jump-to-bottom
              onClick={jump}
              className="status-pill flex size-7 items-center justify-center rounded-full text-ink-2 transition-[color,scale] hover:text-ink active:scale-press"
            >
              <Icon icon={ArrowDown01Icon} size={14} />
            </button>
          </Tooltip>
        </PillSlot>
      )}
    </AnimatePresence>
  );
}
