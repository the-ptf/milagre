import { Text } from "react-native";
import { RepeatIcon, TextIcon } from "./icon-data";
import { flattenSteps, type FlowReadable } from "@milagre/shared/routine-flows";
import type { FlowLoopStep, FlowStep } from "@milagre/shared/model";
import { valueOptions } from "./flow-looks";
import { Field, PullDown, useStyles } from "./ui";
import { Card, FormRow, shows } from "./routine-form-parts";

const TESTS: { id: FlowLoopStep["test"]; title: string }[] = [
  { id: "is", title: "is" },
  { id: "is-not", title: "is not" },
  { id: "contains", title: "contains" },
  { id: "is-set", title: "is set" },
];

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
  const field = fields.find((item) => item.ref === step.field);
  const options = valueOptions(field);
  const unlimited = step.max == null;
  return (
    <>
      <Card>
        <PullDown
          label="Return to"
          title="Return to"
          sections={[{ items: targets.map((item) => ({ id: item.id, title: item.name || item.id, checked: item.id === step.to })) }]}
          onSelect={(to) => set({ to })}
        >
          <FormRow icon={RepeatIcon} label="Return to" value={targets.find((item) => item.id === step.to)?.name || step.to || "Choose"} />
        </PullDown>
        <PullDown
          label="While"
          title="Field"
          searchable={{ placeholder: "Search fields", emptyLabel: "No earlier step gives a field yet" }}
          nativeTrigger={shows(step.field || "Choose")}
          sections={[{ items: fields.map((item) => ({ id: item.ref, title: item.ref, subtitle: item.stepName, checked: item.ref === step.field })) }]}
          onSelect={(ref) => set({ field: ref, value: "" })}
        >
          <FormRow icon={TextIcon} label="While" value={step.field || "Choose"} />
        </PullDown>
        <PullDown
          label="Test"
          title="Test"
          sections={[{ items: TESTS.map((item) => ({ id: item.id, title: item.title, checked: item.id === step.test })) }]}
          onSelect={(test) => set({ test: test as FlowLoopStep["test"] })}
        >
          <FormRow icon={TextIcon} label="Test" value={TESTS.find((item) => item.id === step.test)?.title ?? step.test} />
        </PullDown>
        {step.test === "is-set" ? null : options.length && step.test !== "contains" ? (
          <PullDown
            label="Value"
            title="Value"
            sections={[{ items: options.map((option) => ({ ...option, checked: option.id === step.value })) }]}
            onSelect={(value) => set({ value })}
          >
            <FormRow icon={TextIcon} label="Value" value={options.find((option) => option.id === step.value)?.title ?? (step.value || "Choose")} />
          </PullDown>
        ) : (
          <FormRow icon={TextIcon} label="Value">
            <Field label="Value" hideLabel placeholder="Value" value={step.value ?? ""} onChangeText={(value) => set({ value })} />
          </FormRow>
        )}
        <FormRow icon={RepeatIcon} label="Limit" value={unlimited ? "No limit" : String(step.max)}>
          <Text style={styles.footnote} onPress={() => set({ max: unlimited ? 3 : null })}>
            {unlimited ? "Set a limit" : "No limit"}
          </Text>
        </FormRow>
        {unlimited ? null : (
          <FormRow icon={RepeatIcon} label="Times">
            <Field
              label="Maximum repeats"
              hideLabel
              inputMode="numeric"
              value={String(step.max)}
              onChangeText={(text) => {
                const max = Number(text);
                if (Number.isInteger(max) && max >= 1) set({ max });
              }}
            />
          </FormRow>
        )}
      </Card>
    </>
  );
}
