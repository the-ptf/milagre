import { useState } from "react";
import { Text, View } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { REALTIME_COPY, REALTIME_KEY_SECRET, REALTIME_MODELS, realtimeKeyInput, realtimeKeyStatus } from "@milagre/shared/orchestrator-voice";
import { MenuRow } from "./orchestrator-section";
import { SecretValueField } from "./secret-fields";
import { Row } from "./settings-list";
import { InlineError, PillButton, useStyles } from "./ui";
import { useSecrets } from "./use-secrets";

/**
 * The Realtime voice rows of Settings › Angelo › Voice calls: the switch, then the model and the OpenAI key. The key is
 * written to the computer's secrets from here and never read back.
 */
export function realtimeVoiceRows({ settings, save }: { settings: OrchestratorSettings; save: (patch: Partial<OrchestratorSettings>) => void }) {
  const on = settings.realtimeVoice;
  const rows = [
    <Row
      key="realtime"
      title="Realtime voice"
      subtitle={REALTIME_COPY.description}
      subtitleLines={3}
      chevron={false}
      toggle={{ value: on, onChange: () => save({ realtimeVoice: !on }), label: "Realtime voice" }}
    />,
  ];
  if (!on) return rows;
  const model = REALTIME_MODELS.find((entry) => entry.id === settings.realtimeModel) ?? REALTIME_MODELS[0];
  return [
    ...rows,
    <MenuRow
      key="realtime-model"
      title={REALTIME_COPY.model}
      value={model?.name ?? ""}
      sections={[
        { items: REALTIME_MODELS.map((entry) => ({ id: entry.id, title: entry.name, subtitle: entry.description, checked: entry.id === model?.id })) },
      ]}
      onSelect={(id) => save({ realtimeModel: id })}
    />,
    <RealtimeKey key="realtime-key" />,
  ];
}

function RealtimeKey() {
  const styles = useStyles();
  const secrets = useSecrets();
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const list = secrets.loaded?.secrets ?? [];
  const existing = list.find((secret) => secret.name === REALTIME_KEY_SECRET);
  const saveKey = async () => {
    if (!value.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      await secrets.set(realtimeKeyInput(value, existing));
      setValue("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };
  return (
    <View style={{ gap: 12, paddingVertical: 12 }}>
      <SecretValueField
        label={REALTIME_COPY.key}
        placeholder={REALTIME_COPY.keyPlaceholder}
        value={value}
        onChangeText={setValue}
        disabled={saving}
        onSubmitEditing={() => void saveKey()}
      />
      <Text style={styles.caption}>{`${realtimeKeyStatus(list)}. ${REALTIME_COPY.keyDescription}.`}</Text>
      <PillButton
        title={REALTIME_COPY.save}
        secondary
        disabled={!value.trim() || saving}
        loading={saving}
        onPress={() => void saveKey()}
        style={{ alignSelf: "flex-start" }}
      />
      {error || secrets.error ? <InlineError message={error || secrets.error} /> : null}
    </View>
  );
}
