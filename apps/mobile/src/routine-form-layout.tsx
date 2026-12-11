import { useState, type ComponentProps, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, View, useWindowDimensions } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardState } from "react-native-keyboard-controller";
import { chrome, minTarget, space } from "./design-tokens";
import { PageScroll, useSheetBottomInset } from "./ui";
import { RoutineStepMotion } from "./routine-form-motion";
import { RoutineStepIndicator } from "./routine-form-steps";

const BODY_INITIAL_HEIGHT = 360;
const PROMPT_WITH_SUGGESTIONS_HEIGHT = 264;

export function RoutineFormLayout({
  docked,
  children,
  footer,
  ...motion
}: Omit<ComponentProps<typeof RoutineStepMotion>, "height" | "children"> & {
  docked: boolean;
  children: ReactNode;
  footer: ReactNode;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const bottomInset = useSheetBottomInset();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const [contentHeight, setContentHeight] = useState(BODY_INITIAL_HEIGHT);
  const [footerHeight, setFooterHeight] = useState(minTarget + bottomInset + space.lg);
  const [progressHeight, setProgressHeight] = useState(space.md + space.xs);
  const topInset = Math.max(top, initialWindowMetrics?.insets.top ?? 0);
  const room = Math.max(
    minTarget,
    windowHeight - topInset - headerHeight - footerHeight - progressHeight - space.lg - (Platform.OS === "ios" ? keyboardHeight : 0),
  );
  const suggestionRoom = motion.step === "Prompt" && keyboardHeight > 0 ? Math.min(room, PROMPT_WITH_SUGGESTIONS_HEIGHT) : 0;
  const height = docked ? undefined : Math.min(contentHeight, room);
  return (
    <KeyboardAvoidingView enabled={docked && Platform.OS === "ios"} behavior="padding" style={docked ? { flex: 1 } : undefined}>
      <View onLayout={(event) => setProgressHeight(event.nativeEvent.layout.height)}>
        <RoutineStepIndicator step={motion.step} />
      </View>
      <RoutineStepMotion {...motion} height={height}>
        <PageScroll
          style={{ flex: 1 }}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ padding: space.lg, paddingTop: space.sm, paddingBottom: space.sm }}
          onContentSizeChange={docked ? undefined : (_width, measured) => setContentHeight(Math.ceil(measured))}
          automaticallyAdjustKeyboardInsets={docked}
        >
          <View style={suggestionRoom ? { minHeight: suggestionRoom - space.sm * 2 } : undefined}>{children}</View>
        </PageScroll>
      </RoutineStepMotion>
      <View
        accessibilityLabel="Routine navigation"
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
        style={{
          paddingHorizontal: space.lg,
          paddingTop: space.md,
          paddingBottom: keyboardHeight || docked ? space.md : bottomInset,
          minHeight: chrome.header,
        }}
      >
        {footer}
      </View>
    </KeyboardAvoidingView>
  );
}
