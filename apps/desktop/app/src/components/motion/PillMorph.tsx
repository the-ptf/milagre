import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useMotionScale } from "../../lib/ease";
import { useDismiss } from "../../lib/use-dismiss";
import { PILL_TONES, PillSlot, StatusPill } from "../primitives/StatusPill";
import Tooltip from "../primitives/Tooltip";
import { HIDDEN_FACE, MORPH_SURFACE, morphFace, useSize } from "./morph";

const EDGE = 12;
const VIEWPORT_SHARE = 0.7;

/**
 * A composer-row pill that grows in place into its panel, as the Tasks pill does: the pill and the panel are the two
 * faces of one surface hung from the pill's bottom-right corner, so the panel opens up and to the left over the
 * transcript without moving the row. The slot grows in when `shown` turns on and shrinks out when it turns off.
 *
 * Opening focuses the panel's `[data-autofocus]` element, else its first button; Escape, a press outside and the window losing focus close it, and a close
 * from the keyboard hands focus back to the pill.
 */
export function PillMorph({
  shown,
  slot,
  panelSlot,
  title,
  tooltip,
  opened,
  onOpenChange,
  width,
  height,
  fill = false,
  expanded = false,
  className = "",
  anchor = "right",
  onActivate,
  pill,
  children,
}: {
  shown: boolean;
  slot: string;
  panelSlot: string;
  title: string;
  tooltip: string;
  opened: boolean;
  onOpenChange: (opened: boolean) => void;
  width: number;
  height: number;
  fill?: boolean;
  /**
   * Pin the open surface to the whole window over a scrim, keeping its content mounted (the browser's Expand). The
   * composer row lifts itself above the window's chrome while it holds an expanded panel (ChatComposer).
   */
  expanded?: boolean;
  className?: string;
  anchor?: "left" | "right";
  onActivate?: () => void;
  pill: Omit<ComponentProps<typeof StatusPill>, "ref" | "bare" | "onClick">;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  return (
    <AnimatePresence initial={false}>
      {shown && (
        <Morph key={slot} {...{ slot, panelSlot, title, tooltip, opened, onOpenChange, width, height, fill, expanded, className, anchor, onActivate, pill }}>
          {children}
        </Morph>
      )}
    </AnimatePresence>
  );
}

function Morph({
  slot,
  panelSlot,
  title,
  tooltip,
  opened,
  onOpenChange,
  width: preferredWidth,
  height: preferredHeight,
  fill,
  expanded,
  className,
  anchor = "right",
  onActivate,
  pill,
  children,
}: Omit<ComponentProps<typeof PillMorph>, "shown">) {
  const side = anchor === "left" ? "left-0" : "right-0";
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const scale = useMotionScale();
  const reduce = scale === 0;
  const [room, setRoom] = useState({ width: preferredWidth, height: preferredHeight, shift: 0 });
  const [pillSize, measurePill] = useSize();
  const [panelSize, measurePanel] = useSize();
  const refocus = useRef(false);
  const fit = () => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    const width = Math.round(Math.max(0, Math.min(preferredWidth, window.innerWidth - 2 * EDGE)));
    const height = Math.round(Math.max(0, Math.min(preferredHeight, window.innerHeight * VIEWPORT_SHARE, box.bottom - EDGE)));
    const shift = anchor === "left" ? Math.max(0, box.left + width - (window.innerWidth - EDGE)) : Math.max(0, EDGE - (box.right - width));
    setRoom((current) => (current.width === width && current.height === height && current.shift === shift ? current : { width, height, shift }));
  };
  const close = (returnFocus: boolean) => {
    refocus.current = returnFocus;
    onOpenChange(false);
  };
  useDismiss(
    opened,
    () => close(false),
    (target) => !!root.current?.contains(target),
    fit,
  );
  useLayoutEffect(() => {
    if (opened) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, preferredWidth, preferredHeight]);
  useEffect(() => {
    if (!opened) return;
    const frame = requestAnimationFrame(() =>
      (panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector("button") ?? panel.current)?.focus(),
    );
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("keydown", escape, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", escape, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  useLayoutEffect(() => {
    if (opened || !refocus.current) return;
    refocus.current = false;
    trigger.current?.focus();
  }, [opened]);
  const size = opened ? { width: room.width, height: Math.min(panelSize?.height ?? room.height, room.height) } : pillSize;
  return (
    <PillSlot
      ref={root}
      slot={slot}
      still={opened && expanded}
      className={`relative shrink-0 ${className}`}
      style={pillSize ? { width: pillSize.width, height: pillSize.height } : undefined}
    >
      {opened && expanded && <div className="fixed inset-0 z-40 bg-scrim backdrop-blur-overlay" aria-hidden />}
      <div
        data-slot={slot.replace(/-track$/, "-surface")}
        style={
          opened && expanded
            ? { position: "fixed", inset: 20, zIndex: 50, borderRadius: "var(--radius-card)" }
            : size
              ? { width: size.width, height: size.height, [anchor]: opened ? -room.shift : 0, borderRadius: opened ? "var(--radius-card)" : size.height / 2 }
              : undefined
        }
        className={`absolute bottom-0 z-10 overflow-hidden text-ink ${expanded ? "" : MORPH_SURFACE} ${opened ? "bg-surface shadow-raised" : `status-pill ${PILL_TONES[pill.tone ?? "ink"]}`}`}
      >
        <motion.div
          ref={(node: HTMLDivElement | null) => {
            panel.current = node;
            return measurePanel(node);
          }}
          id={panelId}
          role={opened ? "dialog" : undefined}
          aria-label={opened ? title : undefined}
          aria-modal={opened ? "false" : undefined}
          tabIndex={-1}
          data-slot={panelSlot}
          data-state={opened ? "open" : "closed"}
          {...morphFace(opened, reduce, scale)}
          data-expanded={(opened && expanded) || undefined}
          style={opened && expanded ? { inset: 0 } : fill ? { width: room.width, height: room.height } : { width: room.width, maxHeight: room.height }}
          className={`absolute ${side} bottom-0 flex flex-col bg-surface focus:outline-none ${opened ? "visible" : HIDDEN_FACE}`}
        >
          {typeof children === "function" ? children(() => close(true)) : children}
        </motion.div>
      </div>
      <motion.div
        ref={measurePill}
        data-face="pill"
        {...morphFace(!opened, reduce, scale)}
        className={`absolute ${side} bottom-0 z-10 flex ${opened ? HIDDEN_FACE : "visible"}`}
      >
        <Tooltip label={tooltip} align={anchor === "left" ? "start" : "end"}>
          <StatusPill
            ref={trigger}
            bare
            aria-haspopup={onActivate ? undefined : "dialog"}
            aria-expanded={onActivate ? undefined : opened}
            aria-controls={onActivate ? undefined : panelId}
            onClick={() => {
              if (onActivate) return onActivate();
              fit();
              onOpenChange(true);
            }}
            {...pill}
          />
        </Tooltip>
      </motion.div>
    </PillSlot>
  );
}
