import type { ReactNode } from "react";
import { SectionLabel } from "../primitives/SectionLabel";

export const SETTINGS_CARD = "divide-y divide-line overflow-hidden rounded-card border border-line bg-surface";

export function Group({ title, action, footer, children }: { title?: string; action?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      {(title || action) && (
        <div className="mb-2 flex items-baseline justify-between gap-4 px-1">
          {title && (
            <SectionLabel data-settings-row className="rounded-chip">
              {title}
            </SectionLabel>
          )}
          {action}
        </div>
      )}
      <div className={SETTINGS_CARD}>{children}</div>
      {footer && <div className="mt-2 px-1 text-12 text-ink-3">{footer}</div>}
    </section>
  );
}

export function Row({
  label,
  description,
  preview,
  children,
}: {
  label: ReactNode;
  description?: string;
  /** On Appearance: the row tells the window preview while the pointer is over it. */
  preview?: { onEnter: () => void; onLeave: () => void };
  children: ReactNode;
}) {
  return (
    <div
      data-settings-row
      data-preview-row={preview ? "" : undefined}
      onPointerEnter={preview?.onEnter}
      onPointerLeave={preview?.onLeave}
      onFocus={preview?.onEnter}
      onBlur={preview?.onLeave}
      className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2"
    >
      <div className="grid min-w-0 flex-[1_1_200px] gap-0.5">
        <span className="text-13 font-medium text-ink">{label}</span>
        {description && <span className="text-12 text-ink-3">{description}</span>}
      </div>
      <div className="shrink-0 text-13 text-ink-2">{children}</div>
    </div>
  );
}
