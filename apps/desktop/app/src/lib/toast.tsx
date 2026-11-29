import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { toastMs } from "@milagre/shared/undo-history";
import { TOAST_EXIT_MS, ToastCard, useToastTimer, type ToastContent } from "../components/primitives/Toast";

/** A hint that stays while something is in progress (dragging, picking); a toast says what just happened. */
export const TOAST = "rounded-card bg-ink px-3 py-2 text-13 font-medium text-on-ink shadow-overlay";

export type ToastOptions = ToastContent & { ms?: number; attrs?: Record<`data-${string}`, string>; onEnd?: () => void };
type Entry = ToastOptions & { id: number; ms: number; leaving: boolean };

const VISIBLE = 3;
const GAP = 8;
let entries: Entry[] = [];
let nextId = 1;
let host: HTMLDivElement | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function dismiss(id: number) {
  const ending = entries.find((entry) => entry.id === id && !entry.leaving);
  if (!ending) return;
  ending.onEnd?.();
  entries = entries.map((entry) => (entry.id === id ? { ...entry, leaving: true } : entry));
  emit();
  window.setTimeout(() => {
    entries = entries.filter((entry) => entry.id !== id);
    if (!entries.length) host?.hidePopover();
    emit();
  }, TOAST_EXIT_MS);
}

/** Shows a toast over the bottom of the Chat (and over any dialog), stacked on the ones still showing. Returns its dismiss. */
export function showToast(input: string | ToastOptions) {
  const options = typeof input === "string" ? { text: input } : input;
  const id = nextId++;
  const ms = options.ms ?? toastMs({ tone: options.tone, action: !!options.actions?.length });
  const actions = options.actions?.map((action) => ({
    ...action,
    onClick: () => {
      dismiss(id);
      action.onClick();
    },
  }));
  entries = [...entries, { ...options, actions, id, ms, leaving: false }];
  for (const old of entries.filter((entry) => !entry.leaving).slice(0, -VISIBLE)) dismiss(old.id);
  mount();
  emit();
  return () => dismiss(id);
}

function mount() {
  if (!host?.isConnected) {
    host = document.createElement("div");
    host.popover = "manual";
    host.dataset.toast = "";
    host.className =
      "pointer-events-none fixed inset-auto bottom-4 z-[80] m-0 h-0 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 overflow-visible border-0 bg-transparent p-0";
    document.body.append(host);
    createRoot(host).render(<ToastStack />);
  }
  const main = document.querySelector("[data-workspace-main]")?.getBoundingClientRect();
  host.style.left = `${main ? main.left + main.width / 2 : window.innerWidth / 2}px`;
  if (host.matches(":popover-open")) host.hidePopover();
  host.showPopover();
}

function ToastStack() {
  const all = useSyncExternalStore(subscribe, () => entries);
  const [hover, setHover] = useState(false);
  const leave = useRef<number | undefined>(undefined);
  const heights = useRef(new Map<number, number>());
  const [, measured] = useState(0);
  const live = all.filter((entry) => !entry.leaving).toReversed();
  const ordered = [...live, ...all.filter((entry) => entry.leaving)];

  useLayoutEffect(() => {
    let changed = false;
    for (const entry of all) {
      const height = document.querySelector<HTMLElement>(`[data-toast-id="${entry.id}"] > *`)?.offsetHeight ?? 0;
      if (heights.current.get(entry.id) !== height) {
        heights.current.set(entry.id, height);
        changed = true;
      }
    }
    if (changed) measured((count) => count + 1);
  }, [all]);

  let lift = 0;
  return (
    <div
      className="absolute inset-x-0 bottom-0 mx-auto grid w-max max-w-full"
      onMouseEnter={() => {
        window.clearTimeout(leave.current);
        setHover(true);
      }}
      onMouseLeave={() => {
        leave.current = window.setTimeout(() => setHover(false), 150);
      }}
    >
      {ordered.map((entry) => {
        const depth = Math.max(0, live.indexOf(entry));
        const tucked = !hover && depth > 0 && !entry.leaving;
        const y = entry.leaving ? 0 : hover ? lift : depth * 8;
        if (!entry.leaving) lift += (heights.current.get(entry.id) ?? 44) + GAP;
        return (
          <div
            key={entry.id}
            data-toast-id={entry.id}
            className="pointer-events-auto self-end transition-[translate,scale,filter] duration-300 ease-[var(--ease-enter)] [grid-area:1/1]"
            style={{
              translate: `0 ${-y}px`,
              scale: hover || entry.leaving ? 1 : 1 - depth * 0.05,
              filter: hover || !depth ? undefined : `brightness(${1 - depth * 0.12})`,
              zIndex: VISIBLE - depth,
              transformOrigin: "bottom center",
              pointerEvents: entry.leaving ? "none" : undefined,
              height: tucked ? heights.current.get(live[0]!.id) : undefined,
              overflow: tucked ? "hidden" : undefined,
              borderRadius: tucked ? "var(--radius-card)" : undefined,
            }}
          >
            <StackedToast entry={entry} paused={hover} />
          </div>
        );
      })}
    </div>
  );
}

function StackedToast({ entry, paused }: { entry: Entry; paused: boolean }) {
  useToastTimer(entry.ms, paused || entry.leaving, () => dismiss(entry.id));
  return <ToastCard toast={entry} ms={entry.ms} paused={paused} leaving={entry.leaving} attrs={entry.leaving ? {} : entry.attrs} />;
}
