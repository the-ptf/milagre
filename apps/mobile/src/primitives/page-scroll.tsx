import React from "react";
import RNCMaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";
import { Platform, ScrollView, StyleSheet, type ScrollViewInstance, type ScrollViewProps, type ViewProps } from "react-native";
import { ScrollView as GestureScrollView } from "react-native-gesture-handler";
import { useStyles } from "./styles";
import { TabBarInset, useTabBarInset } from "../tab-bar-inset";

// The library still extends NativeMethods, which RN 0.88 removed; its native view props are unchanged.
const MaskedView = RNCMaskedView as unknown as React.ComponentType<ViewProps & { maskElement: React.ReactElement }>;

// Native scrolling and choice controls have one shared entry point.
export const PageScroll = React.forwardRef<ScrollViewInstance, ScrollViewProps & { fadeEdges?: boolean }>(function PageScroll(
  { children, contentContainerStyle, fadeEdges = false, style, onLayout, onContentSizeChange, onScroll, ...props },
  ref,
) {
  const styles = useStyles();
  const inset = useTabBarInset();
  const contentStyle = [styles.content, contentContainerStyle];
  const horizontal = !!props.horizontal;
  const tabBar = horizontal ? 0 : inset;
  const metrics = React.useRef({ offset: props.contentOffset?.[horizontal ? "x" : "y"] ?? 0, length: 0, content: 0 });
  const current = React.useRef({ start: false, end: false, length: 0 });
  const [edges, setEdges] = React.useState({ start: false, end: false, length: 0 });
  const NativeScroll = horizontal ? GestureScrollView : ScrollView;
  const update = () => {
    const { offset, length, content } = metrics.current;
    const next = { start: content > length && offset > 1, end: length > 0 && offset + length < content - 1, length };
    if (next.start === current.current.start && next.end === current.current.end && next.length === current.current.length) return;
    current.current = next;
    setEdges(next);
  };
  const scroll = (
    <NativeScroll
      ref={ref}
      // Android: inside a sheet the page only scrolls when it takes part in nested scrolling; otherwise the sheet keeps
      // every vertical drag for itself and a long Settings page can't be scrolled. Has no effect on iOS.
      nestedScrollEnabled
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      contentContainerStyle={
        tabBar ? [...contentStyle, { paddingBottom: (Number(StyleSheet.flatten(contentStyle)?.paddingBottom) || 0) + tabBar }] : contentStyle
      }
      style={fadeEdges ? { flex: 1 } : style}
      scrollEventThrottle={fadeEdges ? 16 : undefined}
      onLayout={
        fadeEdges
          ? (event) => {
              metrics.current.length = event.nativeEvent.layout[horizontal ? "width" : "height"];
              update();
              onLayout?.(event);
            }
          : onLayout
      }
      onContentSizeChange={
        fadeEdges
          ? (width, height) => {
              metrics.current.content = horizontal ? width : height;
              update();
              onContentSizeChange?.(width, height);
            }
          : onContentSizeChange
      }
      onScroll={
        fadeEdges
          ? (event) => {
              metrics.current.offset = event.nativeEvent.contentOffset[horizontal ? "x" : "y"];
              update();
              onScroll?.(event);
            }
          : onScroll
      }
      {...props}
    >
      {inset ? <TabBarInset value={0}>{children}</TabBarInset> : children}
    </NativeScroll>
  );
  if (!fadeEdges) return scroll;
  const edge = Math.min(28 / (edges.length || 1), 0.5);
  return (
    <MaskedView
      style={[style, { overflow: "hidden" }]}
      maskElement={
        <LinearGradient
          {...(horizontal && { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } })}
          // oxlint-disable-next-line milagre-design/no-raw-color -- mask colours: only the alpha channel of a MaskedView mask counts, black is opaque in every theme
          colors={[edges.start ? "transparent" : "black", "black", "black", edges.end ? "transparent" : "black"]}
          locations={[0, edge, 1 - edge, 1]}
          style={{ flex: 1 }}
        />
      }
    >
      {scroll}
    </MaskedView>
  );
});
