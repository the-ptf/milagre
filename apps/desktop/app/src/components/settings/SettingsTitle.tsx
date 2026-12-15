import type { ReactNode } from "react";

/** The Settings page <h1> with optional right-side `action` and, on a sub-page, a leading `back` control. `wide` keeps the
 * action 48px in from the panel's right edge so it clears the Settings close button. `wrap` lets the action drop below
 * the title when the row is too narrow. */
export function SettingsTitle({
  title,
  action,
  back,
  wide = false,
  wrap = false,
}: {
  title: ReactNode;
  action?: ReactNode;
  back?: ReactNode;
  wide?: boolean;
  wrap?: boolean;
}) {
  const heading = <h1 className="flex min-w-0 items-center gap-2 text-22 font-semibold tracking-[-0.01em] text-ink">{title}</h1>;
  return (
    <div data-settings-title className={`flex min-h-8 items-center justify-between gap-4 ${wrap ? "flex-wrap" : ""} ${wide ? "pr-12" : ""}`}>
      {back ? (
        <div className="flex min-w-0 items-center gap-3">
          {back}
          {heading}
        </div>
      ) : (
        heading
      )}
      {action}
    </div>
  );
}
