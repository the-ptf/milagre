import type { ReactNode } from "react";
import { Cancel01Icon, ComputerIcon, LaptopIcon, MinusSignIcon, SmartphoneIcon, Tablet01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { MapMachineKind } from "@milagre/shared/computer-map";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { FleetCode } from "./FleetCode";
import { useMotionScale } from "../../lib/ease";

export const KIND_ICON = { laptop: LaptopIcon, desktop: ComputerIcon, phone: SmartphoneIcon, tablet: Tablet01Icon } as const;
const CARD = "relative rounded-window bg-surface p-3.5 shadow-overlay";

export function FleetRequestCard({
  id,
  kind,
  title,
  subtitle,
  code,
  caption,
  position,
  onLater,
  pickers,
  armed,
  busy,
  allowDisabled = false,
  error,
  flash,
  onDeny,
  onAllow,
}: {
  id: string;
  kind: MapMachineKind;
  title: string;
  subtitle: ReactNode;
  code: string | null;
  caption: string;
  position: { index: number; count: number };
  onLater?: () => void;
  pickers?: ReactNode;
  armed: boolean;
  busy: boolean;
  allowDisabled?: boolean;
  error: string | null;
  flash: boolean;
  onDeny: () => void;
  onAllow: () => void;
}) {
  const live = useMotionScale() > 0;
  return (
    <div role="alertdialog" aria-label={title} data-fleet-request={id} className={`${CARD} fleet-request-in ${flash ? "ring-2 ring-orange" : ""}`}>
      <div className="flex items-start gap-2.5">
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-card bg-field text-ink-2">
          <Icon icon={KIND_ICON[kind]} size={18} />
          <span aria-hidden className={`${live ? "fleet-ring" : ""} absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-orange ring-2 ring-surface`} />
        </span>
        <div className="grid min-w-0 flex-1 gap-px">
          <span className="text-13 font-semibold text-ink">{title}</span>
          <span className="truncate text-12 text-ink-2">{subtitle}</span>
        </div>
        {position.count > 1 ? (
          <span data-fleet-request-position className="flex h-[22px] shrink-0 items-center rounded-full bg-field px-2 text-11 font-medium text-ink-2">
            {position.index + 1} of {position.count}
          </span>
        ) : (
          onLater && <IconButton label="Later: it stays in Devices" icon={MinusSignIcon} size={24} data-fleet-request-later onClick={onLater} />
        )}
      </div>
      {code && (
        <>
          <div className="mt-3.5">
            <FleetCode code={code} />
          </div>
          <p className="mt-2 text-center text-12 text-ink-3">{caption}</p>
        </>
      )}
      {pickers && <div className="mt-3.5 grid grid-cols-2 gap-2">{pickers}</div>}
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <Button variant="danger-ghost" data-fleet-deny disabled={!armed || busy} onClick={onDeny}>
          Deny
        </Button>
        <Button data-fleet-allow disabled={!armed || busy || allowDisabled} onClick={onAllow}>
          Allow
        </Button>
      </div>
    </div>
  );
}

export function FleetAnsweredCard({ id, allowed, title, detail, leaving }: { id: string; allowed: boolean; title: string; detail: string; leaving: boolean }) {
  return (
    <div
      role="status"
      data-fleet-answered={allowed ? "allowed" : "denied"}
      data-fleet-request={id}
      className={`${CARD} ${leaving ? "fleet-request-out" : "fleet-request-in"}`}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={`flex size-9 shrink-0 items-center justify-center rounded-card ${allowed ? "bg-green-tint text-green-ink" : "bg-red-tint text-red-ink"}`}
        >
          <Icon icon={allowed ? Tick02Icon : Cancel01Icon} size={18} />
        </span>
        <div className="grid min-w-0 flex-1 gap-px">
          <span className="text-13 font-semibold text-ink">{title}</span>
          <span className="text-12 text-ink-2">{detail}</span>
        </div>
      </div>
    </div>
  );
}

export function FleetCardBehind() {
  return <div aria-hidden className="absolute inset-x-2.5 top-2.5 -bottom-2 -z-10 rounded-window bg-surface opacity-85 shadow-raised" />;
}
