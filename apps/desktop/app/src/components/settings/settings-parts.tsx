import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Icon as PrimitiveIcon, type IconSize } from "../primitives/Icon";

type IconData = Parameters<typeof HugeiconsIcon>[0]["icon"];

export function Icon({ icon, size = 18 }: { icon: IconData; size?: number }) {
  return <HugeiconsIcon icon={icon} size={size} strokeWidth={1.8} color="currentColor" />;
}

export function SettingsNavRow({
  title,
  description,
  status,
  ChevronIcon = PrimitiveIcon,
  iconSize,
  fast = true,
  onOpen,
  ...data
}: {
  title: string;
  description?: string;
  status?: ReactNode;
  ChevronIcon?: typeof PrimitiveIcon;
  iconSize?: IconSize;
  fast?: boolean;
  onOpen: () => void;
  [attribute: `data-${string}`]: string | boolean | undefined;
}) {
  const chevron = <ChevronIcon icon={ArrowRight01Icon} size={iconSize} />;
  return (
    <button
      type="button"
      {...data}
      onClick={onOpen}
      className={`flex min-h-12 w-full items-center justify-between gap-6 px-4 py-2 text-left transition-colors${fast ? " duration-fast" : ""} hover:bg-hover`}
    >
      <span className="grid min-w-0 gap-0.5">
        <span className="text-13 font-medium text-ink">{title}</span>
        {description && <span className="text-12 text-ink-3">{description}</span>}
      </span>
      {status === undefined ? (
        <span className="flex shrink-0 text-ink-3">{chevron}</span>
      ) : (
        <span className="flex shrink-0 items-center gap-1 text-13 text-ink-2">
          {status}
          <span className="text-ink-3">{chevron}</span>
        </span>
      )}
    </button>
  );
}

/** A setting chosen from side-by-side picture cards, under its group title and outside the rows' card. */
export function ChoiceGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 px-1 text-12 font-medium text-ink-3">{title}</h2>
      {children}
    </section>
  );
}

export const SECONDARY_BUTTON =
  "rounded-control border border-line bg-surface px-3 py-1.5 text-12 font-medium text-ink transition-colors hover:border-line-strong hover:bg-hover disabled:cursor-default disabled:opacity-50";

export const DANGER_BUTTON =
  "rounded-control border border-red/30 bg-red/5 px-3 py-1.5 text-12 font-medium text-red-ink transition-colors hover:bg-red/10 disabled:cursor-default disabled:opacity-50";
