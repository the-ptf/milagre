import { h, svg } from "./dom.js";

const HEIGHT = 56;
const BASE = 54;
const GAP_AFTER = 3;

export function chart({ label, points, value, max, from, to, describe }) {
  const span = to - from;
  const x = (at) => ((at - from) / span) * 100;
  const y = (amount) => BASE - (max ? Math.min(1, amount / max) : 0) * (BASE - 2);
  const usual = Math.max(60_000, span / 96) * GAP_AFTER;
  const stretches = [];
  for (const point of points) {
    const last = stretches.at(-1)?.at(-1);
    if (!last || point.at - last.at > usual) stretches.push([point]);
    else stretches.at(-1).push(point);
  }
  const paths = stretches.flatMap((stretch) => {
    const line = stretch.map((point) => `${x(point.at).toFixed(2)},${y(value(point)).toFixed(2)}`).join("L");
    const start = x(stretch[0].at).toFixed(2);
    const end = x(stretch.at(-1).at).toFixed(2);
    return [svg("path", { class: "area", d: `M${start},${BASE}L${line}L${end},${BASE}Z` }), svg("path", { d: `M${line}` })];
  });
  const plot = h("div", { class: "plot" });
  plot.append(
    svg(
      "svg",
      { viewBox: `0 0 100 ${HEIGHT}`, preserveAspectRatio: "none", role: "img", "aria-label": label },
      svg("path", { class: "base", d: `M0 ${BASE}H100` }),
      ...paths,
    ),
  );
  let tip = null;
  const hide = () => {
    tip?.remove();
    tip = null;
  };
  plot.addEventListener("pointerleave", hide);
  plot.addEventListener("pointermove", (event) => {
    if (points.length === 0) return;
    const box = plot.getBoundingClientRect();
    const at = from + ((event.clientX - box.left) / box.width) * span;
    const nearest = points.reduce((best, point) => (Math.abs(point.at - at) < Math.abs(best.at - at) ? point : best));
    tip ??= plot.appendChild(h("div", { class: "tip" }));
    tip.textContent = describe(nearest);
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, (x(nearest.at) / 100) * box.width))}px`;
  });
  return plot;
}
