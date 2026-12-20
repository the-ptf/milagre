import type { TaskCard } from "../../lib/orchestrator-board";
import type { ArtifactRef } from "../../model";
import { DesignThumb } from "../agents/ArtifactCard";
import { useTaskDesigns } from "./task-designs";

/** The designs a waiting task's Chat saved, as thumbnails that open it on that design: the options to pick from first when it waits on a pick. */
export function TaskDesignStrip({ card, onOpenDesign }: { card: TaskCard; onOpenDesign: (design: ArtifactRef) => void }) {
  const designs = useTaskDesigns(card.kind === "chat" ? card.key : null);
  if (!card.key || designs.length === 0) return null;
  const offered = new Set(card.designPick?.options.map((option) => option.id));
  const options = designs.filter((design) => offered.has(design.id));
  const shown = options.length > 1 ? options : designs;
  const picking = Boolean(card.designPick);
  return (
    <div data-orchestrator-designs data-picking={picking || undefined} className="flex flex-col gap-1">
      <span className="text-12 text-ink-3">
        {picking ? "Open one to compare and choose" : designs.length === 1 ? "1 design to review" : `${designs.length} designs to review`}
      </span>
      <div className="-mx-1 flex gap-1 overflow-x-auto">
        {shown.map((design) => (
          <DesignThumb key={design.id} chatId={card.key} design={design} size="small" onOpen={() => onOpenDesign(design)} />
        ))}
      </div>
    </div>
  );
}
