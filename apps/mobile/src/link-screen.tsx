import { Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { SpinnerRing } from "./icons";
import { ErrorNotice, PageScroll, PillButton, useStyles } from "./ui";

/** What a link or a widget shows while it opens its page, and why when it can't. */
export function LinkScreen({ title, opening, error }: { title: string; opening: string; error: string }) {
  const styles = useStyles();
  return (
    <>
      <Stack.Screen options={{ title }} />
      <PageScroll>
        {error ? (
          <>
            <ErrorNotice message={error} />
            <PillButton title="Open computers" secondary onPress={() => router.replace("/")} />
          </>
        ) : (
          <View style={{ alignItems: "center", gap: 12, paddingTop: 24 }}>
            <SpinnerRing size={24} />
            <Text style={styles.muted}>{opening}</Text>
          </View>
        )}
      </PageScroll>
    </>
  );
}
