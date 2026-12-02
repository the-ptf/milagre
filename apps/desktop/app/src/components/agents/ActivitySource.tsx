import {
  AiBrain01Icon,
  CommandLineIcon,
  File01Icon,
  Image01Icon,
  PencilEdit02Icon,
  Search01Icon,
  Wrench01Icon,
  PaintBoardIcon,
} from "@hugeicons/core-free-icons";
import type { StepKind, ChatStep } from "../../model";
import { activitySources, stepSource, type ActivitySource as Source } from "@milagre/shared/tool-activity";
import { LinearLogo, MilagreLogo } from "../ProviderLogo";
import { Icon, type IconSize } from "../primitives/Icon";
import Tooltip from "../primitives/Tooltip";

const ICONS = {
  shell: CommandLineIcon,
  setup: CommandLineIcon,
  read: File01Icon,
  edit: PencilEdit02Icon,
  search: Search01Icon,
  thinking: AiBrain01Icon,
  image: Image01Icon,
  artifact: PaintBoardIcon,
  other: Wrench01Icon,
};

function ActivityIcon({ source, size = 14 }: { source: Source; size?: IconSize }) {
  if (source.milagre) return <MilagreLogo size={size} />;
  return source.linear ? <LinearLogo size={size} /> : <Icon icon={ICONS[source.kind as StepKind] ?? Wrench01Icon} size={size} />;
}

export function StepIcon({ step, size = 14 }: { step: ChatStep; size?: IconSize }) {
  return <ActivityIcon source={stepSource(step)} size={size} />;
}

const SUMMARY_ORDER: StepKind[] = ["thinking", "read", "search", "edit", "shell", "other", "image", "artifact"];

export function ActivitySources({ steps }: { steps: ChatStep[] }) {
  const sources = activitySources(
    steps.filter((step) => step.kind !== "setup"),
    Infinity,
  )
    .map((source, index) => ({ source, index, rank: SUMMARY_ORDER.indexOf(source.kind as StepKind) }))
    .sort((a, b) => (a.rank === -1 ? 99 : a.rank) - (b.rank === -1 ? 99 : b.rank) || a.index - b.index)
    .slice(0, 4);
  return (
    <span data-slot="activity-sources" aria-hidden className="isolate flex shrink-0 items-center pl-1.5">
      {sources.map(({ source }) => (
        <Tooltip key={source.id} label={source.label} className="-ml-1.5 size-5 items-center justify-center rounded-full bg-field text-ink-2 ring-2 ring-page">
          <ActivityIcon source={source} size={12} />
        </Tooltip>
      ))}
    </span>
  );
}
