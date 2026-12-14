import { useLayoutEffect, useRef } from "react";
import { morphMatches } from "@milagre/shared/text-morph";
import { DURATION, EASE_OUT, useMotionScale } from "../../lib/ease";

const EASE = `cubic-bezier(${EASE_OUT.join(",")})`;
const HIDDEN = { opacity: 0, filter: "blur(3px)" };
const SHOWN = { opacity: 1, filter: "blur(0)", transform: "none" };

function letter(char: string, className = "inline-block whitespace-pre") {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = char;
  return span;
}

/** Swaps one label for another letter by letter: shared letters slide to their new place, the rest blur in and out. */
export function MorphText({ text, className = "" }: { text: string; className?: string }) {
  const scale = useMotionScale();
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<string | null>(null);

  useLayoutEffect(() => {
    const host = ref.current;
    if (!host || (scale > 0 && shown.current === text)) return;
    const prev = shown.current;
    shown.current = text;
    const box = host.getBoundingClientRect();
    const old = [...host.querySelectorAll<HTMLElement>("[data-letter]")].map((span) => ({
      char: span.textContent ?? "",
      x: span.getBoundingClientRect().left - box.left,
    }));
    const spans = [...text].map((char) => letter(char));
    spans.forEach((span) => (span.dataset.letter = ""));
    host.replaceChildren(...spans);
    if (prev === null || scale === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const duration = DURATION.slow * 1000 * scale;
    const now = host.getBoundingClientRect();
    const matches = morphMatches(old.map((item) => item.char).join(""), text);
    const kept = new Set<number>();
    spans.forEach((span, index) => {
      const from = matches[index] ?? -1;
      const x = span.getBoundingClientRect().left - now.left;
      if (from >= 0 && old[from]) {
        kept.add(from);
        span.animate([{ transform: `translateX(${old[from].x - x}px)` }, { transform: "none" }], { duration, easing: EASE });
      } else
        span.animate([{ ...HIDDEN, transform: "translateY(5px) scale(.85)" }, SHOWN], {
          duration,
          delay: (30 + index * 10) * scale,
          easing: EASE,
          fill: "backwards",
        });
    });
    old.forEach((item, index) => {
      if (kept.has(index)) return;
      const ghost = letter(item.char, "pointer-events-none absolute top-0 inline-block whitespace-pre");
      ghost.style.left = `${item.x + box.left - now.left}px`;
      host.append(ghost);
      ghost.animate([SHOWN, { ...HIDDEN, transform: "translateY(-5px) scale(.85)" }], {
        duration: duration * 0.55,
        easing: "ease-in",
        fill: "forwards",
      }).onfinish = () => ghost.remove();
    });
  }, [text, scale]);

  return (
    <span className={`relative whitespace-pre ${className}`}>
      <span className="sr-only">{text}</span>
      <span ref={ref} aria-hidden className="relative whitespace-pre" />
    </span>
  );
}
