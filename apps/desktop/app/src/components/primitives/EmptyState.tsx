import type { ReactNode } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import { Icon } from "./Icon";

const PADDING = { compact: "px-3 py-6", panel: "px-6 py-10", page: "px-6 py-16" } as const;
const PREVIEW = [
  { fade: "", title: "w-[190px]", meta: "w-[120px]" },
  { fade: "opacity-60", title: "w-[150px]", meta: "w-[96px]" },
  { fade: "opacity-40", title: "w-[170px]", meta: "w-[110px]" },
] as const;
const LEAD = { green: "text-green", ink: "text-ink-3" } as const;

function PreviewRows({ icons, tone }: { icons: IconSvgElement[]; tone: keyof typeof LEAD }) {
  return (
    <div aria-hidden className="mb-5 flex w-full max-w-90 flex-col gap-2">
      {PREVIEW.map(({ fade, title, meta }, index) => {
        const icon = icons[index] ?? icons[0];
        if (!icon) return null;
        return (
          <div key={title} className={`flex items-center gap-3 rounded-card bg-surface px-4 py-3.5 shadow-card ${fade}`}>
            <span className={index === 0 ? LEAD[tone] : "text-ink-4"}>
              <Icon icon={icon} size={16} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className={`h-2 max-w-full rounded-full bg-field ${title}`} />
              <span className={`h-1.5 max-w-full rounded-full bg-field ${meta}`} />
            </span>
            <span className={`size-2 shrink-0 rounded-full ${index === 0 ? "bg-green" : "bg-ink-4"}`} />
          </div>
        );
      })}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
  preview,
  size = "panel",
  className,
  ...data
}: {
  icon?: IconSvgElement;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  preview?: { icons: IconSvgElement[]; tone: keyof typeof LEAD };
  size?: keyof typeof PADDING;
  className?: string;
} & { [key: `data-${string}`]: string | boolean | undefined }) {
  const compact = size === "compact";
  return (
    <div
      {...data}
      role={compact ? "status" : undefined}
      className={`flex flex-col items-center justify-center gap-1 text-center ${className ?? PADDING[size]}`}
    >
      {preview && !compact && <PreviewRows {...preview} />}
      {icon && !preview && !compact && (
        <span className="mb-1 text-ink-4">
          <Icon icon={icon} size={18} />
        </span>
      )}
      {title && <p className={compact ? "text-12 text-ink-3" : preview ? "text-15 font-semibold text-ink" : "text-13 font-medium text-ink"}>{title}</p>}
      {children && <p className="max-w-80 text-12 text-ink-3">{children}</p>}
      {action && <div className={preview ? "mt-3" : "mt-2"}>{action}</div>}
    </div>
  );
}
