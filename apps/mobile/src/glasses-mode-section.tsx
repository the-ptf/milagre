import { Text, View } from "react-native";
import { router } from "expo-router";
import { speechModelFor } from "@milagre/shared/dictation";
import { useDictationModel } from "./chat-display-setting";
import { space } from "./design-tokens";
import { GlassesHowItWorks } from "./glasses-how-it-works";
import { GLASSES_STANDBY_OPTIONS, glassesStandbyOption, useGlassesMode, useGlassesStandbyLimit } from "./glasses-mode-setting";
import { useGlassesSession } from "./glasses-session";
import { Findable } from "./settings-find";
import { useTheme } from "./theme";
import { Group, ListRow, PullDown, Toggle, useStyles } from "./ui";

export function GlassesModeSection() {
  const styles = useStyles();
  const { colors } = useTheme();
  const [enabled, setEnabled] = useGlassesMode();
  const [standby, setStandby] = useGlassesStandbyLimit();
  const session = useGlassesSession();
  const limit = glassesStandbyOption(standby);
  const speechModel = speechModelFor("phone", useDictationModel()[0]);
  return (
    <View style={{ gap: space.section }}>
      <GlassesHowItWorks />
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Glasses mode" selected={enabled} onPress={() => void setEnabled(!enabled)} />
        <Text style={styles.caption}>
          With Meta glasses paired as a Bluetooth headset, tap the temple to call Angelo. Milagre reads out questions and permission requests, and approvals
          need a spoken confirmation.
        </Text>
        {enabled && (session.error || session.hint) ? (
          <Text accessibilityRole={session.error ? "alert" : undefined} style={[styles.caption, session.error && { color: colors.redInk }]}>
            {session.error || session.hint}
          </Text>
        ) : null}
      </View>
      <Group
        inset={0}
        footer="The microphone stays ready so a tap works with Milagre in the background or your phone locked. iOS shows its orange dot meanwhile. After this long in the background without a call it turns off, until you open Milagre again."
      >
        <Findable title="Turn microphone off after">
          <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: space.lg }}>
            <Text style={[styles.text, { flex: 1 }]}>Turn microphone off after</Text>
            <PullDown
              label="Turn microphone off after"
              title="Turn microphone off after"
              sections={[{ items: GLASSES_STANDBY_OPTIONS.map((option) => ({ id: option.id, title: option.label, checked: option.id === limit.id })) }]}
              nativeTrigger={{ title: limit.label, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth: 160 }}
              onSelect={(id) => setStandby(glassesStandbyOption(id).id)}
            >
              <Text style={styles.text}>{limit.label}</Text>
            </PullDown>
          </View>
        </Findable>
      </Group>
      <Group inset={0}>
        <ListRow title="Speech model" value={speechModel.name} onPress={() => router.push("/dictation-model")} />
        <ListRow title="Angelo's voice and language" onPress={() => router.push("/orchestrator-settings")} />
      </Group>
    </View>
  );
}
