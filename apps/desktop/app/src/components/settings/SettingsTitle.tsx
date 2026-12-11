import type { ReactNode } from "react";

export function SettingsTitle({ title, action, wide = false }: { title: ReactNode; action?: ReactNode; wide?: boolean }) {
  return (
    <div data-settings-title className={`flex min-h-8 items-center justify-between gap-4 ${wide ? "pr-12" : ""}`}>
      <h1 className="min-w-0 text-22 font-semibold tracking-[-0.01em] text-ink">{title}</h1>
      {action}
    </div>
  );
}
