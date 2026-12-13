import { useEffect, useMemo, useRef, useState } from "react";
import { callMascot } from "@milagre/shared/call-mascot";
import { Mic01Icon, MicOff01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import Tooltip from "../primitives/Tooltip";
import { Mascot } from "./Mascot";
import type { CallPhase, useVoiceCall } from "./useVoiceCall";

const BARS = 22;

/** The call's phase, held a moment past hang-up so the pill can leave instead of vanishing. */
function useLeaving(phase: CallPhase) {
  const [last, setLast] = useState<CallPhase>(phase);
  const [leaving, setLeaving] = useState(false);
  if (phase !== "off" && phase !== last) setLast(phase);
  if (phase === "off" && last !== "off" && !leaving) setLeaving(true);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setLeaving(false);
      setLast("off");
    }, 220);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return { shown: phase === "off" ? last : phase, leaving };
}

/** The call, a thin pill floating at the top of the conversation: the mascot, a waveform of whoever talks, mute and end. */
export function VoiceCallPill({ call, name, color }: { call: ReturnType<typeof useVoiceCall>; name: string; color: string }) {
  const wave = useRef<HTMLDivElement>(null);
  const { level } = call;
  const { shown: phase, leaving } = useLeaving(call.phase);
  const mascot = useMemo(() => callMascot(() => level.current), [level]);
  useEffect(() => {
    const history = Array.from({ length: BARS }, () => 0);
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 90) return;
      last = now;
      history.shift();
      history.push(level.current);
      const bars = wave.current?.children;
      if (!bars) return;
      history.forEach((value, index) => {
        const bar = bars[index] as HTMLElement | undefined;
        if (!bar) return;
        bar.style.height = `${4 + Math.min(1, value) * 16}px`;
        bar.style.opacity = String(0.35 + Math.min(1, value) * 0.6);
      });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [level]);

  if (phase === "off") return null;
  const progress = call.setup ? Math.round((call.setup.received / call.setup.size) * 100) : null;
  return (
    <div
      data-voice-call={leaving ? "off" : phase}
      className={`promptbar-surface pointer-events-auto relative flex h-12 items-center gap-1.5 rounded-full border border-line py-1.5 pr-1.5 pl-2 ${leaving ? "voice-call-out" : "voice-call-in"}`}
    >
      <button
        type="button"
        aria-label={phase === "speaking" ? `Stop ${name} talking` : phase === "thinking" ? `${name} is thinking` : name}
        onClick={call.interrupt}
        className="flex size-9 shrink-0 items-center justify-center rounded-full"
      >
        <Mascot size={28} color={color} state={mascot[phase]} />
      </button>
      {phase === "setup" ? (
        <span className="flex w-[136px] flex-col gap-1 px-1">
          <span className="truncate text-12 text-ink-2">{progress === null ? `Waking up ${name}'s voice…` : `Setting up ${name}'s voice · ${progress}%`}</span>
          <span className="h-[3px] overflow-hidden rounded-full bg-field">
            <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress ?? 15}%` }} />
          </span>
        </span>
      ) : call.error?.checkChat ? (
        <span role="status" title={call.error.text} className="w-[136px] px-1 text-center text-12 text-orange-ink">
          Check the chat
        </span>
      ) : (
        <div ref={wave} aria-hidden className="flex h-5 w-[136px] items-center justify-between px-1">
          {Array.from({ length: BARS }, (_, index) => (
            <i key={index} className={`block h-1 w-[3px] rounded-full transition-[height] duration-75 ${phase === "speaking" ? "bg-accent" : "bg-ink-3"}`} />
          ))}
        </div>
      )}
      <Tooltip label={phase === "muted" ? "Unmute" : "Mute"}>
        <button
          type="button"
          aria-label={phase === "muted" ? "Unmute" : "Mute"}
          aria-pressed={phase === "muted"}
          disabled={phase !== "listening" && phase !== "muted"}
          onClick={call.toggleMute}
          className={`flex size-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
            phase === "muted" ? "bg-ink text-on-ink" : "bg-field text-ink-2 enabled:hover:text-ink"
          }`}
        >
          <Icon icon={phase === "muted" ? MicOff01Icon : Mic01Icon} size={16} />
        </button>
      </Tooltip>
      <Tooltip label="End call">
        <button
          type="button"
          aria-label="End call"
          onClick={call.end}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-red text-white"
        >
          <svg
            aria-hidden
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2M3 21 21 3" />
          </svg>
        </button>
      </Tooltip>
    </div>
  );
}
