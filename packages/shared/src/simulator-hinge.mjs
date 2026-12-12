/** The Duo's pose buttons and hinge slider. Serialized into the simulator receiver, so it must not close over module state. */
export function simulatorHinge({ status, change, render }) {
  const duo = document.getElementById("duo"),
    hinge = document.getElementById("hinge"),
    angle = document.getElementById("hinge-angle"),
    value = document.getElementById("hinge-value"),
    fold = document.getElementById("fold");
  const poses = ["closed", "open", "book", "laptop", "tent"].map((pose) => [pose, document.getElementById("pose-" + pose)]);
  let draft = false;
  const show = (degrees) => {
    const known = Number.isFinite(degrees);
    value.textContent = known ? Math.round(degrees) + "°" : "–";
    fold.style.setProperty("--hinge", (known ? degrees : 180) + "deg");
  };
  angle.addEventListener("input", () => {
    draft = "editing";
    show(Number(angle.value));
  });
  angle.addEventListener("change", () => {
    const degrees = Number(angle.value),
      current = status();
    const moved = !Number.isFinite(current?.hingeAngle) || Math.abs(current.hingeAngle - degrees) >= 1;
    draft =
      current?.supportsHingeAngle && moved && Number.isFinite(degrees) && degrees >= 0 && degrees <= 180 && change({ kind: "hinge", angle: degrees })
        ? "sent"
        : false;
    render();
  });
  for (const [pose, button] of poses)
    button.addEventListener("click", () => {
      if (status()?.supportsHingeAngle && change({ kind: "pose", pose })) draft = false;
    });
  return {
    reset() {
      draft = false;
    },
    render(current, enabled, settled) {
      if (draft === "sent" && settled) draft = false;
      duo.hidden = hinge.hidden = current?.supportsHingeAngle !== true;
      for (const [pose, button] of poses) {
        button.disabled = !enabled;
        button.setAttribute("aria-pressed", String(current?.hingePose === pose));
      }
      angle.disabled = !enabled;
      if (!draft && Number.isFinite(current?.hingeAngle)) {
        angle.value = String(current.hingeAngle);
        show(current.hingeAngle);
      }
    },
  };
}

export const SIMULATOR_HINGE_CSS = `#duo{display:flex;gap:8px;align-items:center}
#duo button[aria-pressed=true]{background:var(--hover);color:var(--accent)}
#hinge{display:flex;gap:12px;align-items:center;width:min(100%,320px);padding:4px 14px 4px 8px;border:1px solid var(--line);border-radius:999px;background:color-mix(in srgb,var(--hover) 50%,var(--surface))}
#fold{position:relative;flex:0 0 auto;width:60px;height:44px;perspective:170px}
#fold-model{position:absolute;inset:0;transform-style:preserve-3d;transform:rotateX(50deg) rotateZ(-25deg)}
#fold i{position:absolute;top:6px;box-sizing:border-box;width:20px;height:32px;border:1.5px solid var(--ink2);border-radius:3px;transition:transform .25s ease}
#fold i:first-child{right:50%;transform-origin:right center;transform:rotateY(calc((180deg - var(--hinge,180deg)) / 2));background:color-mix(in srgb,var(--accent) 30%,var(--surface))}
#fold i:last-child{left:50%;transform-origin:left center;transform:rotateY(calc((var(--hinge,180deg) - 180deg) / 2));background:color-mix(in srgb,var(--accent) 12%,var(--surface))}
#hinge-angle{flex:1;min-width:0;height:24px;margin:0;accent-color:var(--accent);cursor:pointer}
#hinge-angle:disabled{opacity:.4;cursor:default}
#hinge-value{flex:0 0 auto;min-width:32px;text-align:right;font-variant-numeric:tabular-nums;color:var(--ink2)}
html[data-touch-controls=true] #hinge{width:min(100%,360px);padding:6px 16px 6px 10px}
html[data-touch-controls=true] #hinge-angle{height:36px}`;

export const SIMULATOR_HINGE_HTML = {
  poses: `<div id="duo" role="group" aria-label="Duo pose" hidden><nav aria-label="Fold shape"><button id="pose-closed" type="button" aria-label="Closed" title="Closed" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="3" width="8" height="18" rx="2"/><path d="M13 6h1"/></svg></button><button id="pose-book" type="button" aria-label="Book" title="Book" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 6-8-3v15l8 3 8-3V3l-8 3Zm0 0v15"/></svg></button><button id="pose-open" type="button" aria-label="Open" title="Open" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/></svg></button></nav><nav aria-label="Device stand"><button id="pose-laptop" type="button" aria-label="Laptop" title="Laptop" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v10H5zM3 20l2-6h14l2 6H3Z"/></svg></button><button id="pose-tent" type="button" aria-label="Tent" title="Tent" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 19 8-14h2l8 14-9-3-9 3ZM12 5v11"/></svg></button></nav></div>`,
  slider: `<div id="hinge" hidden><div id="fold" aria-hidden="true"><div id="fold-model"><i></i><i></i></div></div><input id="hinge-angle" type="range" min="0" max="180" step="1" value="180" aria-label="Hinge angle in degrees"><output id="hinge-value" for="hinge-angle">–</output></div>`,
};
