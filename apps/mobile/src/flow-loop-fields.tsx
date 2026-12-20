import { Text } from "react-native";
import { RepeatIcon } from "./icon-data";
import { FLOW_LIMITS, flattenSteps, type FlowReadable } from "@milagre/shared/routine-flows";
import type { FlowLoopStep, FlowStep } from "@milagre/shared/model";
import { PullDown, Toggle, useStyles } from "./ui";
import { space } from "./design-tokens";
import { Card, ConditionCard, Label, NumberField, Row, shows } from "./flow-step-parts";

export function LoopFields({
  step,
  steps,
  fields,
  onChange,
}: {
  step: FlowLoopStep;
  steps: FlowStep[];
  fields: FlowReadable[];
  onChange: (next: FlowStep) => void;
}) {
  const styles = useStyles();
  const set = (patch: Partial<FlowLoopStep>) => onChange({ ...step, ...patch });
  const flat = flattenSteps(steps).map((entry) => entry.step);
  const targets = flat.slice(
    0,
    flat.findIndex((item) => item.id === step.id),
  );
  const target = targets.find((item) => item.id === step.to)?.name || step.to || "Choose";
  return (
    <>
      <Label text="Go back" />
      <ConditionCard
        condition={step}
        fields={fields}
        fieldLabel="While"
        onChange={set}
        before={
          <PullDown
            key="to"
            label="Return to"
            title="Return to"
            nativeTrigger={shows(target)}
            sections={[{ items: targets.map((item) => ({ id: item.id, title: item.name || item.id, checked: item.id === step.to })) }]}
            onSelect={(to) => set({ to })}
          >
            <Row icon={RepeatIcon} label="Return to" value={target} />
          </PullDown>
        }
      />
      <Label text="Limit" />
      <Card>
        <Toggle title="No limit" selected={step.max == null} onPress={() => set({ max: step.max == null ? 3 : null })} />
        {step.max == null ? null : (
          <Row icon={RepeatIcon} label="Maximum repeats">
            <NumberField label="Maximum repeats" value={step.max} min={1} max={FLOW_LIMITS.loop} onChange={(max) => set({ max })} />
          </Row>
        )}
      </Card>
      <Text style={[styles.footnote, { paddingHorizontal: space.xs }]}>
        Goes back while the test holds. Each return runs those steps again. Then the flow continues.
      </Text>
    </>
  );
}
