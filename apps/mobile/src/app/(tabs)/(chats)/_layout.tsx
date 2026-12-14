import { Stack } from "expo-router";
import { ALL_CHATS_LABEL } from "@milagre/shared/chats-home";
import { stackScreenOptions } from "../../../stack-options";
import { tabScreenLayout } from "../../../screen-layout";
import { useTheme } from "../../../theme";

export default function ChatsLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={stackScreenOptions(colors)} screenLayout={tabScreenLayout}>
      <Stack.Screen name="projects" options={{ title: ALL_CHATS_LABEL, headerLargeTitle: true, headerLargeTitleShadowVisible: false }} />
    </Stack>
  );
}
