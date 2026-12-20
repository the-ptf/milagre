import { FLOW_LIMITS, flattenSteps, type FlowReadable } from "@milagre/shared/routine-flows";
import type { FlowLoopStep, FlowStep } from "@milagre/shared/model";
import { Checkbox } from "../primitives/Checkbox";
import { Select, type SelectOption } from "../primitives/Select";
import { ConditionFields, NameField, NumberInput, Row } from "./FlowFields";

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
  return (
    <>
      <NameField value={step.name} onChange={(name) => set({ name })} />
      <div>
        <Row label="Return to">
          <Select label="Return to" variant="text" value={step.to} options={targetOptions} onChange={(to) => set({ to })} width={240} />
        </Row>
        <ConditionFields condition={step} fields={fields} fieldLabel="While" set={set} />
        <Row label="No limit">
          <Checkbox aria-label="No limit" checked={step.max == null} onCheckedChange={(none) => set({ max: none ? null : 3 })} />
        </Row>
        {step.max != null && (
          <Row label="Maximum repeats">
            <NumberInput label="Maximum repeats" value={step.max} min={1} max={FLOW_LIMITS.loop} onChange={(max) => set({ max })} />
          </Row>
        )}
      </div>
      <p className="text-12 text-ink-3">Goes back while the test holds. Each return runs those steps again. Then the flow continues.</p>
    </>
  );
}
