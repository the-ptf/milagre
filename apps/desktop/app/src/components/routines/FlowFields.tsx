import type { ReactNode } from "react";
import type { FlowIfStep } from "@milagre/shared/model";
import { FLOW_LIMITS, type FlowReadable } from "@milagre/shared/routine-flows";
import { Select, type SelectOption } from "../primitives/Select";

type Condition = Pick<FlowIfStep, "field" | "test" | "value">;

export const input = "h-8 w-full min-w-0 rounded-control border border-line-strong bg-surface px-2 text-13 text-ink outline-none placeholder:text-ink-3";
const sectionLabel = "text-12 font-medium text-ink-2";

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 border-b border-line py-1 last:border-0">
      <span className="shrink-0 text-13 text-ink-2">{label}</span>
      <span className="flex min-w-0 flex-1 justify-end">{children}</span>
    </div>
  );
}

export function Labeled({ label, trailing, children }: { label: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <span className={sectionLabel}>{label}</span>
        {trailing}
      </div>
      {children}
    </div>
  );
}

export function NumberInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      value={Number.isFinite(value) ? value : ""}
      onChange={(event) => {
        const next = Math.round(Number(event.target.value));
        onChange(Number.isFinite(next) ? Math.max(min, Math.min(max, next)) : min);
      }}
      className={`${input} w-20 text-right tabular-nums`}
    />
  );
}

export function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Labeled label="Name">
      <input
        aria-label="Step name"
        data-flow-step-name
        className={input}
        value={value}
        maxLength={FLOW_LIMITS.name}
        onChange={(event) => onChange(event.target.value)}
      />
    </Labeled>
  );
}

export function ConditionFields({
  condition: step,
  fields,
  fieldLabel = "Field",
  set,
}: {
  condition: Condition;
  fields: FlowReadable[];
  fieldLabel?: string;
  set: (patch: Partial<Condition>) => void;
}) {
  const fieldOptions: SelectOption<string>[] = fields.map((field) => ({ value: field.ref, label: field.label, group: field.stepName }));
  if (step.field && !fields.some((field) => field.ref === step.field)) fieldOptions.unshift({ value: step.field, label: `${step.field} (not readable here)` });
  if (!step.field) fieldOptions.unshift({ value: "", label: "Choose a field", disabled: true });
  const field = fields.find((entry) => entry.ref === step.field);
  const valueChoices: SelectOption<string>[] | null =
    field?.type === "choice" && field.choices?.length
      ? field.choices.map((choice) => ({ value: choice, label: choice }))
      : field?.type === "yes-no"
        ? [
            { value: "true", label: "yes" },
            { value: "false", label: "no" },
          ]
        : null;
  if (valueChoices && step.value && !valueChoices.some((option) => option.value === step.value)) valueChoices.unshift({ value: step.value, label: step.value });
  if (valueChoices && !step.value) valueChoices.unshift({ value: "", label: "Choose a value", disabled: true });
  return (
    <>
      <Row label={fieldLabel}>
        <Select
          label={fieldLabel}
          variant="text"
          value={step.field}
          options={fieldOptions}
          onChange={(next) => set({ field: next, value: "" })}
          width={280}
          searchable={fields.length > 8}
        />
      </Row>
      <Row label="Test">
        <Select<Condition["test"]>
          label="Test"
          variant="text"
          value={step.test}
          options={[
            { value: "is", label: "is" },
            { value: "is-not", label: "is not" },
            { value: "contains", label: "contains" },
            { value: "is-set", label: "is set" },
          ]}
          onChange={(test) => set({ test })}
          width={160}
        />
      </Row>
      {step.test !== "is-set" && (
        <Row label="Value">
          {valueChoices && step.test !== "contains" ? (
            <Select label="Value" variant="text" value={step.value ?? ""} options={valueChoices} onChange={(value) => set({ value })} width={200} />
          ) : (
            <input aria-label="Value" className={`${input} w-48`} value={step.value ?? ""} onChange={(event) => set({ value: event.target.value })} />
          )}
        </Row>
      )}
    </>
  );
}
