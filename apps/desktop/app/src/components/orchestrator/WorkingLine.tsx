import { useEffect, useState } from "react";
import { WORKING_STEPS } from "@milagre/shared/orchestrator-thread";
import { useMotionScale } from "../../lib/ease";
import { SweepText } from "../primitives/SweepText";
import { Mascot, type Look } from "./Mascot";

const LOOK_MS = 700;
const STEP_TICKS = 2;
const CHEER_MS = 2600;
const LOOKS: Look[] = [
  { x: -0.85, y: -0.15 },
  { x: 0.75, y: -0.35 },
  { x: 0.2, y: 0.55 },
  { x: -0.5, y: 0.35 },
  { x: 0.85, y: 0.1 },
  { x: 0, y: -0.7 },
];

/** While the Orchestrator reads a message or places a task: Pebble looking around, what it is doing, and for how long. */
export function WorkingLine({ since, color }: { since: number; color: string }) {
  const scale = useMotionScale();
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick((value) => value + 1);
      setNow(Date.now());
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const step = Math.floor(tick / STEP_TICKS) % WORKING_STEPS.length;
  return (
    <div role="status" data-orchestrator-working className="mt-3 flex items-center gap-2.5 px-1 pt-1 text-12 text-ink-3">
      <span className="sr-only">Working</span>
      <Mascot size={28} color={color} mood="thinking" look={scale ? (LOOKS[tick % LOOKS.length] ?? null) : null} />
      <span aria-hidden className="flex min-w-0 items-center gap-1.5">
        <SweepText key={step} running className="truncate" style={scale ? { animation: "fade-up var(--duration-base) var(--ease-enter)" } : undefined}>
          {WORKING_STEPS[step]}
        </SweepText>
        <span className="shrink-0 tabular-nums">· {Math.max(0, Math.floor((now - since) / 1000))}s</span>
      </span>
    </div>
  );
}

/** A task finished while the page was open: Pebble hops for a moment beside it, then leaves the line on its own. */
export function CheerLine({ text, color }: { text: string; color: string }) {
  const scale = useMotionScale();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setGone(true), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div role="status" data-orchestrator-cheer className="mt-3 flex items-center px-1 pt-1 text-12 font-medium text-ink-2">
      <span
        aria-hidden
        className="flex shrink-0 overflow-hidden transition-[opacity,width,margin] duration-slow ease-enter"
        style={{ width: gone ? 0 : 28, marginRight: gone ? 0 : 10, opacity: gone ? 0 : 1 }}
      >
        <Mascot
          size={28}
          color={color}
          mood="happy"
          className={scale ? "orchestrator-hop" : ""}
          style={scale ? { animationDuration: `${800 * scale}ms`, animationIterationCount: 3 } : undefined}
        />
      </span>
      <span className="min-w-0 truncate">{text}</span>
    </div>
  );
}
