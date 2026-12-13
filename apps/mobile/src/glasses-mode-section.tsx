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
    <Findable title="Modo óculos">
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Modo óculos" selected={enabled} disabled={busy} onPress={() => void setEnabled(!enabled)} />
        <Text style={styles.caption}>
          Com óculos Meta pareados como fone Bluetooth, toque na haste para falar. O Milagre anuncia perguntas e pedidos de permissão; aprovações pedem
          confirmação falada.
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
