import { useLayoutEffect, useRef } from "react";

export function RenameField({
  initial,
  onDone,
  edge = false,
  className,
  label = "Chat name",
  maxLength = 120,
  placeholder,
  fit = false,
}: {
  initial: string;
  onDone: (title: string | null) => void;
  edge?: boolean;
  className?: string;
  label?: string;
  maxLength?: number;
  placeholder?: string;
  /** Grows with the text instead of filling the row. */
  fit?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };

  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <input
      ref={inputRef}
      defaultValue={initial}
      aria-label={label}
      maxLength={maxLength}
      placeholder={placeholder}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value.trim());
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value.trim())}
      className={
        className
          ? `min-w-0 ${fit ? "field-sizing-content" : "flex-1"} bg-transparent text-ink outline-none ${className}`
          : `sidebar-copy min-w-0 flex-1 bg-transparent font-medium text-ink outline-none ${edge ? "h-5 text-[length:calc(14px+var(--sidebar-delta))] leading-5" : "text-[length:calc(14px+var(--sidebar-delta))]"}`
      }
    />
  );
}
