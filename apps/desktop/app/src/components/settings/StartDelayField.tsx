import { useState } from "react";
import { START_DELAY_MAX_SECONDS } from "@milagre/shared/orchestrator";
import { FieldGroup } from "../primitives/Field";

/** Whole seconds a briefed task waits before it starts. Enter or blur saves the clamped value, Escape restores the saved one. */
export function StartDelayField({ value, onCommit }: { value: number; onCommit: (seconds: number) => void }) {
  const [text, setText] = useState(String(value));
  const [saved, setSaved] = useState(value);
  if (saved !== value) {
    setSaved(value);
    setText(String(value));
  }
  const commit = () => {
    if (text.trim() === "") return setText(String(value));
    const seconds = Math.min(START_DELAY_MAX_SECONDS, Math.max(0, Math.round(Number(text))));
    setText(String(seconds));
    if (seconds !== value) onCommit(seconds);
  };
  return (
    <div className="w-24 shrink-0">
      <FieldGroup
        size={32}
        inputClassName="text-right tabular-nums"
        aria-label="Seconds before a task starts"
        data-start-delay
        inputMode="numeric"
        value={text}
        onChange={(event) => setText(event.target.value.replace(/[^0-9]/g, ""))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setText(String(value));
          }
        }}
        trailing={<span className="text-ink-3">s</span>}
      />
    </div>
  );
}
