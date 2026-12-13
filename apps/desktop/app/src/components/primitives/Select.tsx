import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { ChipChevron, chipClass } from "./Chip";
import { Icon } from "./Icon";
import { PickerPanel, PickerRow } from "./Picker";
import { MenuLabel, MenuSeparator } from "./Popover";
import { useDismiss } from "../../lib/use-dismiss";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  description?: string;
  trailing?: string;
  wrapLabel?: boolean;
  icon?: ReactNode;
  display?: ReactNode;
  group?: string;
  disabled?: boolean;
  style?: CSSProperties;
};

const NO_ACTIONS: Array<{ label: string; icon?: ReactNode; onSelect: () => void }> = [];
const GAP = 6;
const INSET = 12;
// The list scrolls inside max-h-64; chrome is the panel padding and, with search, the field and its margins.
const LIST_MAX = 256;
const CHROME = 12;
const SEARCH = 52;
const ROW = 32;
const ROW_WITH_DESCRIPTION = 48;
const GROUP_HEADING = 28;

function naturalHeight<T extends string>(options: SelectOption<T>[], searchable: boolean) {
  let list = 0;
  options.forEach((option, index) => {
    list += option.description || option.wrapLabel ? ROW_WITH_DESCRIPTION : ROW;
    if (option.group && option.group !== options[index - 1]?.group) list += GROUP_HEADING;
  });
  return Math.min(LIST_MAX, list) + CHROME + (searchable ? SEARCH : 0);
}

/* The app's select: a trigger button that opens the shared picker panel.
 * A native select element opens macOS's own menu, so every choice goes through this.
 * The panel has no heading: the row or toolbar the trigger sits in already names the choice. */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  width = 240,
  disabled = false,
  triggerClassName = "",
  searchable = false,
  variant = "field",
  compact = false,
  leading,
  align,
  side = "below",
  onOpenChange,
  actions = NO_ACTIONS,
}: {
  label: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  width?: number;
  disabled?: boolean;
  triggerClassName?: string;
  searchable?: boolean;
  variant?: "field" | "chip" | "text";
  compact?: boolean;
  leading?: ReactNode;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "end";
  side?: "above" | "below";
  actions?: Array<{ label: string; icon?: ReactNode; onSelect: () => void }>;
}) {
  const fromStart = (align ?? (variant === "text" ? "start" : "end")) === "start";
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number }>({ left: 0, maxHeight: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().trim();
  const shown = searchable && words ? options.filter((option) => option.label.toLowerCase().includes(words)) : options;
  const selected = options.find((option) => option.value === value);

  function place() {
    setHost(triggerRef.current?.closest("dialog[open], [data-popover-host]") ?? null);
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (!trigger) return;
    const left = Math.max(INSET, Math.min(fromStart ? trigger.left : trigger.right - width, window.innerWidth - width - INSET));
    const roomBelow = window.innerHeight - trigger.bottom - GAP - INSET;
    const roomAbove = trigger.top - GAP - INSET;
    const natural = naturalHeight(options, searchable) + (actions.length ? 9 + actions.length * ROW : 0);
    const fitsBelow = roomBelow >= natural;
    const fitsAbove = roomAbove >= natural;
    setPosition(
      !(side === "above" && fitsAbove) && (fitsBelow || roomBelow >= roomAbove)
        ? { left, top: trigger.bottom + GAP, maxHeight: roomBelow }
        : { left, bottom: window.innerHeight - trigger.top + GAP, maxHeight: roomAbove },
    );
  }

  function setShown(next: boolean) {
    setOpen(next);
    onOpenChange?.(next);
  }

  function close(refocus = true) {
    setShown(false);
    if (refocus) triggerRef.current?.focus();
  }

  function choose(next: T) {
    if (disabled || options.find((option) => option.value === next)?.disabled) return;
    if (next !== value) onChange(next);
    close();
  }

  useLayoutEffect(() => {
    if (!open || searchable) return;
    const rows = panelRef.current?.querySelectorAll<HTMLElement>("[data-picker-row]");
    const index = options.findIndex((option) => option.value === value && !option.disabled);
    const focusIndex = index >= 0 ? index : options.findIndex((option) => !option.disabled);
    rows?.[focusIndex]?.focus({ preventScroll: false });
  }, [open]);

  useDismiss(
    open,
    () => close(false),
    (target) => !!(panelRef.current?.contains(target) || triggerRef.current?.contains(target)),
    place,
  );

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    setQuery("");
    place();
    setShown(true);
  }

  return (
    <>
      <button
        ref={triggerRef}
        disabled={disabled}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            close(false);
            return;
          }
          setQuery("");
          place();
          setShown(true);
        }}
        onKeyDown={onTriggerKeyDown}
        className={
          variant === "chip"
            ? `${chipClass({ variant: "field", chevron: true })} ${triggerClassName}`
            : variant === "text"
              ? `-mx-1.5 flex ${compact ? "h-7 text-12" : ""} min-w-0 max-w-full items-center gap-1 rounded-chip px-1.5 text-left text-ink transition-colors disabled:opacity-40 ${open ? "bg-hover-2" : "enabled:hover:bg-hover"} ${triggerClassName}`
              : `flex ${compact ? "h-7 text-12" : "h-8 text-13"} items-center gap-2 rounded-control pr-2 pl-3 font-medium text-ink shadow-btn transition-colors disabled:opacity-40 ${open ? "bg-hover-2" : "bg-surface enabled:hover:bg-hover"} ${triggerClassName}`
        }
      >
        {variant !== "text" && (selected?.icon ?? leading)}
        {selected?.display ?? (
          <span style={selected?.style} className="min-w-0 flex-1 truncate text-left">
            {selected?.label ?? ""}
          </span>
        )}
        {variant === "chip" ? <ChipChevron /> : <Icon icon={ArrowDown01Icon} size={14} className="shrink-0 text-ink-3" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label={label}
            onKeyDown={onPanelKeyDown}
            className="fixed z-50"
            style={{ left: position.left, top: position.top, bottom: position.bottom, width }}
          >
            <PickerPanel
              style={{
                maxHeight: position.maxHeight,
                transformOrigin: `${position.top === undefined ? "bottom" : "top"} ${fromStart ? "left" : "right"}`,
              }}
              {...(searchable ? { query, onQueryChange: setQuery, placeholder: "Search", isEmpty: shown.length === 0, emptyLabel: "No matches" } : {})}
            >
              {shown.map((option, index) => (
                <Fragment key={option.value}>
                  {option.group && option.group !== shown[index - 1]?.group && <MenuLabel>{option.group}</MenuLabel>}
                  <PickerRow
                    disabled={option.disabled}
                    icon={option.icon}
                    label={option.label}
                    labelStyle={option.style}
                    description={option.description}
                    trailing={option.trailing}
                    wrapLabel={option.wrapLabel}
                    selected={option.value === value}
                    onClick={() => choose(option.value)}
                    option
                  />
                </Fragment>
              ))}
              {actions.length > 0 && <MenuSeparator />}
              {actions.map((action) => (
                <PickerRow
                  key={action.label}
                  icon={action.icon}
                  label={action.label}
                  selected={false}
                  onClick={() => {
                    close(false);
                    action.onSelect();
                  }}
                />
              ))}
            </PickerPanel>
          </div>,
          host ?? document.body,
        )}
    </>
  );
}
