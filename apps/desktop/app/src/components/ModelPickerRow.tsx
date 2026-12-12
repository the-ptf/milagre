import { useState } from "react";
import { StarIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { formatCredits } from "@milagre/shared/kiro-models";
import type { EffortLevel, ModelOption } from "../model";
import { contextWindowFor, effortCopy } from "../model";
import { formatTokens } from "./usage/format";
import { ProviderLogo } from "./ProviderLogo";
import { Icon } from "./primitives/Icon";
import { MorphText } from "./primitives/MorphText";
import Tooltip from "./primitives/Tooltip";

const STAR_FILLED = StarIcon.map(([tag, attrs]) => [tag, { ...attrs, fill: "currentColor" }]) as IconSvgElement;

function metaLabel(model: ModelOption) {
  if (model.credits) return formatCredits(model.credits);
  const size = contextWindowFor(model);
  return size ? formatTokens(size) : undefined;
}

export function modelRowId(listId: string, model: Pick<ModelOption, "provider" | "id">) {
  return `${listId}-${model.provider}-${encodeURIComponent(model.id)}`;
}

/**
 * One model: name and context, then on hover the effort bars and a star. Clicking a bar picks the model at that effort,
 * clicking the row picks it at the effort it shows. The picked model always shows its effort and a tick.
 */
export function ModelPickerRow({
  id,
  model,
  mixed,
  selected,
  highlighted,
  levels,
  level,
  pinned,
  onHover,
  onPick,
  onPin,
}: {
  id: string;
  model: ModelOption;
  mixed: boolean;
  selected: boolean;
  highlighted: boolean;
  levels: EffortLevel[];
  level?: EffortLevel;
  pinned: boolean;
  onHover: () => void;
  onPick: (level?: EffortLevel) => void;
  onPin: () => void;
}) {
  const meta = metaLabel(model);
  const description = [model.description, model.credits ? `Uses ${formatCredits(model.credits)} the credits Auto would` : undefined].filter(Boolean).join(". ");
  const name = <strong className="min-w-0 truncate font-medium">{model.name}</strong>;
  return (
    <div
      id={id}
      role="row"
      aria-label={model.name}
      aria-selected={selected}
      data-picker-row
      data-highlighted={highlighted || undefined}
      onMouseEnter={onHover}
      onClick={() => onPick()}
      className={`relative flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-inline pr-1.5 pl-2 text-13 font-medium text-ink transition-colors ${highlighted ? "bg-hover-2" : ""}`}
    >
      <span role="gridcell" className="flex min-w-0 items-center gap-2">
        {mixed && <ProviderLogo provider={model.provider} size={16} />}
        {description ? (
          <Tooltip label={description} wrap asChild>
            {name}
          </Tooltip>
        ) : (
          name
        )}
        {meta && (
          <span data-picker-meta className="shrink-0 rounded-inline bg-field px-1 text-10 font-medium text-ink-3 tabular-nums">
            {meta}
          </span>
        )}
      </span>
      <span role="gridcell" className="ml-auto flex shrink-0 items-center gap-1.5">
        {levels.length > 0 && level && (highlighted || selected) && (
          <EffortBars name={model.name} levels={levels} level={level} onPick={(next) => onPick(next)} />
        )}
        {highlighted ? (
          <button
            type="button"
            aria-label={pinned ? `Unpin ${model.name}` : `Pin ${model.name}`}
            aria-pressed={pinned}
            data-model-pin
            onClick={(event) => {
              event.stopPropagation();
              onPin();
            }}
            className={`flex size-6 cursor-pointer items-center justify-center rounded-chip transition-colors hover:bg-hover hover:text-ink ${pinned ? "text-ink" : "text-ink-3"}`}
          >
            <Icon icon={pinned ? STAR_FILLED : StarIcon} size={14} />
          </button>
        ) : (
          pinned && (
            <span data-model-pinned className="flex text-ink-3">
              <Icon icon={STAR_FILLED} size={12} />
            </span>
          )
        )}
        {selected && !highlighted && <Icon icon={Tick02Icon} size={14} className="shrink-0" />}
      </span>
    </div>
  );
}

function EffortBars({ name, levels, level, onPick }: { name: string; levels: EffortLevel[]; level: EffortLevel; onPick: (level: EffortLevel) => void }) {
  const [peek, setPeek] = useState<number | null>(null);
  const at = peek ?? Math.max(0, levels.indexOf(level));
  const shown = levels[at] ?? level;
  return (
    <span data-effort-bars className="flex items-center gap-1.5">
      <MorphText
        text={effortCopy(shown).name}
        className={`min-w-[58px] text-right text-11 font-normal transition-colors ${shown === "ultra" ? "text-purple-ink" : "text-ink-3"}`}
      />
      <span className="flex h-6 items-center px-0.5">
        {levels.map((item, index) => (
          <button
            key={item}
            type="button"
            tabIndex={item === level ? 0 : -1}
            onFocus={() => setPeek(index)}
            onBlur={() => setPeek(null)}
            onKeyDown={(event) => {
              const sibling =
                event.key === "ArrowRight"
                  ? event.currentTarget.nextElementSibling
                  : event.key === "ArrowLeft"
                    ? event.currentTarget.previousElementSibling
                    : null;
              if (sibling instanceof HTMLButtonElement) {
                event.preventDefault();
                sibling.focus();
              }
            }}
            aria-label={`${name}, ${effortCopy(item).name} effort`}
            aria-pressed={item === level}
            data-effort={item}
            onMouseEnter={() => setPeek(index)}
            onMouseLeave={() => setPeek(null)}
            onClick={(event) => {
              event.stopPropagation();
              onPick(item);
            }}
            className="flex h-6 w-[9px] cursor-pointer items-end justify-center pb-[5px]"
          >
            <i
              style={{ height: 5 + Math.round((index * 9) / Math.max(1, levels.length - 1)) }}
              className={`block w-[3px] rounded-full transition-colors ${index <= at ? (item === "ultra" ? "bg-purple" : "bg-ink") : "bg-ink-4"}`}
            />
          </button>
        ))}
      </span>
    </span>
  );
}
