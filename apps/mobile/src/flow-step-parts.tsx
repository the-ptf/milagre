import { Children, useState, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { ArrowRight01Icon, GitBranchIcon, TextIcon } from "./icon-data";
import type { FlowField, FlowIfStep } from "@milagre/shared/model";
import type { FlowReadable } from "@milagre/shared/routine-flows";
import { valueOptions } from "./flow-looks";
import { Icon, type IconData } from "./icons";
import { lineHeight, space, type } from "./design-tokens";
import { Field, PullDown, useStyles } from "./ui";
import { useTheme } from "./theme";

type Condition = Pick<FlowIfStep, "field" | "test" | "value">;

const TESTS: { id: Condition["test"]; title: string }[] = [
  { id: "is", title: "is" },
  { id: "is-not", title: "is not" },
  { id: "contains", title: "contains" },
  { id: "is-set", title: "is set" },
];

export const FIELD_TYPES: { id: FlowField["type"]; title: string }[] = [
  { id: "text", title: "Text" },
  { id: "choice", title: "Choice" },
  { id: "yes-no", title: "Yes or no" },
  { id: "number", title: "Number" },
  { id: "link", title: "Link" },
];

export const fieldTypeName = (kind: FlowField["type"]) => FIELD_TYPES.find((item) => item.id === kind)?.title.toLowerCase() ?? kind;
export const shows = (value: string) => ({ systemImage: "chevron.right", title: value });

export function Label({ text, trailing }: { text: string; trailing?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 4, marginTop: 6, minHeight: 24 }}>
      <Text style={[styles.label, { flex: 1 }]}>{text}</Text>
      {trailing}
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { paddingVertical: 0, gap: 0 }]}>
      {Children.toArray(children)
        .filter(Boolean)
        .map((child, index) => (
          <View key={(child as { key?: string }).key ?? String(index)}>
            {index > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line }} /> : null}
            {child}
          </View>
        ))}
    </View>
  );
}

export function Row({ icon, label, value, children }: { icon: IconData; label: string; value?: string; children?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      accessible={!children}
      accessibilityLabel={children ? undefined : `${label}: ${value ?? ""}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 48, paddingVertical: Platform.OS === "ios" ? space.lg : space.md }}
    >
      <Icon icon={icon} tone="ink" size={20} />
      <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>{label}</Text>
      {children ? (
        <View style={{ flex: 1, alignItems: "flex-end" }}>{children}</View>
      ) : (
        <>
          <Text numberOfLines={1} style={{ flex: 1, textAlign: "right", color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
            {value}
          </Text>
          <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
        </>
      )}
    </View>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
}) {
  const { colors } = useTheme();
  const [text, setText] = useState(String(value));
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value && Number(text) !== value) {
    setShownFor(value);
    setText(String(value));
  }
  return (
    <Field
      bare
      label={label}
      hideLabel
      keyboardType="number-pad"
      value={text}
      onChangeText={(next) => {
        const digits = next.replace(/\D/g, "");
        setText(digits);
        const number = Number(digits);
        if (digits && number >= min && number <= max) {
          setShownFor(number);
          onChange(number);
        }
      }}
      onBlur={() => setText(String(value))}
      style={{ backgroundColor: "transparent", color: colors.ink2, textAlign: "right", paddingHorizontal: 0, minWidth: 80, fontSize: type.subheadline }}
    />
  );
}

export function ConditionCard({
  condition,
  fields,
  fieldLabel = "Field",
  onChange,
  before,
  children,
}: {
  condition: Condition;
  fields: FlowReadable[];
  fieldLabel?: string;
  onChange: (patch: Partial<Condition>) => void;
  before?: ReactNode;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const options = condition.test === "contains" ? [] : valueOptions(fields.find((item) => item.ref === condition.field));
  return (
    <Card>
      {before}
      <PullDown
        label={fieldLabel}
        title={fieldLabel}
        searchable={{ placeholder: "Search fields", emptyLabel: "No earlier step gives a field yet" }}
        nativeTrigger={shows(condition.field || "Choose")}
        sections={[
          {
            items: fields.map((item) => ({
              id: item.ref,
              title: item.ref,
              subtitle: `${item.stepName}, ${fieldTypeName(item.type)}`,
              checked: item.ref === condition.field,
            })),
          },
        ]}
        onSelect={(field) => onChange({ field, value: "" })}
      >
        <Row icon={TextIcon} label={fieldLabel} value={condition.field || "Choose"} />
      </PullDown>
      <PullDown
        label="Test"
        title="Test"
        sections={[{ items: TESTS.map((item) => ({ id: item.id, title: item.title, checked: item.id === condition.test })) }]}
        onSelect={(test) => onChange({ test: test as Condition["test"], value: test === "is-set" ? undefined : (condition.value ?? "") })}
      >
        <Row icon={GitBranchIcon} label="Test" value={TESTS.find((item) => item.id === condition.test)?.title ?? condition.test} />
      </PullDown>
      {condition.test === "is-set" ? null : options.length ? (
        <PullDown
          label="Value"
          title="Value"
          sections={[{ items: options.map((option) => ({ ...option, checked: option.id === condition.value })) }]}
          onSelect={(value) => onChange({ value })}
        >
          <Row icon={TextIcon} label="Value" value={options.find((option) => option.id === condition.value)?.title ?? (condition.value || "Choose")} />
        </PullDown>
      ) : (
        <Row icon={TextIcon} label="Value">
          <Field
            bare
            label="Value"
            hideLabel
            placeholder="large"
            value={condition.value ?? ""}
            onChangeText={(value) => onChange({ value })}
            style={{
              backgroundColor: "transparent",
              color: colors.ink2,
              textAlign: "right",
              paddingHorizontal: 0,
              minWidth: 140,
              fontSize: type.subheadline,
            }}
          />
        </Row>
      )}
      {children}
    </Card>
  );
}
