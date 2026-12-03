import { CommentAdd01Icon, HighlighterIcon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";

/** Over text selected on the page: highlight it for the agent as it is, or with a comment. */
export function SelectionPill({
  left,
  top,
  below,
  onHighlight,
  onComment,
}: {
  left: number;
  top: number;
  below?: number;
  onHighlight: () => void;
  onComment: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      data-slot="artifact-selection-pill"
      className={`absolute z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-control bg-surface p-0.5 text-ink shadow-overlay ${below === undefined ? "-translate-y-full" : ""}`}
      style={{ left, top: below === undefined ? top - 8 : below + 8, animation: "pop-in 160ms cubic-bezier(0.23,1,0.32,1) backwards" }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <button type="button" onClick={onHighlight} className="flex h-6 items-center gap-1.5 rounded-chip px-2 text-12 font-medium hover:bg-hover">
        <Icon icon={HighlighterIcon} size={14} />
        Highlight
      </button>
      <button type="button" onClick={onComment} className="flex h-6 items-center gap-1.5 rounded-chip px-2 text-12 font-medium hover:bg-hover">
        <Icon icon={CommentAdd01Icon} size={14} />
        Comment
        <span className="text-11 opacity-60">C</span>
      </button>
    </div>
  );
}
