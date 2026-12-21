import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { tabScreenLayout } from "../../../screen-layout";
import { useTheme } from "../../../theme";
import { FirstVisit } from "../../../first-visit";

export default function PullRequestsLayout() {
  const { colors } = useTheme();
  return (
    <FirstVisit>
      <Stack screenOptions={stackScreenOptions(colors)} screenLayout={tabScreenLayout}>
        <Stack.Screen name="pull-requests" options={{ title: "Pull requests", headerLargeTitle: true, headerLargeTitleShadowVisible: false }} />
      </Stack>
    </FirstVisit>
  );
}
