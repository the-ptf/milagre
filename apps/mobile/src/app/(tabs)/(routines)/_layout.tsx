import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { tabScreenLayout } from "../../../screen-layout";
import { useTheme } from "../../../theme";

export default function RoutinesLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={stackScreenOptions(colors)} screenLayout={tabScreenLayout}>
      <Stack.Screen name="routines" options={{ title: "Routines" }} />
    </Stack>
  );
}
