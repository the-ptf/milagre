import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { useTheme } from "../../../theme";

export default function RoutinesLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={stackScreenOptions(colors)}>
      <Stack.Screen name="routines" options={{ title: "Routines" }} />
    </Stack>
  );
}
