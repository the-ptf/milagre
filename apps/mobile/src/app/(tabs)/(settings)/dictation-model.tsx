import { Stack } from "expo-router";
import { ActionSheetIOS, Alert, Platform, Pressable, Text, View } from "react-native";
import { Cancel01Icon, MoreHorizontalIcon, Tick02Icon } from "../../../icon-data";
import type { SpeechModel } from "@milagre/shared/dictation";
import { useDictationModel } from "../../../chat-display-setting";
import { lineHeight, radius, space, type } from "../../../design-tokens";
import { Icon } from "../../../icons";
import { useTheme } from "../../../theme";
import { PillButton, pressStyle, tap, useStyles } from "../../../ui";
import { SettingsScroll } from "../../../settings-find";
import { ProgressRing } from "../../../primitives/progress-ring";
import { cancelSpeechModel, deleteSpeechModel, fetchSpeechModel, megabytes, PHONE_MODELS, useSpeechModels, type SpeechModelState } from "../../../voice-models";

function get(model: SpeechModel) {
  fetchSpeechModel(model.id).catch((error: unknown) => {
    if (error instanceof Error && error.name !== "AbortError") Alert.alert(`Couldn't download ${model.name}`, error.message);
  });
}

function detail(model: SpeechModel, state: SpeechModelState | undefined, selected: boolean) {
  if (state?.received != null) return `${model.purpose} · ${megabytes(state.received)} of ${megabytes(model.size)} MB`;
  if (state?.ready) return `${model.purpose} · ${megabytes(model.size)} MB · Downloaded`;
  return `${model.purpose} · ${megabytes(model.size)} MB${selected ? " · Downloads on your next take" : ""}`;
}

function Dots({ label, value }: { label: string; value: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{label}</Text>
      <View style={{ flexDirection: "row", gap: space.xs }}>
        {[1, 2, 3].map((dot) => (
          <View key={dot} style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: dot <= value ? colors.ink2 : colors.lineStrong }} />
        ))}
      </View>
    </View>
  );
}

function confirmDelete(model: SpeechModel) {
  const title = `Delete download · ${megabytes(model.size)} MB`;
  const remove = () => void deleteSpeechModel(model.id);
  if (Platform.OS === "ios")
    ActionSheetIOS.showActionSheetWithOptions({ title: model.name, options: [title, "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 1 }, (index) => {
      if (index === 0) remove();
    });
  else
    Alert.alert(model.name, undefined, [
      { text: "Cancel", style: "cancel" },
      { text: title, style: "destructive", onPress: remove },
    ]);
}

function ModelRow({ model, state, selected, onPick }: { model: SpeechModel; state: SpeechModelState | undefined; selected: boolean; onPick: () => void }) {
  const { colors } = useTheme();
  const downloading = state?.received != null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 78, paddingLeft: 16, paddingRight: 8 }}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={`${model.name}, ${detail(model, state, selected)}`}
        onPress={() => {
          tap();
          onPick();
        }}
        style={({ pressed }) => [{ flex: 1, paddingVertical: space.lg, gap: space.xxs }, pressStyle({ pressed, kind: "row" })]}
      >
        <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: selected ? "600" : "500" }}>{model.name}</Text>
        <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}>
          {detail(model, state, selected)}
        </Text>
        <View style={{ flexDirection: "row", gap: 16, marginTop: 4 }}>
          <Dots label="Accuracy" value={model.accuracy} />
          <Dots label="Speed" value={model.speed} />
        </View>
      </Pressable>
      {downloading ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Cancel the ${model.name} download`}
          onPress={() => cancelSpeechModel(model.id)}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <ProgressRing size={28} stroke={2.5} progress={(state.received ?? 0) / model.size}>
            <Icon icon={Cancel01Icon} size={12} tone="ink" />
          </ProgressRing>
        </Pressable>
      ) : state?.ready ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`More for ${model.name}`}
          onPress={() => confirmDelete(model)}
          style={({ pressed }) => [{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }, pressStyle({ pressed })]}
        >
          <Icon icon={MoreHorizontalIcon} size={20} tone="ink2" />
        </Pressable>
      ) : (
        <PillButton
          title="Get"
          size="small"
          variant="tinted"
          accessibilityLabel={`Download ${model.name}, ${megabytes(model.size)} MB`}
          onPress={() => get(model)}
        />
      )}
      <View style={{ width: 28, alignItems: "center" }}>{selected ? <Icon icon={Tick02Icon} tone="ink" size={20} /> : null}</View>
    </View>
  );
}

export default function DictationModelScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const [selected, setSelected] = useDictationModel();
  const states = useSpeechModels();
  return (
    <>
      <Stack.Screen options={{ title: "Speech model" }} />
      <SettingsScroll>
        <Text style={styles.muted}>
          {Platform.OS === "ios"
            ? "These models transcribe on this iPhone when Dictation language is Automatic. A picked language uses Apple's built-in recognizer, no download."
            : "These models transcribe on this phone, so your voice never leaves it. Picking a model downloads it once."}
        </Text>
        <View style={[styles.card, { padding: 0, gap: 0, borderRadius: radius.card }]} accessibilityRole="radiogroup">
          {PHONE_MODELS.map((model, index) => (
            <View key={model.id}>
              {index > 0 ? <View style={[styles.separator, { marginLeft: 16 }]} /> : null}
              <ModelRow
                model={model}
                state={states[model.id]}
                selected={model.id === selected}
                onPick={() => {
                  setSelected(model.id);
                  get(model);
                }}
              />
            </View>
          ))}
        </View>
        <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, marginHorizontal: space.xl }}>
          English-only models always listen for English.
        </Text>
      </SettingsScroll>
    </>
  );
}
