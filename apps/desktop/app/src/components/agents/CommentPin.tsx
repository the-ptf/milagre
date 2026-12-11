import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { DesignPin, PinControls } from "./comment-model";
import { DURATION, EASE_OUT, useMotionScale } from "../../lib/ease";
import { THEME_EVENT } from "../../lib/theme-sheet";
import { useDismiss } from "../../lib/use-dismiss";
import { morphFace, useSize, HIDDEN_FACE } from "../motion/morph";
import { COMMENT_MENU, CommentCard, type CardControls, type CommentCapture } from "./CommentCard";
import { imageFilesOf, useCommentImages } from "./CommentImages";

const MIN_AREA = 8;
/** An open comment's width on screen (Tailwind w-72). */
export const BUBBLE_WIDTH = 288;

const PIN = 20;
const PIN_RADIUS = `0 ${PIN / 2}px ${PIN / 2}px ${PIN / 2}px`;
const BUBBLE_RADIUS = "3px 10px 10px 10px";
const SURFACE =
  "transition-[width,height,border-radius,background-color,box-shadow] duration-base ease-enter motion-reduce:transition-none motion-reduce:duration-0";
const PIN_SHADOW = "var(--shadow-pin)";

const themeColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * The comment cursor: the pin's own shape, its point (top-left) on the spot a click pins, in the accent with a ring in
 * the theme's surface colour (a data URL can't read a CSS variable). The 2x image keeps it sharp on a Retina screen.
 */
export function commentCursor(fill: string, ring = themeColor("--surface") || "white") {
  const svg = (size: number) =>
    `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 22 22"><path d="M2 2H11A9 9 0 0 1 20 11A9 9 0 0 1 11 20A9 9 0 0 1 2 11Z" fill="${fill}" stroke="${ring}" stroke-width="1.5" stroke-linejoin="miter"/></svg>`,
    )}")`;
  return `image-set(${svg(22)} 1x, ${svg(44)} 2x) 2 2, crosshair`;
}

