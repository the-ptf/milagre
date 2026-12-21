import { Text, View } from "react-native";
import { Findable } from "./settings-find";
import { PullDown, useStyles } from "./ui";

type PickerProps<Value extends string> = {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  maxWidth?: number;
  disabled?: boolean;
};

/** A setting's value, which opens a native menu of its choices. */
export function SettingPicker<Value extends string>({ label, value, options, onChange, maxWidth = 160, disabled }: PickerProps<Value>) {
  const styles = useStyles();
  const current = options.find((option) => option.value === value)?.label ?? value;
  return (
    <PullDown
      label={label}
      title={label}
      sections={[{ items: options.map((option) => ({ id: option.value, title: option.label, checked: option.value === value })) }]}
      nativeTrigger={{ title: current, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth, disabled }}
      onSelect={(id) => {
        const picked = options.find((option) => option.value === id);
        if (picked && id !== value) onChange(picked.value);
      }}
    >
      <Text style={styles.text}>{current}</Text>
    </PullDown>
  );
}

/** A card with one setting: its title, and its value as a picker. */
export function SettingPickerCard<Value extends string>({
  title,
  label = title,
  maxWidth = 180,
  ...picker
}: Omit<PickerProps<Value>, "label"> & { title: string; label?: string }) {
  const styles = useStyles();
  return (
    <Findable title={title}>
      <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
        <Text style={[styles.text, { flex: 1 }]}>{title}</Text>
        <SettingPicker label={label} maxWidth={maxWidth} {...picker} />
      </View>
    </Findable>
  );
}
