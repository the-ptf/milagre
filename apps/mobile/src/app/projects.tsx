import { View } from "react-native";
import { Redirect, Stack, router } from "expo-router";
import { useSession } from "../session";
import { ProjectNavigation } from "../project-navigation";
import { EmptyState, useStyles } from "../ui";
import { useSplit } from "../split-context";
import { requestNavigation } from "../navigation-commands";

export default function ProjectsScreen() {
  const styles = useStyles();
  const session = useSession();
  const { pinned } = useSplit();
  if (!session.client) return <Redirect href="/" />;
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: !pinned }} />
      {pinned ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <EmptyState title="Pick a Chat" action={{ title: "New Chat", onPress: () => requestNavigation({ kind: "new" }) }}>
            Choose one in the sidebar, or start a new one with ⌘N.
          </EmptyState>
        </View>
      ) : (
        <ProjectNavigation asPage onNavigate={(href, secondary) => (secondary ? router.push(href) : router.replace(href))} />
      )}
    </View>
  );
}
