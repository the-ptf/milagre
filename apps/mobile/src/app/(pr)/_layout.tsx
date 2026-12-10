import type { ReactElement } from "react";
import { Stack, router } from "expo-router";
import { Cancel01Icon } from "../../icon-data";
import { HeaderButton } from "../../ui";
import { stackScreenOptions } from "../../stack-options";
import { useTheme } from "../../theme";
import { SheetRailScreen, useScopedRailOn } from "../../side-rail";

const closeButton = () => <HeaderButton label="Close" icon={Cancel01Icon} onPress={() => router.back()} />;

function prScreenLayout({
  navigation,
  route,
  children,
}: {
  navigation: { getState: () => { index: number }; goBack: () => void };
  route: { name: string };
  children: ReactElement;
}) {
  const nav =
    route.name === "pull-request"
      ? undefined
      : navigation.getState().index > 0
        ? ({ kind: "back", onPress: navigation.goBack } as const)
        : ({ kind: "close", onPress: router.back } as const);
  return <SheetRailScreen nav={nav}>{children}</SheetRailScreen>;
}

export default function PullRequestLayout() {
  const { colors } = useTheme();
  const rail = useScopedRailOn();
  return (
    <Stack
      screenOptions={({ navigation }) => ({
        ...stackScreenOptions(colors),
        // A page opened on its own (from the iPad panel) is the first in the sheet: nothing to go back to, so it closes.
        ...(rail ? { headerBackVisible: false } : !navigation.canGoBack() ? { headerLeft: closeButton } : {}),
      })}
      screenLayout={prScreenLayout}
    >
      <Stack.Screen name="pull-request" options={{ title: "", headerShown: false }} />
      <Stack.Screen name="pr-threads" options={{ title: "Comments" }} />
      <Stack.Screen name="pr-diff" options={{ title: "" }} />
      <Stack.Screen name="pr-review" options={{ title: "Review" }} />
      <Stack.Screen name="pr-labels" options={{ title: "Labels" }} />
      <Stack.Screen name="pr-reviewers" options={{ title: "Reviewers" }} />
    </Stack>
  );
}
