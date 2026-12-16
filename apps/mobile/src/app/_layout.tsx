import { OutboxService } from "../outbox";
import { ProviderUpdatesProvider } from "../provider-update-notice";
import { useState } from "react";
import { Platform } from "react-native";
import { Stack, router } from "expo-router";
import { ThemeProvider, DarkTheme, DefaultTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SessionProvider, useSession } from "../session";
import { ActivityProvider } from "../live-activity";
import { WidgetsProvider } from "../widgets";
import { GlassesModeProvider } from "../glasses-session";
import { PushProvider } from "../push";
import { StartupSplash } from "../startup-splash";
import { useTheme } from "../theme";
import { UpdateShell } from "../update-sheet";
import { stackScreenOptions } from "../stack-options";
import { SidePanelsHost, SidePanelsProvider } from "../side-panels";
import { TAB_SWITCH } from "../workspace-tabs-kinds";
import { setConfirmPresenter } from "../confirm-store";
import { setChoicePresenter } from "../choice-store";
import { setPromptPresenter } from "../text-prompt";
import { setChatPageDisk } from "../chat-pages";
import { chatPageDisk } from "../chat-page-disk";
import { setLinkPresenter } from "../link-chat-store";
import { SplitProvider } from "../split-context";
import { HardwareShortcuts, SplitShell } from "../split-layout";
import { FrameShell } from "../safe-frame";
import { rootScreenLayout } from "../screen-layout";
import { SHEET_CORNER_ANDROID } from "../android-sheet-frame";
import { popoverPresentation, usePopover } from "../popover-frame";
import { FleetRequests } from "../fleet-requests";
import { notePointerDown } from "../primitives/hover";

setConfirmPresenter(() => router.push("/confirm-sheet"));
setChoicePresenter((presentation) => router.push({ pathname: "/choice-sheet", params: presentation ? { presentation } : {} }));
setPromptPresenter(() => router.push("/prompt-sheet"));
setChatPageDisk(chatPageDisk);
setLinkPresenter(() => router.push("/link-chat"));

export const unstable_settings = { anchor: "index" };

