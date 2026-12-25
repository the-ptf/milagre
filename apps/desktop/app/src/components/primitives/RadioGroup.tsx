import { createContext, use, useId, useMemo, type HTMLAttributes, type InputHTMLAttributes } from "react";
import { CHECK_BOX } from "./Checkbox";

const Group = createContext<{ name: string; value?: string; onValueChange?: (value: string) => void } | null>(null);

export function RadioGroup({
  value,
  onValueChange,
  orientation,
  className = "",
  children,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, "onChange"> & {
  value?: string;
  onValueChange?: (value: string) => void;
  orientation?: "horizontal" | "vertical";
}) {
  const name = useId();
  const group = useMemo(() => ({ name, value, onValueChange }), [name, value, onValueChange]);
  return (
    <div role="radiogroup" aria-orientation={orientation} {...props} className={`grid gap-3 ${className}`}>
      <Group value={group}>{children}</Group>
    </div>
  );
}

export function RadioGroupItem({
  value,
  className = "",
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "checked" | "onChange"> & {
  value: string;
}) {
  const group = use(Group);
  const checked = group?.value === value;
  return (
    <span className={`inline-grid shrink-0 place-items-center ${className}`}>
      <input
        type="radio"
        role="radio"
        name={group?.name}
        value={value}
        checked={checked}
        aria-checked={checked}
        data-state={checked ? "checked" : "unchecked"}
        onChange={() => group?.onValueChange?.(value)}
        {...props}
        className={`${CHECK_BOX} rounded-full`}
      />
      <span aria-hidden className="pointer-events-none col-start-1 row-start-1 hidden size-2 rounded-full bg-on-ink peer-checked:block" />
    </span>
  );
}
