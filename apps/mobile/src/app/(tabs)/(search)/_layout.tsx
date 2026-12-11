import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { useTheme } from "../../../theme";

export default function SearchLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={stackScreenOptions(colors)}>
      <Stack.Screen name="search" options={{ title: "Search" }} />
    </Stack>
  );
}