function useCommentCursor(on: boolean) {
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    if (!on) return;
    const changed = () => setTheme((count) => count + 1);
    window.addEventListener(THEME_EVENT, changed);
    return () => window.removeEventListener(THEME_EVENT, changed);
  }, [on]);
  return useMemo(() => {
    if (!on) return undefined;
    return commentCursor(themeColor("--accent-ink"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, theme]);
}

type Point = { x: number; y: number };

/** Where a press or a drag on the layer lands: a point, or the area dragged across, as fractions of the layer. */
function landing(rect: DOMRect, from: Point, to: Point) {
  const fx = (value: number) => Math.min(1, Math.max(0, (value - rect.left) / rect.width));
  const fy = (value: number) => Math.min(1, Math.max(0, (value - rect.top) / rect.height));
  if (Math.abs(to.x - from.x) < MIN_AREA || Math.abs(to.y - from.y) < MIN_AREA) return { x: fx(from.x), y: fy(from.y) };
  const left = fx(Math.min(from.x, to.x));
  const top = fy(Math.min(from.y, to.y));
  return { x: left, y: top, area: { w: fx(Math.max(from.x, to.x)) - left, h: fy(Math.max(from.y, to.y)) - top } };
}

export function CommentLayer({
  commenting,
  title,
  onPin,
  children,
}: {
  commenting: boolean;
  title: string;
  onPin: (x: number, y: number, area?: { w: number; h: number }) => void;
  children: ReactNode;
}) {
  const cursor = useCommentCursor(commenting);
  const [drag, setDrag] = useState<{ from: Point; live?: ReturnType<typeof landing> } | null>(null);
  const at = (event: ReactPointerEvent<HTMLDivElement>) =>
    drag && landing(event.currentTarget.getBoundingClientRect(), drag.from, { x: event.clientX, y: event.clientY });
  const area = drag?.live?.area && { ...drag.live, ...drag.live.area };
  return (
    <div
      data-slot="artifact-comment-layer"
      data-design-body
      role={commenting ? "group" : undefined}
      aria-label={commenting ? `Pin a comment on ${title}` : undefined}
      className={`absolute inset-0 ${commenting ? "" : "pointer-events-none"}`}
      style={cursor ? { cursor } : undefined}
      onPointerDown={(event) => {
        if (!commenting || event.target !== event.currentTarget || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ from: { x: event.clientX, y: event.clientY } });
      }}
      onPointerMove={(event) => drag && setDrag({ ...drag, live: at(event) ?? undefined })}
      onPointerUp={(event) => {
        const landed = at(event);
        setDrag(null);
        if (landed) onPin(landed.x, landed.y, landed.area);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {children}
      {area && <CommentArea pin={area} tone="draft" open />}
    </div>
  );
}

type AreaTone = "draft" | "sent" | "resolved";
const AREA_TONES: Record<AreaTone, [open: string, shut: string]> = {
  draft: ["border-orange bg-orange-tint/40", "border-orange"],
  sent: ["border-ink-2", "border-ink-4"],
  resolved: ["border-green", "border-green/60"],
};

/** A box drawn around part of a design: dashed orange while a draft, ink once sent, green once resolved. */
function CommentArea({ pin, tone, open }: { pin: Pick<DesignPin, "x" | "y" | "w" | "h">; tone: AreaTone; open: boolean }) {
  if (!pin.w || !pin.h) return null;
  return (
    <div
      aria-hidden
      data-slot="artifact-comment-area"
      data-tone={tone}
      className={`pointer-events-none absolute rounded-inline border-[1.5px] border-dashed transition-colors duration-fast ${AREA_TONES[tone][open ? 0 : 1]}`}
      style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%`, width: `${pin.w * 100}%`, height: `${pin.h * 100}%` }}
    />
  );
}

export function CommentPin({
  pin,
  number,
  open,
  scale,
  comments,
  sent = false,
  offsetX = 0,
  fit,
}: {
  pin: Pick<DesignPin, "key" | "x" | "y" | "w" | "h" | "text" | "resolved" | "images" | "replies" | "createdAt"> & {
    design: { title: string };
  } & CommentCapture;
  number: number;
  open: boolean;
  scale: number;
  comments: Pick<PinControls, "onOpen" | "onRemove"> & CardControls;
  offsetX?: number;
  /** Room above and below the pin's top, in pixels: the open bubble, not the pin or its box, moves up to stay in it. */
  fit?: { above: number; below: number };
  sent?: boolean;
}) {
  const reduce = useReducedMotion();
  const motionScale = useMotionScale();
  const root = useRef<HTMLDivElement>(null);
  const [bubble, measureBubble] = useSize();
  const [lifted, setLifted] = useState(open);
  if (open && !lifted) setLifted(true);
  const onImages = comments.onImages;
  const attached = useCommentImages(pin.images, onImages && ((images) => onImages(pin.key, images)));
  const written = !!pin.text.trim() || !!pin.images?.length;
  const close = () => {
    if (!sent && !written) comments.onRemove(pin.key);
    comments.onOpen(null);
  };
  useDismiss(
    open,
    close,
    (target) => !!root.current?.contains(target) || !!(target instanceof Element && target.closest(`[${COMMENT_MENU}]`)),
    () => {},
  );
  useEffect(() => {
    if (!open || !sent) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof HTMLTextAreaElement && root.current?.contains(event.target)) return;
      if (document.querySelector(`[${COMMENT_MENU}]`)) return;
      event.preventDefault();
      comments.onOpen(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, sent, comments]);
  const [shift, setShift] = useState(0);
  const [resized, setResized] = useState(0);
  useEffect(() => {
    if (!open) return;
    const onResize = () => setResized((count) => count + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);
  useLayoutEffect(() => {
    const card = root.current?.querySelector("[data-slot=artifact-comment-bubble]");
    if (!open || !card) return setShift(0);
    const dock = root.current?.closest("[data-slot=artifact-dock]");
    const edge = dock ? dock.getBoundingClientRect().right - 12 : window.innerWidth - 8;
    const over = card.getBoundingClientRect().right - shift * scale - edge;
    setShift(over > 0 ? -over / scale : 0);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- measured when it opens, resizes or its parent moves it, not as the shift itself lands.
  }, [open, bubble?.width, scale, offsetX, resized]);
  const tone: AreaTone = pin.resolved !== undefined ? "resolved" : sent ? "sent" : "draft";
  const [fill, ink] = { resolved: ["bg-green-ink", "text-on-green"], sent: ["bg-ink", "text-on-ink"], draft: ["bg-orange", "text-on-orange"] }[tone];
  return (
    <>
      <CommentArea pin={pin} tone={tone} open={open} />
      <div
        ref={root}
        data-slot="artifact-comment"
        data-open={open || undefined}
        className={`pointer-events-auto absolute ${lifted ? "z-10" : ""}`}
        style={{
          left: pin.w && pin.h ? `calc(${(pin.x + pin.w) * 100}% + 6px)` : `${pin.x * 100}%`,
          top: `${pin.y * 100}%`,
          transform: `scale(${1 / scale})`,
          transformOrigin: "top left",
          marginLeft: open ? offsetX + shift : undefined,
          marginTop: open && fit && bubble ? Math.max(-fit.above, Math.min(0, fit.below - bubble.height)) : undefined,
        }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div
          aria-hidden
          data-slot="artifact-comment-surface"
          className={`absolute top-0 left-0 overflow-hidden ${SURFACE} ${open ? "bg-surface" : fill}`}
          style={{
            width: open && bubble ? bubble.width : PIN,
            height: open && bubble ? bubble.height : PIN,
            borderRadius: open ? BUBBLE_RADIUS : PIN_RADIUS,
            boxShadow: open ? "var(--shadow-raised)" : PIN_SHADOW,
          }}
        />
        <motion.button
          type="button"
          data-slot={sent ? "artifact-sent-pin" : "artifact-pin"}
          aria-label={`Comment ${number}${pin.resolved !== undefined ? ", resolved" : ""}${pin.text.trim() ? `: ${pin.text.trim()}` : ""}`}
          aria-expanded={open}
          onClick={() => comments.onOpen(pin.key)}
          {...morphFace(!open, reduce, motionScale)}
          className={`absolute top-0 left-0 grid cursor-pointer place-items-center text-10 font-semibold ${ink} ${open ? HIDDEN_FACE : "visible"}`}
          style={{ width: PIN, height: PIN, borderRadius: PIN_RADIUS }}
        >
          {number}
        </motion.button>
        <AnimatePresence initial={false} onExitComplete={() => setLifted(false)}>
          {open && (
            <motion.div
              key="bubble"
              ref={measureBubble}
              data-slot="artifact-comment-bubble"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: reduce ? 0 : DURATION.fast, delay: reduce ? 0 : 0.1, ease: EASE_OUT } }}
              exit={{ opacity: 0, transition: { duration: reduce ? 0 : DURATION.fast, ease: EASE_OUT } }}
              className="absolute top-0 left-0 w-72 cursor-default p-2 text-ink"
              onDragOver={(event) => {
                if (sent || !attached.enabled || !event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = "copy";
              }}
              onDrop={(event) => {
                const files = imageFilesOf(event.dataTransfer);
                if (sent || !attached.enabled || !files.length) return;
                event.preventDefault();
                event.stopPropagation();
                void attached.add(files);
              }}
            >
              <CommentCard pin={pin} sent={sent} label={`Comment ${number} on ${pin.design.title}`} comments={comments} onClose={close} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
