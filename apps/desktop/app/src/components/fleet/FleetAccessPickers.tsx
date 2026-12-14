import { useRef, useState } from "react";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import {
  FLEET_ALL_COMPUTERS,
  computerChoiceLabel,
  computerChosen,
  toggleAllComputers,
  toggleComputer,
  type FleetAccess,
  type FleetComputerChoice,
} from "@milagre/shared/fleet-devices";
import { CheckboxBox } from "../primitives/Checkbox";
import { Icon } from "../primitives/Icon";
import { MenuRow, MenuSeparator, Popover } from "../primitives/Popover";
import { Select } from "../primitives/Select";

export type ComputerOption = { id: string; name: string; detail: string };

export function FleetAccessSelect({
  value,
  options,
  onChange,
}: {
  value: FleetAccess;
  options: { value: FleetAccess; label: string; description: string }[];
  onChange: (access: FleetAccess) => void;
}) {
  return (
    <Select<FleetAccess>
      label="Access"
      value={value}
      options={options}
      onChange={onChange}
      compact
      align="start"
      width={260}
      triggerClassName="w-full min-w-0"
    />
  );
}

export function FleetComputersSelect({
  value,
  options,
  allowAll,
  onChange,
}: {
  value: FleetComputerChoice;
  options: ComputerOption[];
  allowAll: boolean;
  onChange: (choice: FleetComputerChoice) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const ids = options.map((option) => option.id);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label="Computers it reaches"
        aria-haspopup="menu"
        aria-expanded={open}
        data-fleet-computers={value === "all" ? "all" : value.join(",")}
        onClick={() => setOpen((shown) => !shown)}
        className={`flex h-7 w-full min-w-0 items-center gap-2 rounded-control pr-2 pl-3 text-12 font-medium text-ink shadow-btn transition-colors ${open ? "bg-hover-2" : "bg-surface hover:bg-hover"}`}
      >
        <span className="min-w-0 flex-1 truncate text-left">{computerChoiceLabel(value, options)}</span>
        <Icon icon={ArrowDown01Icon} size={14} className="shrink-0 text-ink-3" />
      </button>
      {open && (
        <Popover anchor={trigger} align="end" width={260} label="Computers it reaches" onClose={() => setOpen(false)}>
          {allowAll && (
            <>
              <MenuRow
                role="menuitemcheckbox"
                aria-checked={value === "all"}
                data-fleet-computer="all"
                icon={<CheckboxBox checked={value === "all"} />}
                title={FLEET_ALL_COMPUTERS.label}
                subtitle={FLEET_ALL_COMPUTERS.description}
                onClick={() => onChange(toggleAllComputers(value))}
              />
              <MenuSeparator />
            </>
          )}
          {options.map((option) => {
            const on = computerChosen(value, option.id);
            return (
              <MenuRow
                key={option.id}
                role="menuitemcheckbox"
                aria-checked={on}
                data-fleet-computer={option.id}
                icon={<CheckboxBox checked={on} />}
                title={option.name}
                subtitle={option.detail}
                onClick={() => onChange(toggleComputer(value, option.id, ids))}
              />
            );
          })}
        </Popover>
      )}
    </>
  );
}
