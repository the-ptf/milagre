import { useId, useLayoutEffect, useState, type Ref } from "react";
import { ComputerIcon, HourglassIcon, LaptopIcon, SmartphoneIcon, Tablet01Icon } from "@hugeicons/core-free-icons";
import type { MapEdge, MapMachine, MapMachineKind, MapState, PlacedMachine } from "@milagre/shared/computer-map";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { Icon } from "./settings-parts";

export type MapItem = MapMachine<MapState> & { ghost?: boolean };

const KIND_ICON = { laptop: LaptopIcon, desktop: ComputerIcon, phone: SmartphoneIcon, tablet: Tablet01Icon } as const;
const STROKE: Record<MapState, string> = {
  active: "var(--green)",
  standby: "var(--ink-4)",
  offline: "var(--ink-4)",
  degraded: "var(--red)",
  waiting: "var(--orange)",
  connecting: "var(--ink-3)",
};
const DOT: Record<MapState, string> = {
  active: "bg-green",
  standby: "bg-ink-4",
  offline: "bg-ink-4",
  degraded: "bg-red",
  waiting: "bg-orange",
  connecting: "bg-ink-4",
};
const PILL: Record<MapState, string> = {
  active: "bg-green-tint text-green-ink",
  standby: "bg-field text-ink-2",
  offline: "bg-field text-ink-3",
  degraded: "bg-red-tint text-red-ink",
  waiting: "bg-orange-tint text-orange-ink",
  connecting: "bg-surface text-ink-2 shadow-hairline",
};
const DASH: Partial<Record<MapState, string>> = { offline: "4 4", waiting: "6 4", connecting: "3 5" };
const STATE_LABEL: Record<MapState, string> = {
  active: "in use",
  standby: "standby",
  offline: "offline",
  degraded: "refused",
  waiting: "waiting",
  connecting: "connecting",
};
export const LEGENDS = {
  computers: [
    { label: "In use", state: "active" },
    { label: "Standby", state: "standby" },
    { label: "Offline", state: "offline" },
    { label: "Refused", state: "degraded" },
  ],
  fleet: [
    { label: "In use", state: "active" },
    { label: "Standby", state: "standby" },
    { label: "Offline", state: "offline" },
    { label: "Waiting", state: "waiting" },
  ],
} as const satisfies Record<string, readonly { label: string; state: MapState }[]>;

