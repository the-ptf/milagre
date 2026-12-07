import { useEffect, useRef, useState, type ReactNode } from "react";

export default function GlideMenu({
  children,
  className = "",
  highlightClassName = "",
  rowSelector = "[data-row]",
  followFocus = true,
}: {
  children: ReactNode;
  className?: string;
  highlightClassName?: string;
  rowSelector?: string;
  followFocus?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const show = (target: EventTarget | null) => {
      const row = target instanceof Element ? target.closest(rowSelector) : null;
      if (!row || !root.contains(row)) return false;
      const rootRect = root.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      setHighlight({ top: rowRect.top - rootRect.top, height: rowRect.height });
      return true;
    };
    const move = (event: PointerEvent) => show(event.target);
    const keyboardFocused = (target: EventTarget | null) => target instanceof Element && target.matches(":focus-visible");
    const leave = () => {
      if (!followFocus || !keyboardFocused(document.activeElement) || !show(document.activeElement)) setHighlight(null);
    };
    const focus = (event: FocusEvent) => {
      if (keyboardFocused(event.target)) show(event.target);
    };
    const blur = (event: FocusEvent) => {
      if (!root.contains(event.relatedTarget as Node | null) && !root.matches(":hover")) setHighlight(null);
    };
    root.addEventListener("pointerover", move);
    root.addEventListener("pointerleave", leave);
    if (followFocus) {
      root.addEventListener("focusin", focus);
      root.addEventListener("focusout", blur);
    }
    return () => {
      root.removeEventListener("pointerover", move);
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("focusin", focus);
      root.removeEventListener("focusout", blur);
    };
  }, [rowSelector, followFocus]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 z-0 transition-[top,height,opacity] duration-base ${highlightClassName}`}
        style={{ top: highlight?.top ?? 0, height: highlight?.height ?? 0, opacity: highlight ? 1 : 0 }}
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
}
