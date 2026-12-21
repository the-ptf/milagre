import { Text, View } from "react-native";
import { space } from "./design-tokens";
import { GlassesHowItWorks } from "./glasses-how-it-works";
import { GLASSES_STANDBY_OPTIONS, useGlassesMode, useGlassesStandbyLimit } from "./glasses-mode-setting";
import { useGlassesSession } from "./glasses-session";
import { SettingPicker } from "./setting-picker";
import { Findable } from "./settings-find";
import { useTheme } from "./theme";
import { Group, Toggle, useStyles } from "./ui";

const STANDBY_CHOICES = GLASSES_STANDBY_OPTIONS.map(({ id, label }) => ({ value: id, label }));

export function GlassesModeSection() {
  const styles = useStyles();
  const { colors } = useTheme();
  const [enabled, setEnabled] = useGlassesMode();
  const [standby, setStandby] = useGlassesStandbyLimit();
  const session = useGlassesSession();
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
            <SettingPicker label="Turn microphone off after" value={standby} options={STANDBY_CHOICES} onChange={setStandby} />
          </View>
        </Findable>
      </Group>
    </View>
  );
}