export function Arrowheads({ id }: { id: string }) {
  return (
    <defs>
      {(Object.keys(STROKE) as MapState[]).map((state) => (
        <marker key={state} id={`${id}-${state}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke={STROKE[state]} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      ))}
    </defs>
  );
}

export function MachineTile({ kind, state, hub = false, live = false }: { kind: MapMachineKind; state?: MapState; hub?: boolean; live?: boolean }) {
  return (
    <span className={`relative flex size-8 shrink-0 items-center justify-center rounded-control ${hub ? "bg-ink text-on-ink" : "bg-field text-ink-2"}`}>
      <Icon icon={KIND_ICON[kind]} size={16} />
      {state && state !== "waiting" && (
        <span
          aria-hidden
          className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface ${DOT[state]} ${live && state === "active" ? "fleet-breathe" : ""}`}
        />
      )}
    </span>
  );
}

function cardLook(machine: MapItem, selected: boolean, dimmed: boolean, fleet: boolean, live: boolean) {
  if (machine.ghost) return "border-[1.5px] border-dashed border-line-strong bg-transparent hover:bg-hover";
  const state =
    machine.state === "waiting"
      ? `${live ? "fleet-waiting" : ""} bg-orange-tint shadow-[0_0_0_1.5px_var(--orange)]`
      : `bg-surface shadow-card ${fleet ? "hover:shadow-raised" : ""} ${fleet && machine.state === "offline" ? "opacity-70" : ""}`;
  return `${state} ${selected ? "ring-2 ring-ink" : ""} ${dimmed ? "opacity-40" : ""}`;
}

export function MachineCard<M extends MapItem>({
  machine,
  dimmed,
  selected = false,
  live = false,
  fleet = false,
  onClick,
  ref,
}: {
  machine: PlacedMachine<M>;
  dimmed: boolean;
  selected?: boolean;
  live?: boolean;
  fleet?: boolean;
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const { rect } = machine;
  const label = machine.ghost ? `${machine.name}, ${machine.detail}` : `${machine.name}, ${machine.detail}, ${machine.route} ${STATE_LABEL[machine.state]}`;
  const content = (
    <>
      <MachineTile kind={machine.kind} state={machine.ghost ? undefined : machine.state} live={live} />
      <span className="grid min-w-0 gap-0.5 text-left">
        <span className={`truncate text-13 font-medium ${machine.ghost ? "text-ink-2" : "text-ink"}`}>{machine.name}</span>
        <span className={`truncate text-11 ${machine.state === "waiting" && !machine.ghost ? "text-orange-ink" : "text-ink-3"}`}>{machine.detail}</span>
      </span>
    </>
  );
  const common = {
    "data-map-machine": machine.id,
    "data-map-state": machine.ghost ? "ghost" : machine.state,
    "aria-label": label,
    title: label,
    style: { left: rect.x, top: rect.y, width: rect.width, height: rect.height },
    className: `absolute flex items-center gap-3 rounded-card px-3 transition-[opacity,box-shadow,background-color] ${cardLook(machine, selected, dimmed, fleet, live)}`,
  };
  if (!onClick)
    return (
      <div role="listitem" {...common}>
        {content}
      </div>
    );
  return (
    <div role="listitem" className="contents">
      <button ref={ref} type="button" aria-expanded={machine.ghost ? undefined : selected} onClick={onClick} {...common}>
        {content}
      </button>
    </div>
  );
}

export function EdgePill({ edge, dimmed }: { edge: MapEdge<MapState>; dimmed: boolean }) {
  return (
    <span
      data-map-route={edge.id}
      style={{ left: edge.mid.x, top: edge.mid.y }}
      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface transition-opacity ${dimmed ? "opacity-30" : ""}`}
    >
      <span className={`flex h-5 items-center gap-1 rounded-full px-2 text-11 font-medium whitespace-nowrap ${PILL[edge.state]}`}>
        {edge.state === "waiting" && <Icon icon={HourglassIcon} size={12} />}
        {edge.state === "connecting" && <SpinnerRing size={10} stroke={1.5} />}
        {edge.label}
      </span>
    </span>
  );
}

export function EdgeLine({
  edge,
  arrows,
  dimmed,
  live,
  ghost,
  fleet,
}: {
  edge: MapEdge<MapState>;
  arrows: string;
  dimmed: boolean;
  live: boolean;
  ghost: boolean;
  fleet: boolean;
}) {
  const flowing = live && (edge.state === "waiting" || edge.state === "connecting" || ghost);
  return (
    <g className={`transition-opacity ${dimmed ? "opacity-30" : ""}`}>
      <path
        data-map-edge={edge.id}
        d={edge.path}
        fill="none"
        stroke={ghost ? "var(--line-strong)" : STROKE[edge.state]}
        strokeWidth={edge.state === "active" && !ghost ? 2 : 1.5}
        strokeDasharray={ghost ? "4 5" : DASH[edge.state]}
        opacity={fleet && edge.state === "standby" && !ghost ? 0.7 : undefined}
        markerEnd={ghost ? undefined : `url(#${arrows}-${edge.state})`}
        markerStart={edge.arrowStart && !ghost ? `url(#${arrows}-${edge.state})` : undefined}
        className={flowing ? "fleet-flow" : undefined}
      />
      {live && edge.state === "active" && !ghost && <TrafficDots path={edge.path} both={edge.arrowStart} />}
    </g>
  );
}

function TrafficDots({ path, both }: { path: string; both: boolean }) {
  return (
    <g data-map-traffic>
      <circle r="2.6" fill={STROKE.active}>
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </circle>
      <circle r="2.6" fill={STROKE.active} opacity="0.6">
        <animateMotion dur="2.2s" begin="1.1s" repeatCount="indefinite" path={path} />
      </circle>
      {both && (
        <circle r="2.6" fill={STROKE.active} opacity="0.8">
          <animateMotion dur="2.6s" begin="0.5s" repeatCount="indefinite" path={path} keyPoints="1;0" keyTimes="0;1" calcMode="linear" />
        </circle>
      )}
    </g>
  );
}

export function LegendLine({ state, both = false }: { state: MapState; both?: boolean }) {
  const id = useId();
  return (
    <svg aria-hidden width="20" height="10" viewBox="0 0 20 10" className="shrink-0 overflow-visible">
      {both && <Arrowheads id={id} />}
      <path
        d="M 2 5 L 18 5"
        stroke={STROKE[state]}
        strokeWidth="1.6"
        strokeDasharray={DASH[state]}
        markerStart={both ? `url(#${id}-${state})` : undefined}
        markerEnd={both ? `url(#${id}-${state})` : undefined}
      />
    </svg>
  );
}

export function useViewportSize(element: HTMLElement | null) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!element) return;
    const read = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}
