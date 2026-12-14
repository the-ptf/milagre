import type { StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";
import { Cancel01Icon } from "./icon-data";
import { LoadingLogo } from "./loading-logo";
import { ErrorNotice, GlassIconButton, useStyles } from "./ui";

export function OpeningChat({ error, retry, loading, style }: { error?: string; retry: () => void; loading: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      accessible={!error}
      accessibilityRole="progressbar"
      accessibilityLabel="Opening Chat…"
      style={[{ alignItems: "center", justifyContent: "center" }, style]}
    >
      {error ? <ErrorNotice message={error} retry={retry} retryTitle="Try again" /> : loading ? <LoadingLogo /> : null}
    </View>
  );
}

export function ClosableOpeningChat({ error, retry, top, onClose }: { error?: string; retry: () => void; top: number; onClose: () => void }) {
  const styles = useStyles();
  return (
    <View style={[styles.screen, { alignItems: "center", justifyContent: "center", padding: 24 }]}>
      <OpeningChat error={error} retry={retry} loading />
      <View style={{ position: "absolute", top, right: 12 }}>
        <GlassIconButton label="Close Chat" systemImage="xmark" icon={Cancel01Icon} onPress={onClose} />
      </View>
    </View>
  );
}
