import { Platform, Text, View } from "react-native";
import { Toggle, useStyles } from "./ui";
import { useGlassesMode } from "./glasses-mode-setting";
import { useGlassesSession } from "./glasses-session";
import { space } from "./design-tokens";
import { Findable } from "./settings-find";
import { useTheme } from "./theme";

export function GlassesModeSection() {
  const styles = useStyles();
  const { colors } = useTheme();
  const [enabled, setEnabled] = useGlassesMode();
  const session = useGlassesSession();
  if (Platform.OS !== "ios") return null;
  const busy = session.busy;
  return (
    <Findable title="Glasses mode">
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Glasses mode" selected={enabled} disabled={busy} onPress={() => void setEnabled(!enabled)} />
        <Text style={styles.caption}>
          With Meta glasses paired as a Bluetooth headset, tap the temple to talk. Milagre reads out questions and permission requests, and approvals need a
          spoken confirmation.
        </Text>
        {enabled && session.hint ? (
          <Text accessibilityRole={session.error ? "alert" : undefined} style={[styles.caption, session.error && { color: colors.redInk }]}>
            {session.error ?? session.hint}
          </Text>
        ) : null}
      </View>
    </Findable>
  );
}
