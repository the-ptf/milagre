import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Attachment01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "./primitives/Icon";

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * Files dragged anywhere over `zone` light it up, and dropping them there hands them to `onFiles`. Native listeners,
 * so a zone can wrap a composer that React renders further down without the composer handling the drop twice.
 */
export function useFileDropZone(zone: HTMLElement | null, onFiles: (files: File[], zone: HTMLElement) => void) {
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  useEffect(() => {
    take.current = onFiles;
  });
  useEffect(() => {
    if (!zone) return;
    let depth = 0;
    const reset = () => {
      depth = 0;
      setOver(false);
    };
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth += 1;
      setOver(true);
    };
    const hover = (event: DragEvent) => {
      if (!carriesFiles(event) || !event.dataTransfer) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const drop = (event: DragEvent) => {
      reset();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      take.current(files, zone);
    };
    const leftWindow = (event: DragEvent) => {
      if (event.relatedTarget === null) reset();
    };
    zone.addEventListener("dragenter", enter);
    zone.addEventListener("dragover", hover);
    zone.addEventListener("dragleave", leave);
    zone.addEventListener("drop", drop);
    window.addEventListener("drop", reset);
    window.addEventListener("dragend", reset);
    document.addEventListener("dragleave", leftWindow);
    return () => {
      zone.removeEventListener("dragenter", enter);
      zone.removeEventListener("dragover", hover);
      zone.removeEventListener("dragleave", leave);
      zone.removeEventListener("drop", drop);
      window.removeEventListener("drop", reset);
      window.removeEventListener("dragend", reset);
      document.removeEventListener("dragleave", leftWindow);
      setOver(false);
    };
  }, [zone]);
  return over;
}

/** Where dropped files go, drawn over the whole zone while files hover it. The zone must be positioned. */
export function FileDropOverlay({ zone, over, label = "Drop to attach" }: { zone: HTMLElement | null; over: boolean; label?: string }) {
  if (!zone || !over) return null;
  return createPortal(
    <div
      aria-hidden
      data-file-drop-overlay
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-window border-2 border-dashed border-accent bg-accent-tint/60"
      style={{ animation: "fade-in var(--duration-fast) var(--ease-enter) backwards" }}
    >
      <span className="flex items-center gap-1.5 rounded-full bg-accent-ink px-3 py-1.5 text-13 font-medium whitespace-nowrap text-on-accent shadow-raised">
        <Icon icon={Attachment01Icon} size={14} />
        {label}
      </span>
    </div>,
    zone,
  );
}
