import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useMemo, useId, useLayoutEffect, useRef, useState } from "react";
import { DURATION, EASE_OUT, SPRING_LAYOUT, scaled, scaledSpring, useMotionScale } from "../../lib/ease";

export interface PreviewRailItem {
  id: string;
  label: string;
  ariaLabel: string;
  description?: string;
}

interface PreviewRailProps {
  items: PreviewRailItem[];
  activeId: string;
  onItemSelect: (item: PreviewRailItem) => void;
  children: ReactNode;
  railClassName: string;
}

const ITEM_SIZE = 14;

function Preview({ item }: { item: PreviewRailItem }) {
  return (
    <div data-slot="preview-rail-card" className="rounded-card bg-surface p-3 shadow-raised">
      <p data-slot="preview-rail-title" className="text-13 font-medium text-ink">
        {item.label}
      </p>
      {item.description ? (
        <div data-slot="preview-rail-description" className="mt-1 text-13 text-ink-2">
          {item.description}
        </div>
      ) : null}
    </div>
  );
}

export function PreviewRail({ items, activeId, onItemSelect, children, railClassName }: PreviewRailProps) {
  const uid = useId();
  const speed = useMotionScale();
  const reduce = speed === 0;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const previewRowRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [previewBounds, setPreviewBounds] = useState<{ offset: number; maxHeight?: number }>({ offset: 0 });
  const displayedId = hoveredId ?? pinnedId ?? focusedId ?? "";
  const highlightedId = displayedId || activeId;
  const displayedIndex = items.findIndex((item) => item.id === highlightedId);
  const rowTemplate = items.length ? `repeat(${items.length}, minmax(0, ${ITEM_SIZE}px))` : undefined;

  useLayoutEffect(() => {
    const root = rootRef.current;
    const row = previewRowRef.current;
    const preview = previewRef.current;
    if (!root || !row || !preview) return;

    const measure = () => {
      const rootRect = root.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const room = rootRect.height - (parseFloat(getComputedStyle(root).getPropertyValue("--composer-dock")) || 0);
      const maxHeight = Math.max(0, room - 12);
      const height = Math.min(preview.offsetHeight, maxHeight);
      const centeredTop = rowRect.top - rootRect.top + (rowRect.height - height) / 2;
      const top = Math.max(6, Math.min(centeredTop, room - height - 6));
      const offset = top - centeredTop;
      setPreviewBounds((current) => (current.offset === offset && current.maxHeight === maxHeight ? current : { offset, maxHeight }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(preview);
    return () => observer.disconnect();
  }, [displayedId, items]);

  const navigation = useMemo(
    () => (
      <>
        <nav
          aria-label="Message navigation"
          onPointerLeave={() => setHoveredId(null)}
          style={{ gridTemplateRows: rowTemplate, bottom: "var(--composer-dock, 0px)" }}
          className={`absolute inset-y-0 left-0 z-10 grid w-6 content-center ${railClassName}`}
        >
          {items.map((item, index) => {
            const selected = item.id === activeId;
            const highlighted = item.id === highlightedId;
            const distance = displayedIndex < 0 ? Number.POSITIVE_INFINITY : Math.abs(index - displayedIndex);
            const scale = highlighted ? 1 : distance === 1 ? 0.68 : distance === 2 ? 0.44 : 0.25;

            return (
              <button
                key={item.id}
                data-slot="preview-rail-item"
                type="button"
                aria-label={item.ariaLabel}
                aria-current={selected ? "location" : undefined}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setHoveredId(item.id);
                }}
                onPointerDown={(event) => {
                  if (event.pointerType !== "mouse") setPinnedId(item.id);
                }}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) setFocusedId(item.id);
                }}
                onBlur={(event) => {
                  if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setFocusedId(null);
                }}
                onClick={() => onItemSelect(item)}
                style={{ height: "100%" }}
                className="relative flex size-6 items-center justify-start text-ink-3 outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <motion.span
                  data-slot="preview-rail-tick"
                  aria-hidden="true"
                  animate={{ scaleX: scale }}
                  transition={scaledSpring(SPRING_LAYOUT, speed)}
                  className={`block h-px w-4 origin-left bg-current ${highlighted ? "text-ink" : "text-line-strong"}`}
                />
              </button>
            );
          })}
        </nav>

        {displayedId ? (
          <div
            aria-hidden="true"
            style={{ gridTemplateRows: rowTemplate, bottom: "var(--composer-dock, 0px)" }}
            className="pointer-events-none absolute inset-y-0 right-16 left-16 z-50 grid content-center"
          >
            {items.map((item) => (
              <div key={item.id} ref={item.id === displayedId ? previewRowRef : undefined} className="relative flex min-h-0 items-center">
                {item.id === displayedId ? (
                  <div
                    ref={previewRef}
                    style={{ transform: `translateY(${previewBounds.offset}px)`, maxHeight: previewBounds.maxHeight }}
                    className="mr-1 w-full max-w-sm overflow-hidden"
                  >
                    <motion.div layoutId={`preview-rail-card-${uid}`} transition={scaledSpring(SPRING_LAYOUT, speed)}>
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                          key={item.id}
                          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4, filter: "blur(6px)" }}
                          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
                          exit={
                            reduce
                              ? { opacity: 0 }
                              : { opacity: 0, y: -2, filter: "blur(4px)", transition: { duration: scaled(DURATION.fast, speed), ease: EASE_OUT } }
                          }
                          transition={{ duration: scaled(DURATION.base, speed), ease: EASE_OUT }}
                        >
                          <Preview item={item} />
                        </motion.div>
                      </AnimatePresence>
                    </motion.div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </>
    ),
    [items, activeId, highlightedId, displayedIndex, railClassName, rowTemplate, reduce, speed, onItemSelect, displayedId, previewBounds, uid],
  );

  return (
    <motion.div ref={rootRef} layoutRoot className="isolate relative flex h-full min-h-0 w-full overflow-hidden">
      {navigation}

      <div className="min-h-0 min-w-0 flex-1">{children}</div>
    </motion.div>
  );
}
