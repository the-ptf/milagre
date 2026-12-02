import { CONTEXT_GRADIENT } from "@milagre/shared/context-settings";

/** Memory in use as the Context bar draws it, with ticks where Warn (orange) and Clean up (ink) sit. */
export function MemoryBar({ percent, warn, cleanup }: { percent: number; warn: number; cleanup: number }) {
  return (
    <div className="relative h-3 w-full" role="img" aria-label={`Memory ${percent}% in use; Warn at ${warn}%; Clean up at ${cleanup}%`}>
      <div className="absolute inset-x-0 top-1 h-1.5 overflow-hidden rounded-full bg-line-strong">
        <div
          className="absolute inset-0 rounded-full"
          style={{ background: CONTEXT_GRADIENT, clipPath: `inset(0 ${100 - Math.max(0, Math.min(100, percent))}% 0 0 round 3px)` }}
        />
      </div>
      <span aria-hidden className="absolute top-0 h-3 w-0.5 -translate-x-1/2 rounded-full bg-orange" style={{ left: `${warn}%` }} />
      <span aria-hidden className="absolute top-0 h-3 w-0.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: `${cleanup}%` }} />
    </div>
  );
}

export function MiniBar({ percent, hot }: { percent: number; hot: boolean }) {
  return (
    <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-line-strong">
      <span className={`block h-full ${hot ? "bg-orange" : "bg-ink-3"}`} style={{ width: `${percent}%` }} />
    </span>
  );
}