export default function Layout() {
  const { colors: palette, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const popover = usePopover();
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: palette.accent, background: palette.page, card: palette.page, text: palette.ink, border: palette.line },
  };
  const sheet = {
    presentation: "formSheet",
    sheetGrabberVisible: true,
    headerShown: false,
    contentStyle: { backgroundColor: palette.page },
    ...(Platform.OS === "android"
      ? {
          sheetCornerRadius: SHEET_CORNER_ANDROID,
          contentStyle: {
            backgroundColor: palette.page,
            borderTopLeftRadius: SHEET_CORNER_ANDROID,
            borderTopRightRadius: SHEET_CORNER_ANDROID,
            overflow: "hidden" as const,
          },
        }
      : {}),
  } as const;
  const systemCorner = Platform.OS === "ios" ? { sheetCornerRadius: undefined } : {};
  // Android: react-native-screens 4.30 learns the status bar height only from a later insets change, so a full-height
  // reach the top and keep their content below the status bar themselves: a page with a native header (Settings, the
  const fullStackSheet = {
    ...sheet,
    sheetAllowedDetents: [1],
    ...(Platform.OS === "android" ? { sheetShouldOverflowTopInset: true } : {}),
  };
  const fullSheet = {
    ...fullStackSheet,
    ...(Platform.OS === "android" ? { contentStyle: { backgroundColor: palette.page, paddingTop: insets.top } } : {}),
  };
  const titled = { headerShown: true, headerBackVisible: false } as const;
  return (
    <GestureHandlerRootView style={{ flex: 1 }} onPointerDownCapture={notePointerDown}>
      <KeyboardProvider>
        <SessionProvider>
          <OutboxService />
          <PushProvider>
            <GlassesModeProvider>
              <ActivityProvider>
                <WidgetsProvider>
                  <SidePanelsProvider>
                    <SplitProvider>
                      <ThemeProvider value={theme}>
                        {/* oxlint-disable-next-line react/style-prop-object -- React Native style object; the rule targets web DOM styles */}
                        <StatusBar style="auto" />
                        <UpdateShell>
                          <ProviderUpdatesProvider>
                            <FrameShell>
                              <SplitShell>
                                <Stack screenOptions={stackScreenOptions(palette)} screenLayout={rootScreenLayout}>
                                  <Stack.Screen name="index" options={{ title: "Computers" }} />
                                  <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                                  <Stack.Screen name="computer-updates" options={{ ...sheet, sheetAllowedDetents: [0.6, 1] }} />
                                  <Stack.Screen name="confirm-sheet" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="prompt-sheet" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="orchestrator-hint" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  {/* Native search needs the header visible at presentation: enabling it later remounts the sheet. */}
                                  <Stack.Screen
                                    name="choice-sheet"
                                    options={({ route }) => ({
                                      ...sheet,
                                      ...titled,
                                      sheetAllowedDetents: [0.75, 1],
                                      sheetInitialDetentIndex: 1,
                                      ...(Platform.OS === "android" ? { sheetAllowedDetents: "fitToContents" as const, sheetInitialDetentIndex: 0 } : {}),
                                      ...(Platform.OS !== "android" && (route.params as { presentation?: string } | undefined)?.presentation === "compact"
                                        ? {
                                            headerTransparent: false,
                                            headerStyle: { backgroundColor: palette.page },
                                            sheetAllowedDetents: [0.5, 1],
                                            ...systemCorner,
                                          }
                                        : {}),
                                    })}
                                  />
                                  <Stack.Screen name="chime-sheet" options={{ ...sheet, ...titled, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="add-computer" options={{ ...sheet, ...titled, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="fleet-computer" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="fleet-invite" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen
                                    name="fleet-join"
                                    options={{
                                      presentation: "fullScreenModal",
                                      headerShown: false,
                                      gestureEnabled: false,
                                      contentStyle: { backgroundColor: palette.page },
                                    }}
                                  />
                                  <Stack.Screen name="pair" options={{ title: "Pairing" }} />
                                  <Stack.Screen name="design-library" options={{ title: "Designs" }} />
                                  <Stack.Screen name="orchestrator" options={{ title: "Angelo" }} />
                                  <Stack.Screen name="call-angelo" options={{ title: "Angelo", animation: "none" }} />
                                  <Stack.Screen name="orchestrator-profile" options={{ title: "" }} />
                                  <Stack.Screen name="orchestrator-board" options={{ title: "Board" }} />
                                  <Stack.Screen name="orchestrator-today" options={{ title: "Today" }} />
                                  <Stack.Screen
                                    name="orchestrator-tasks"
                                    options={{ ...sheet, ...titled, sheetAllowedDetents: [0.86, 1], sheetInitialDetentIndex: 0 }}
                                  />
                                  <Stack.Screen name="orchestrator-task" options={{ ...sheet, sheetAllowedDetents: [0.7, 1], sheetInitialDetentIndex: 0 }} />
                                  <Stack.Screen
                                    name="orchestrator-waiting"
                                    options={{ ...sheet, ...titled, sheetAllowedDetents: [0.7, 1], sheetInitialDetentIndex: 0 }}
                                  />
                                  <Stack.Screen name="routine" options={{ title: "Routine" }} />
                                  <Stack.Screen
                                    name="routine-form"
                                    options={{
                                      ...sheet,
                                      ...titled,
                                      headerTransparent: false,
                                      headerStyle: { backgroundColor: palette.page },
                                      sheetAllowedDetents: "fitToContents",
                                      ...systemCorner,
                                    }}
                                  />
                                  <Stack.Screen name="flow-run" options={{ title: "Run" }} />
                                  <Stack.Screen name="flow-step" options={{ ...fullSheet, ...titled }} />
                                  <Stack.Screen name="flow-add-step" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="flow-publish" options={{ ...sheet, sheetAllowedDetents: "fitToContents" }} />
                                  <Stack.Screen name="link-projects" options={{ ...fullSheet, ...titled }} />
                                  <Stack.Screen name="link-chat" options={{ ...fullSheet, ...titled }} />
                                  <Stack.Screen
                                    name="choose-projects"
                                    options={{ ...sheet, ...titled, sheetAllowedDetents: [0.6, 1], sheetInitialDetentIndex: 0 }}
                                  />
                                  <Stack.Screen
                                    name="chat"
                                    options={({ route }) => ({
                                      title: "Chat",
                                      // The Chat clears its own header (topClear) and fades the transcript under it, on Android too.
                                      headerTransparent: true,
                                      headerStyle: { backgroundColor: "transparent" },
                                      ...((route.params as { via?: string } | undefined)?.via === TAB_SWITCH ? { animation: "none" as const } : {}),
                                    })}
                                  />
                                  <Stack.Screen
                                    name="context-sheet"
                                    options={popover ? popoverPresentation : { ...sheet, sheetAllowedDetents: "fitToContents" }}
                                  />
                                  <Stack.Screen
                                    name="permission-sheet"
                                    options={{ ...sheet, ...titled, sheetAllowedDetents: [0.42, 0.6], sheetInitialDetentIndex: 0 }}
                                  />
                                  <Stack.Screen name="model-sheet" options={{ ...fullSheet, ...titled }} />
                                  <Stack.Screen
                                    name="agents"
                                    options={popover ? popoverPresentation : { ...sheet, ...titled, sheetAllowedDetents: [0.5, 1], sheetInitialDetentIndex: 0 }}
                                  />
                                  <Stack.Screen name="ports-sheet" options={{ ...sheet, sheetAllowedDetents: [0.5, 1] }} />
                                  <Stack.Screen name="documents-sheet" options={{ ...sheet, sheetAllowedDetents: [0.5, 1] }} />
                                  {/* A full-screen page, not a sheet: a downward drag on the simulator must reach the device, not dismiss the viewer. */}
                                  <Stack.Screen
                                    name="simulator-sheet"
                                    options={{ presentation: "fullScreenModal", headerShown: false, contentStyle: { backgroundColor: palette.page } }}
                                  />
                                  <Stack.Screen name="browser-sheet" options={{ ...fullSheet, ...titled }} />
                                  <Stack.Screen
                                    name="terminal-sheet"
                                    options={{ presentation: "fullScreenModal", headerShown: false, contentStyle: { backgroundColor: palette.page } }}
                                  />
                                  <Stack.Screen
                                    name="artifact-sheet"
                                    options={{ presentation: "fullScreenModal", headerShown: false, contentStyle: { backgroundColor: palette.page } }}
                                  />
                                  <Stack.Screen name="design-share-sheet" options={{ ...sheet, ...titled, sheetAllowedDetents: [0.6, 1] }} />
                                  <Stack.Screen
                                    name="diagram-sheet"
                                    options={{ presentation: "fullScreenModal", headerShown: false, contentStyle: { backgroundColor: palette.surface } }}
                                  />
                                  <Stack.Screen name="activity" options={{ ...sheet, ...titled, sheetAllowedDetents: [0.5, 1] }} />
                                  <Stack.Screen
                                    name="background"
                                    options={popover ? popoverPresentation : { ...sheet, ...titled, sheetAllowedDetents: [0.5, 1] }}
                                  />
                                  <Stack.Screen name="handoff-brief" options={{ ...sheet, ...titled, sheetAllowedDetents: [0.5, 1] }} />
                                  <Stack.Screen
                                    name="viewer"
                                    options={{
                                      presentation: "transparentModal",
                                      headerShown: false,
                                      animation: "none",
                                      contentStyle: { backgroundColor: "transparent" },
                                    }}
                                  />
                                  <Stack.Screen name="changes" options={{ title: "Changes" }} />
                                  <Stack.Screen name="file-preview" options={{ title: "File preview" }} />
                                  <Stack.Screen name="diff" options={{ title: "Diff" }} />
                                  <Stack.Screen name="(pr)" options={fullStackSheet} />
                                  <Stack.Screen name="pr-file" options={{ title: "" }} />
                                </Stack>
                              </SplitShell>
                              <FleetRequests />
                              <SidePanelsHost />
                              <HardwareShortcuts />
                            </FrameShell>
                          </ProviderUpdatesProvider>
                        </UpdateShell>
                        <Splash />
                      </ThemeProvider>
                    </SplitProvider>
                  </SidePanelsProvider>
                </WidgetsProvider>
              </ActivityProvider>
            </GlassesModeProvider>
          </PushProvider>
        </SessionProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function Splash() {
  const session = useSession();
  const [shown, setShown] = useState(true);
  return shown ? <StartupSplash ready={session.booted} onDone={() => setShown(false)} /> : null;
}
