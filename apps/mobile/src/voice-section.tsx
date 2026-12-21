import { Platform, Text, View } from "react-native";
import { router } from "expo-router";
import { DICTATION_FIX_MODELS, DICTATION_LANGUAGES, speechModelFor } from "@milagre/shared/dictation";
import { DICTATION_ACTION_OPTIONS } from "@milagre/shared/voice-dictation";
import {
  useDictationEnabled,
  useDictationSymbols,
  useDictationAction,
  useDictationFixModel,
  useDictationFixUp,
  useDictationLanguage,
  useDictationModel,
} from "./chat-display-setting";
import { ChoiceCards, DictationPreview } from "./chat-display-choices";
import { ListRow, Toggle, useStyles } from "./ui";
import { SettingPickerCard } from "./setting-picker";
import { radius, space } from "./design-tokens";

export function VoiceSection() {
  const styles = useStyles();
  const [dictation] = useDictationLanguage();
  const speechModel = speechModelFor("phone", useDictationModel()[0]);
  const [dictationAction, setDictationAction] = useDictationAction();
  const [enabled, setEnabled] = useDictationEnabled();
  const [symbols, setSymbols] = useDictationSymbols();
  const [fixUp, setFixUp] = useDictationFixUp();
  const [fixModel, setFixModel] = useDictationFixModel();
  return (
    <View style={{ gap: space.md }}>
      <View style={styles.card}>
        <Toggle title="Enable dictation" selected={enabled} onPress={() => setEnabled(!enabled)} />
      </View>
      <Text style={styles.section}>When dictation finishes</Text>
      <ChoiceCards
        compact
        label="When dictation finishes"
        value={dictationAction}
        onChange={setDictationAction}
        options={DICTATION_ACTION_OPTIONS.map((option) => ({
          value: option.value,
          title: option.label,
          description: option.description,
          preview: <DictationPreview sent={option.value === "send"} />,
        }))}
      />
      <View style={[styles.card, { paddingVertical: 0, marginTop: 8, borderRadius: radius.card }]}>
        <ListRow
          title="Dictation language"
          value={DICTATION_LANGUAGES.find((item) => item.code === dictation)?.name}
          onPress={() => router.push("/dictation-language")}
        />
        <ListRow title="Speech model" value={speechModel.name} onPress={() => router.push("/dictation-model")} />
      </View>
      {Platform.OS === "ios" && Platform.isPad && (
        <View style={styles.card}>
          <ListRow
            title="Keyboard shortcut"
            subtitle="On iPad, press to start and again to stop. Change the keys in Keybindings."
            onPress={() => router.push("/keybindings")}
          />
        </View>
      )}
      <View style={[styles.card, { gap: 4, marginTop: 8 }]}>
        <Toggle title="Spoken symbols" selected={symbols} onPress={() => setSymbols(!symbols)} />
        <Toggle title="Fix names with AI" selected={fixUp} onPress={() => setFixUp(!fixUp)} />
      </View>
      {fixUp && <SettingPickerCard title="Fix-up model" value={fixModel} options={DICTATION_FIX_MODELS} onChange={setFixModel} />}
    </View>
  );
}
