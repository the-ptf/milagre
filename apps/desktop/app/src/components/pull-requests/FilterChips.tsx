import { Fragment, useRef, useState } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import { ArrowDown01Icon, ArrowUpDownIcon, LaptopIcon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons";
import type { PullRequestChipOption } from "@milagre/shared/pull-request-list";
import { Icon } from "../primitives/Icon";
import { MenuLabel, MenuRow, MenuSeparator, Popover } from "../primitives/Popover";

export type FilterChip = {
  id: string;
  title: string;
  value: string;
  changed: boolean;
  options: PullRequestChipOption[];
  groups?: FilterChip[];
};

const LEADING: Record<string, IconSvgElement> = { sort: ArrowUpDownIcon, more: SlidersHorizontalIcon, computer: LaptopIcon };

function Options({ chip, onPick }: { chip: FilterChip; onPick: (id: string, value: string | null) => void }) {
  return chip.options.map((option) => (
    <MenuRow
      key={option.value ?? ""}
      role="menuitemradio"
      checked={option.checked}
      data-filter-choice={option.value ?? ""}
      title={option.label}
      onClick={() => onPick(chip.id, option.value)}
    />
  ));
}

function Chip({ chip, onPick }: { chip: FilterChip; onPick: (id: string, value: string | null) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const leading = LEADING[chip.id];
  const pick = (id: string, value: string | null) => {
    setOpen(false);
    onPick(id, value);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        data-pr-chip={chip.id}
        data-changed={chip.changed || undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${chip.title}: ${chip.value}`}
        onClick={() => setOpen((shown) => !shown)}
        className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full pr-2 pl-3 text-12 font-medium whitespace-nowrap transition-[color,background-color,scale] active:scale-press ${
          chip.changed ? "bg-ink text-on-ink" : "bg-surface text-ink shadow-btn hover:bg-hover aria-expanded:bg-hover-2"
        }`}
      >
        {leading && <Icon icon={leading} size={14} className={chip.changed ? "" : "text-ink-3"} />}
        <span className="max-w-40 truncate">{chip.value}</span>
        <Icon icon={ArrowDown01Icon} size={12} className={chip.changed ? "" : "text-ink-3"} />
      </button>
      {open && (
        <Popover anchor={button} align="start" width={chip.groups ? 248 : 220} label={chip.title} onClose={() => setOpen(false)} data-pr-chip-menu={chip.id}>
          {chip.groups ? (
            chip.groups.map((group, index) => (
              <Fragment key={group.id}>
                {index > 0 && <MenuSeparator />}
                <MenuLabel>{group.title}</MenuLabel>
                <Options chip={group} onPick={pick} />
              </Fragment>
            ))
          ) : (
            <Options chip={chip} onPick={pick} />
          )}
        </Popover>
      )}
    </>
  );
}

/** The chips under the Pull requests title: one per filter, each opening its own choices, then Reset while any is off its default. */
export function FilterChips({
  chips,
  changed,
  onPick,
  onReset,
}: {
  chips: FilterChip[];
  changed: boolean;
  onPick: (id: string, value: string | null) => void;
  onReset: () => void;
}) {
  return (
    <div data-pr-chips className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
      {chips.map((chip) => (
        <Chip key={chip.id} chip={chip} onPick={onPick} />
      ))}
      {changed && (
        <button
          type="button"
          data-pr-reset
          onClick={onReset}
          className="h-7 shrink-0 rounded-full px-2 text-12 font-medium whitespace-nowrap text-ink-2 transition-colors hover:text-ink"
        >
          Reset
        </button>
      )}
    </div>
  );
}
