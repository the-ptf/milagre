import { Platform, Text, View } from "react-native";
import { router } from "expo-router";
import { DICTATION_FIX_MODELS, DICTATION_LANGUAGES, speechModelFor, type DictationFixModel } from "@milagre/shared/dictation";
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
import { ListRow, PullDown, Toggle, useStyles } from "./ui";
import { Findable } from "./settings-find";
import { useGlassesMode } from "./glasses-mode-setting";
import { radius, space } from "./design-tokens";

export function VoiceSection() {
  const styles = useStyles();
  const [dictation] = useDictationLanguage();
  const speechModel = speechModelFor("phone", useDictationModel()[0]);
  const [dictationAction, setDictationAction] = useDictationAction();
  const [enabled, setEnabled] = useDictationEnabled();
  const [glasses] = useGlassesMode();
  const [symbols, setSymbols] = useDictationSymbols();
  const [fixUp, setFixUp] = useDictationFixUp();
  const [fixModel, setFixModel] = useDictationFixModel();
  const fixModelLabel = DICTATION_FIX_MODELS.find((model) => model.value === fixModel)?.label ?? fixModel;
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
        {Platform.OS === "ios" && <ListRow title="Meta glasses" value={glasses ? "On" : "Off"} onPress={() => router.push("/meta-glasses")} />}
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
      {fixUp && (
        <Findable title="Fix-up model">
          <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
            <Text style={[styles.text, { flex: 1 }]}>Fix-up model</Text>
            <PullDown
              label="Fix-up model"
              title="Fix-up model"
              sections={[{ items: DICTATION_FIX_MODELS.map((model) => ({ id: model.value, title: model.label, checked: model.value === fixModel })) }]}
              nativeTrigger={{ title: fixModelLabel, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth: 180 }}
              onSelect={(value) => {
                if (DICTATION_FIX_MODELS.some((model) => model.value === value)) setFixModel(value as DictationFixModel);
              }}
            >
              <Text style={styles.text}>{fixModelLabel}</Text>
            </PullDown>
          </View>
        </Findable>
      )}
    </View>
  );
}
