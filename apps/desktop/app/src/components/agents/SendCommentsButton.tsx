import Tooltip from "../primitives/Tooltip";
import { Button } from "../primitives/Button";
import { SEND_AT_ONCE, sendCommentsLabel } from "./comment-batch";

/**
 * Sends every draft comment on a surface (a Browser page, the design canvas, the Artifact page) to the agent in one
 * message, with their count; shown while there is a draft.
 */
export function SendCommentsButton({
  total,
  canSend,
  sending,
  failed,
  slot,
  onSend,
}: {
  total: number;
  canSend: boolean;
  sending: boolean;
  failed: boolean;
  slot: string;
  onSend: () => void;
}) {
  if (!total) return null;
  const count = Math.min(total, SEND_AT_ONCE);
  return (
    <Tooltip label={sendCommentsLabel({ canSend, failed, total })} side="bottom" align="end">
      <Button variant={failed ? "danger" : "primary"} size={24} data-slot={slot} disabled={!canSend || sending} onClick={onSend} className="pr-1.5">
        {failed ? "Retry send" : "Send"}
        <span className={`rounded-full px-1.5 text-11 tabular-nums ${failed ? "bg-on-red/20" : "bg-on-ink/20"}`}>
          {total > count ? `${count} of ${total}` : count}
        </span>
      </Button>
    </Tooltip>
  );
}
