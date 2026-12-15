import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { MAP_ZOOM, fitZoom, layoutMachineMap, matchesMachine, zoomStep, type MapMachineKind, type MapPoint } from "@milagre/shared/computer-map";
import { ZoomBar } from "../primitives/ZoomBar";
import { Icon } from "./settings-parts";
import { Arrowheads, EdgeLine, EdgePill, LEGENDS, LegendLine, MachineCard, MachineTile, useViewportSize, type MapItem } from "./ComputerMapParts";

type FleetOptions<M extends MapItem> = {
  live: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onGhost?: () => void;
  renderPopover?: (machine: M, anchor: RefObject<HTMLButtonElement | null>) => ReactNode;
};

/**
 * The hub (this computer or this phone) between what drives it and what it drives, every line naming its route. Drag
 * to pan; ⌘-scroll or the zoom bar to zoom; Fit returns to the whole map, which it keeps until the person moves it.
 * With `fleet`, cards open a popover, lines in use carry traffic and the legend reads the Fleet's states.
 */
export function ComputerMap<M extends MapItem>({
  hubName,
  hubKind,
  hubLabel,
  machines,
  empty,
  height = 440,
  searchLabel = "Find a computer",
  fleet,
}: {
  hubName: string;
  hubKind: MapMachineKind;
  hubLabel: string;
  machines: M[];
  empty?: string;
  height?: number;
  searchLabel?: string;
  fleet?: FleetOptions<M>;
}) {
  const arrows = useId();
  const layout = useMemo(() => layoutMachineMap(machines), [machines]);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const size = useViewportSize(viewport);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<{ zoom: number; pan: MapPoint } | null>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const [anchored, setAnchored] = useState<HTMLButtonElement | null>(null);
  const attach = useCallback((element: HTMLButtonElement | null) => {
    anchor.current = element;
    setAnchored(element);
  }, []);
  const fitted = useMemo(() => {
    if (!size) return null;
    const zoom = fitZoom(layout, size);
    return { zoom, pan: { x: (size.width - layout.width * zoom) / 2, y: (size.height - layout.height * zoom) / 2 } };
  }, [layout, size]);
  const shown = view ?? fitted;
  const zoomAt = useCallback(
    (next: number, point?: MapPoint) => {
      if (!shown || !size) return;
      const at = point ?? { x: size.width / 2, y: size.height / 2 };
      const scale = next / shown.zoom;
      setView({ zoom: next, pan: { x: at.x - (at.x - shown.pan.x) * scale, y: at.y - (at.y - shown.pan.y) * scale } });
    },
    [shown, size],
  );
  const drag = useRef<{ x: number; y: number; pan: MapPoint } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !shown || (event.target as HTMLElement).closest("input,button")) return;
    drag.current = { x: event.clientX, y: event.clientY, pan: shown.pan };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || !shown) return;
    setView({ zoom: shown.zoom, pan: { x: start.pan.x + event.clientX - start.x, y: start.pan.y + event.clientY - start.y } });
  };
  const endDrag = () => {
    drag.current = null;
  };
  useEffect(() => {
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      const box = viewport.getBoundingClientRect();
      zoomAt(Math.min(MAP_ZOOM.max, Math.max(MAP_ZOOM.min, (shown?.zoom ?? 1) * Math.exp(-event.deltaY / 200))), {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [viewport, zoomAt, shown?.zoom]);
  const matching = useMemo(() => new Set(layout.machines.filter((machine) => matchesMachine(machine, query)).map((machine) => machine.id)), [layout, query]);
  const searching = query.trim().length > 0;
  const real = machines.filter((machine) => !machine.ghost);
  const selected = fleet?.selected ? layout.machines.find((machine) => machine.id === fleet.selected) : undefined;
  const dimmed = (id: string) => searching && !matching.has(id);
  return (
    <div
      ref={setViewport}
      data-computer-map={fleet ? "fleet" : ""}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      style={{ height }}
      className="relative cursor-grab touch-none overflow-hidden bg-canvas select-none active:cursor-grabbing"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [background-size:20px_20px] [background-image:radial-gradient(var(--line-strong)_1px,transparent_1px)]"
        style={shown ? { backgroundPosition: `${shown.pan.x}px ${shown.pan.y}px`, backgroundSize: `${20 * shown.zoom}px ${20 * shown.zoom}px` } : undefined}
      />
      {shown && (
        <div
          role="list"
          aria-label={fleet ? "Device map" : "Computer map"}
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height, transform: `translate(${shown.pan.x}px, ${shown.pan.y}px) scale(${shown.zoom})` }}
        >
          <svg aria-hidden width={layout.width} height={layout.height} className="absolute inset-0 overflow-visible">
            <Arrowheads id={arrows} />
            {layout.edges.map((edge) => (
              <EdgeLine
                key={edge.id}
                edge={edge}
                arrows={arrows}
                dimmed={dimmed(edge.id)}
                live={fleet?.live ?? false}
                fleet={Boolean(fleet)}
                ghost={Boolean(layout.machines.find((machine) => machine.id === edge.id)?.ghost)}
              />
            ))}
          </svg>
          {layout.edges.map((edge) => edge.label && <EdgePill key={edge.id} edge={edge} dimmed={dimmed(edge.id)} />)}
          <div
            data-map-hub
            role="listitem"
            aria-label={`${hubName}, ${hubLabel}`}
            style={{ left: layout.hub.x, top: layout.hub.y, width: layout.hub.width, height: layout.hub.height }}
            className="absolute flex items-center gap-3 rounded-window bg-surface px-3 shadow-raised"
          >
            <MachineTile kind={hubKind} hub />
            <span className="grid min-w-0 gap-0.5">
              <span className="truncate text-13 font-medium text-ink">{hubName}</span>
              <span className="truncate text-11 text-ink-3">{hubLabel}</span>
            </span>
          </div>
          {layout.machines.map((machine) => (
            <MachineCard
              key={machine.id}
              ref={machine.id === fleet?.selected ? attach : undefined}
              machine={machine}
              dimmed={dimmed(machine.id)}
              selected={machine.id === fleet?.selected}
              live={fleet?.live}
              fleet={Boolean(fleet)}
              onClick={fleet ? () => (machine.ghost ? fleet.onGhost?.() : fleet.onSelect(machine.id === fleet.selected ? null : machine.id)) : undefined}
            />
          ))}
        </div>
      )}
      {selected && anchored && <Fragment key={selected.id}>{fleet?.renderPopover?.(selected, anchor)}</Fragment>}
      {real.length > 0 ? (
        <label className="absolute top-3 left-3 flex h-8 w-56 items-center gap-2 rounded-control bg-surface px-2.5 text-ink-3 shadow-raised">
          <Icon icon={Search01Icon} size={14} />
          <input
            data-map-search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }}
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="min-w-0 flex-1 bg-transparent text-12 text-ink outline-none placeholder:text-ink-3"
          />
        </label>
      ) : (
        empty && (
          <p data-map-empty className="absolute inset-x-0 bottom-16 text-center text-12 text-ink-3">
            {empty}
          </p>
        )
      )}
      <div
        data-map-legend
        className="absolute bottom-3 left-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-control bg-surface px-3 py-2 text-11 text-ink-2 shadow-raised"
      >
        {LEGENDS[fleet ? "fleet" : "computers"].map((item) => (
          <span key={item.state} className="flex items-center gap-1.5">
            <LegendLine state={item.state} />
            {item.label}
          </span>
        ))}
        {!fleet && (
          <span className="flex items-center gap-1.5">
            <LegendLine state="standby" both />
            Two-way
          </span>
        )}
      </div>
      <ZoomBar
        data-map-zoom
        className="absolute right-3 bottom-3"
        zoom={shown?.zoom ?? null}
        canZoomIn={(shown?.zoom ?? 1) < MAP_ZOOM.max}
        canZoomOut={(shown?.zoom ?? 1) > MAP_ZOOM.min}
        onZoomIn={() => shown && zoomAt(zoomStep(shown.zoom, 1))}
        onZoomOut={() => shown && zoomAt(zoomStep(shown.zoom, -1))}
        onReset={() => zoomAt(1)}
        onFit={() => setView(null)}
        fitLabel="Fit the map"
      />
    </div>
  );
}
