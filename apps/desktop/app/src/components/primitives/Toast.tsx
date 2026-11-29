import { useEffect, useRef, useState, type ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import type { ToastTone } from "@milagre/shared/undo-history";
import { Icon } from "./Icon";

export type ToastAction = {
  label: string;
  onClick: () => void;
  shortcut?: string;
  keyshortcuts?: string;
  attrs?: Record<`data-${string}`, string>;
};

export type ToastContent = {
  text: ReactNode;
  detail?: string;
  tone?: ToastTone;
  icon?: IconSvgElement;
  mark?: ReactNode;
  actions?: ToastAction[];
};

export const TOAST_EXIT_MS = 180;

/** Runs `onEnd` after `ms`, holding the time left while `paused`. */
export function useToastTimer(ms: number, paused: boolean, onEnd: () => void) {
  const left = useRef(ms);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => end.current(), left.current);
    return () => {
      window.clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - started));
    };
  }, [paused]);
}

/** Keeps the last value on screen for the exit animation after it goes away. */
export function useToastPresence<T>(value: T | null) {
  const [shown, setShown] = useState(value);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (value) {
      setShown(value);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const timer = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, TOAST_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [value]);
  return { shown: value ?? shown, leaving: !value && leaving };
}

function ToastMark({ tone, icon, mark }: Pick<ToastContent, "tone" | "icon" | "mark">) {
  if (mark) return <span className="grid size-5 shrink-0 place-items-center">{mark}</span>;
  if (tone === "success")
    return (
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-green text-on-green">
        <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={2.6} color="currentColor" aria-hidden />
      </span>
    );
  if (tone === "error")
    return <span className="grid size-5 shrink-0 place-items-center rounded-full bg-red text-12 leading-none font-semibold text-on-red">!</span>;
  if (icon)
    return (
      <span className="grid size-5 shrink-0 place-items-center opacity-75">
        <Icon icon={icon} size={16} />
      </span>
    );
  return null;
}

/** The ink card every desktop toast uses: a mark, the text, an optional detail line, its buttons and the time it has left. */
export function ToastCard({
  toast,
  ms,
  paused = false,
  leaving = false,
  className = "",
  attrs,
}: {
  toast: ToastContent;
  ms: number;
  paused?: boolean;
  leaving?: boolean;
  className?: string;
  attrs?: Record<`data-${string}`, string>;
}) {
  const { text, detail, actions } = toast;
  return (
    <div
      role="status"
      aria-live="polite"
      {...attrs}
      className={`relative flex min-h-11 items-center gap-2.5 overflow-hidden rounded-card bg-ink py-2 pl-3 text-13 text-on-ink shadow-overlay ${actions?.length ? "pr-1.5" : "pr-3.5"} ${className}`}
      style={{
        animation: leaving ? `toast-out ${TOAST_EXIT_MS}ms var(--ease-enter) forwards` : "toast-in var(--duration-slow) var(--ease-enter) backwards",
      }}
    >
      <ToastMark {...toast} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{text}</span>
        {detail && <span className="mt-0.5 block text-12 text-on-ink/70">{detail}</span>}
      </span>
      {actions?.map((action) => (
        <button
          key={action.label}
          type="button"
          {...action.attrs}
          aria-keyshortcuts={action.keyshortcuts}
          onClick={action.onClick}
          className="relative flex h-7 shrink-0 items-center gap-1.5 rounded-control bg-on-ink/14 px-2.5 font-medium transition-[background-color,scale] hover:bg-on-ink/22 active:scale-[0.97]"
        >
          {action.label}
          {action.shortcut && (
            <span aria-hidden className="tabular-nums opacity-55">
              {action.shortcut}
            </span>
          )}
        </button>
      ))}
      <span
        aria-hidden
        className="absolute inset-x-3 bottom-0 h-0.5 origin-left rounded-full bg-on-ink/25"
        style={{ animation: `toast-life ${ms}ms linear forwards`, animationPlayState: paused || leaving ? "paused" : "running" }}
      />
    </div>
  );
}
