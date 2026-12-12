import { Button } from "../primitives/Button";

/** Under the composer: View checkpoints for a Chat that only keeps its history, and the composer's note. */
export function ComposerFooter({ onViewCheckpoints, note, onRestore }: { onViewCheckpoints?: () => void; note?: string; onRestore?: () => void }) {
  return (
    <>
      {onViewCheckpoints && (
        <Button variant="ghost" onClick={onViewCheckpoints}>
          View checkpoints
        </Button>
      )}
      {note && (
        <p data-composer-note className="mt-1.5 px-2 text-12 text-ink-3">
          {note}
        </p>
      )}
      {note && onRestore && (
        <Button variant="ghost" onClick={onRestore} className="self-start">
          Restore Chat
        </Button>
      )}
    </>
  );
}
