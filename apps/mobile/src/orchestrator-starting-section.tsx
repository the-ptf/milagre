import { useState } from "react";
import { Text, View } from "react-native";
import { START_DELAY_MAX_SECONDS, TASK_OUTCOMES, TASK_PERMISSION_MODES, normalizeTaskOutcome, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { lineHeight, space, type } from "./design-tokens";
import { MenuRow } from "./orchestrator-section";
import { Findable } from "./settings-find";
import { Group } from "./settings-list";
import { useTheme } from "./theme";
import { Field, Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

function DelaySeconds({ seconds, onChange }: { seconds: number; onChange: (seconds: number) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [text, setText] = useState(String(seconds));
  const [saved, setSaved] = useState(seconds);
  if (saved !== seconds) {
    setSaved(seconds);
    setText(String(seconds));
  }
  const commit = () => {
    if (!text.trim()) return setText(String(seconds));
    const next = Math.min(START_DELAY_MAX_SECONDS, Math.max(0, Math.round(Number(text))));
    setText(String(next));
    if (next !== seconds) onChange(next);
  };
  return (
    <Findable title="Wait before starting">
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md }}>
        <View style={{ flex: 1, gap: space.xxs }}>
          <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>Wait before starting</Text>
          <Text style={styles.caption}>Seconds to read the brief and Start now or Cancel; 0 starts at once.</Text>
        </View>
        <Field
          label="Seconds before a task starts"
          hideLabel
          keyboardType="number-pad"
          returnKeyType="done"
          value={text}
          onChangeText={(value) => setText(value.replace(/[^0-9]/g, ""))}
          onEndEditing={commit}
          onSubmitEditing={commit}
          selectTextOnFocus
          trailing={<Text style={{ color: colors.ink3, fontSize: type.subheadline }}>s</Text>}
          containerStyle={{ width: 84 }}
          style={{ textAlign: "right", fontVariant: ["tabular-nums"] }}
        />
      </View>
    </Findable>
  );
}

/** Whether a briefed task starts on its own and, when it does, how many seconds it waits first. */
function StartDelayRow({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  return (
    <>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Start tasks on their own" selected={settings.autoStart} onPress={() => save({ autoStart: !settings.autoStart })} />
        <Text style={styles.caption}>Off, every task waits after its brief until you tap Start now or Cancel.</Text>
      </View>
      {settings.autoStart ? <DelaySeconds seconds={settings.startDelaySeconds} onChange={(startDelaySeconds) => save({ startDelaySeconds })} /> : null}
    </>
  );
}

export function StartingSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  return (
    <Group inset={0} footer="Outcome and permission mode apply to new tasks.">
      <StartDelayRow settings={settings} save={save} />
      <MenuRow
        title="Required outcome"
        subtitle={TASK_OUTCOMES.find((option) => option.value === settings.outcome)?.description}
        value={TASK_OUTCOMES.find((option) => option.value === settings.outcome)?.label ?? "PR created"}
        sections={[{ items: TASK_OUTCOMES.map((option) => ({ id: option.value, title: option.label, checked: option.value === settings.outcome })) }]}
        onSelect={(value) => save({ outcome: normalizeTaskOutcome(value) })}
      />
      <MenuRow
        title="Permission mode"
        subtitle={TASK_PERMISSION_MODES.find((option) => option.value === settings.permissionMode)?.description}
        value={TASK_PERMISSION_MODES.find((option) => option.value === settings.permissionMode)?.label ?? "Same as new Chats"}
        sections={[
          {
            items: TASK_PERMISSION_MODES.map((option) => ({
              id: option.value,
              title: option.label,
              checked: option.value === settings.permissionMode,
            })),
          },
        ]}
        onSelect={(value) => {
          const option = TASK_PERMISSION_MODES.find((entry) => entry.value === value);
          if (option) save({ permissionMode: option.value });
        }}
      />
    </Group>
  );
}
