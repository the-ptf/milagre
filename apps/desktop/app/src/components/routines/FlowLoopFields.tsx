import type { ReactNode } from "react";
import { flattenSteps, type FlowReadable } from "@milagre/shared/routine-flows";
import type { FlowLoopStep, FlowStep } from "@milagre/shared/model";
import { Select, type SelectOption } from "../primitives/Select";

const input = "h-8 w-full min-w-0 rounded-control border border-line-strong bg-surface px-2 text-13 text-ink outline-none placeholder:text-ink-3";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 border-b border-line py-1 last:border-0">
      <span className="shrink-0 text-13 text-ink-2">{label}</span>
      <span className="flex min-w-0 flex-1 justify-end">{children}</span>
    </div>
  );
}

function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="block space-y-1">
      <span className="text-12 font-medium text-ink-2">Name</span>
      <input aria-label="Step name" className={input} maxLength={60} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export function LoopFields({
  step,
  steps,
  fields,
  set,
}: {
  step: FlowLoopStep;
  steps: FlowStep[];
  fields: FlowReadable[];
  set: (patch: Partial<FlowLoopStep>) => void;
}) {
  const flat = flattenSteps(steps).map((entry) => entry.step);
  const targets = flat.slice(
    0,
    flat.findIndex((item) => item.id === step.id),
  );
  const targetOptions: SelectOption<string>[] = targets.map((item) => ({ value: item.id, label: item.name || item.id }));
  if (!step.to) targetOptions.unshift({ value: "", label: "Choose a step", disabled: true });
  else if (!targets.some((item) => item.id === step.to)) targetOptions.unshift({ value: step.to, label: `${step.to} (not before this step)` });
  const fieldOptions: SelectOption<string>[] = fields.map((field) => ({ value: field.ref, label: field.label, group: field.stepName }));
  if (step.field && !fields.some((field) => field.ref === step.field)) fieldOptions.unshift({ value: step.field, label: step.field });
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
  const unlimited = step.max == null;
  return (
    <>
      <NameField value={step.name} onChange={(name) => set({ name })} />
      <Row label="Return to">
        <Select label="Return to" variant="text" value={step.to} options={targetOptions} onChange={(to) => set({ to })} width={240} />
      </Row>
      <Row label="While">
        <Select label="Field" variant="text" value={step.field} options={fieldOptions} onChange={(next) => set({ field: next, value: "" })} width={220} />
      </Row>
      <Row label="Test">
        <Select<FlowLoopStep["test"]>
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
          width={140}
        />
      </Row>
      {step.test !== "is-set" && (
        <Row label="Value">
          {valueChoices && step.test !== "contains" ? (
            <Select label="Value" variant="text" value={step.value ?? ""} options={valueChoices} onChange={(value) => set({ value })} width={200} />
          ) : (
            <input aria-label="Value" className={`${input} w-40`} value={step.value ?? ""} onChange={(event) => set({ value: event.target.value })} />
          )}
        </Row>
      )}
      <Row label="Limit">
        <span className="flex items-center gap-2">
          <input
            aria-label="Maximum repeats"
            className={`${input} w-16`}
            inputMode="numeric"
            disabled={unlimited}
            value={unlimited ? "" : String(step.max)}
            placeholder="3"
            onChange={(event) => {
              const max = Number(event.target.value);
              if (Number.isInteger(max) && max >= 1) set({ max });
            }}
          />
          <label className="flex items-center gap-1.5 text-13 text-ink-2">
            <input aria-label="No repeat limit" type="checkbox" checked={unlimited} onChange={(event) => set({ max: event.target.checked ? null : 3 })} />
            No limit
          </label>
        </span>
      </Row>
      <p className="text-12 text-ink-3">Goes back while the test holds. Each return runs those steps again. Then the flow continues.</p>
    </>
  );
}
