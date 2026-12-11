import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { useTheme } from "../../../theme";

export default function PullRequestsLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={stackScreenOptions(colors)}>
      <Stack.Screen name="pull-requests" options={{ title: "Pull requests", headerLargeTitle: true, headerLargeTitleShadowVisible: false }} />
    </Stack>
  );
}
