import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { DURATION, EASE_OUT } from "../../lib/ease";

// Adapted from beUI's Image Generation (https://beui.dev/components/agents/image-generation, MIT).

export type ImageGenerationStatus = "generating" | "complete";

const MEDIA_STATE: Record<ImageGenerationStatus, { filter: string; opacity: number; scale: number }> = {
  generating: { filter: "blur(3px) saturate(0.85)", opacity: 0, scale: 1.015 },
  complete: { filter: "blur(0px) saturate(1)", opacity: 1, scale: 1 },
};

const OVERLAY_OPACITY: Record<ImageGenerationStatus, number> = { generating: 1, complete: 0 };

const DOT_GAP = 10;
const TWO_PI = Math.PI * 2;

function useHoverCapable() {
  const [capable, setCapable] = useState(() => window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  useEffect(() => {
    const query = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setCapable(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return capable;
}

function DitherField({ reduce, status }: { reduce: boolean; status: ImageGenerationStatus }) {
  const canHover = useHoverCapable();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let frame = 0;
    let width = 0;
    let height = 0;
    let dotColor = "currentColor";
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, inside: false };
    const pointerEnabled = canHover && !reduce;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width || canvas.clientWidth || 208;
      height = rect.height || canvas.clientHeight || 208;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      dotColor = window.getComputedStyle(canvas).color;
      pointer.x = width / 2;
      pointer.y = height / 2;
      pointer.targetX = pointer.x;
      pointer.targetY = pointer.y;
    };

    const draw = (time: number) => {
      context.clearRect(0, 0, width, height);
      if (!pointer.inside) {
        pointer.targetX = width / 2 + (reduce ? 0 : Math.sin(time / 1700) * width * 0.12);
        pointer.targetY = height / 2 + (reduce ? 0 : Math.cos(time / 2100) * height * 0.1);
      }
      const follow = reduce ? 1 : pointer.inside ? 0.16 : 0.045;
      pointer.x += (pointer.targetX - pointer.x) * follow;
      pointer.y += (pointer.targetY - pointer.y) * follow;

      const radius = Math.min(width, height) * 0.38;
      const columns = Math.ceil(width / DOT_GAP) + 1;
      const rows = Math.ceil(height / DOT_GAP) + 1;
      const offsetX = (width - (columns - 1) * DOT_GAP) / 2;
      const offsetY = (height - (rows - 1) * DOT_GAP) / 2;
      context.fillStyle = dotColor;

      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const anchorX = offsetX + column * DOT_GAP;
          const anchorY = offsetY + row * DOT_GAP;
          const deltaX = anchorX - pointer.x;
          const deltaY = anchorY - pointer.y;
          const distance = Math.hypot(deltaX, deltaY);
          const proximity = Math.max(0, 1 - distance / radius);
          const influence = proximity * proximity * (3 - 2 * proximity);
          const displacement = influence * influence * 9;
          const directionX = distance > 0 ? deltaX / distance : 0;
          const directionY = distance > 0 ? deltaY / distance : 0;
          context.globalAlpha = 0.17 + influence * 0.72;
          context.beginPath();
          context.arc(anchorX + directionX * displacement, anchorY + directionY * displacement, 0.65 + influence * 0.85, 0, TWO_PI);
          context.fill();
        }
      }

      context.globalAlpha = 1;
      if (!reduce) frame = window.requestAnimationFrame(draw);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!pointerEnabled) return;
      const rect = canvas.getBoundingClientRect();
      pointer.inside = true;
      pointer.targetX = event.clientX - rect.left;
      pointer.targetY = event.clientY - rect.top;
    };
    const handlePointerLeave = () => {
      pointer.inside = false;
    };

    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    resize();
    resizeObserver?.observe(canvas);
    canvas.addEventListener("pointermove", handlePointerMove, { passive: true });
    canvas.addEventListener("pointerleave", handlePointerLeave);
    draw(0);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
    };
  }, [canHover, reduce]);

  return (
    <motion.div
      aria-hidden="true"
      initial={false}
      animate={{ opacity: OVERLAY_OPACITY[status] }}
      transition={{ duration: reduce ? 0 : DURATION.slow, ease: EASE_OUT }}
      className="absolute inset-0 overflow-hidden bg-field"
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full text-ink" />
    </motion.div>
  );
}

export function ImageGeneration({
  children,
  status,
  label,
  aspectRatio,
  actions,
  className,
}: {
  children: ReactNode;
  status: ImageGenerationStatus;
  label: string;
  /** CSS aspect ratio reserved before the generated media is available. */
  aspectRatio: CSSProperties["aspectRatio"];
  /** Controls over the completed media, e.g. copy and download; shown on hover or keyboard focus. */
  actions?: ReactNode;
  className: string;
}) {
  const reduce = useReducedMotion() ?? false;
  const active = status === "generating";
  const mediaState = MEDIA_STATE[status];

  return (
    <div data-slot="image-generation" data-state={status} aria-busy={active} className={`w-full ${className}`}>
      <div style={{ aspectRatio }} className="group/media relative isolate w-full overflow-hidden rounded-card bg-field">
        <div role="img" aria-label={label} className="absolute inset-0" />
        <motion.div
          aria-hidden={children ? undefined : true}
          initial={false}
          animate={reduce ? { opacity: mediaState.opacity } : { filter: mediaState.filter, opacity: mediaState.opacity, scale: mediaState.scale }}
          transition={reduce ? { duration: 0 } : { duration: DURATION.slow, ease: EASE_OUT }}
          className="absolute inset-0 [&>*]:size-full [&>*]:object-cover [&_img]:size-full [&_img]:object-cover"
        >
          {children}
        </motion.div>

        <AnimatePresence initial={false}>
          {active ? (
            <motion.div
              key="dither-field"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : DURATION.slow, ease: EASE_OUT }}
              className="absolute inset-0"
            >
              <DitherField reduce={reduce} status={status} />
            </motion.div>
          ) : null}
        </AnimatePresence>

        {status === "complete" && actions ? (
          <div className="absolute right-2 bottom-2 z-10 flex gap-1 opacity-0 transition-opacity duration-fast group-hover/media:opacity-100 focus-within:opacity-100">
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}
