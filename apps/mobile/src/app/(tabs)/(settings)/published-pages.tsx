import { useState } from "react";
import { Stack, router } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, View } from "react-native";
import { DesignPageShareSheet } from "../../../design-page-share";
import { useSession } from "../../../session";
import { PillButton, useStyles } from "../../../ui";
import { OwnHeader } from "../../../primitives/sheet";

export default function PublishedPagesScreen() {
  const session = useSession();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  usePreventRemove(busy, () => {});
  return (
    <OwnHeader value>
      <Stack.Screen options={{ title: "Published pages", gestureEnabled: !busy, headerBackVisible: !busy }} />
      <View style={{ flex: 1, paddingBottom: insets.bottom }}>
        {session.client ? (
          <DesignPageShareSheet key={session.client.url} client={session.client} inSheet onClose={() => router.back()} onBusyChange={setBusy} />
        ) : (
          <View style={{ padding: 16, gap: 16 }}>
            <Text style={styles.muted}>Connect to a computer to manage its published pages.</Text>
            <PillButton title="Back to Milagre" onPress={() => router.back()} />
          </View>
        )}
      </View>
    </OwnHeader>
  );
}
