import type React from "react";
import type { ComponentProps } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { ProgressiveBlurView } from "@sbaiahmed1/react-native-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "./theme";

// react-native-blur 7 tints a progressive blur with its blurType's material; an empty native materialTint draws none, as 6 did.
const NO_MATERIAL_TINT = { materialTint: undefined } as ComponentProps<typeof ProgressiveBlurView>;

/**
 * Desktop's .progressive-blur (styles.css): content softens into the page at a screen edge. A native variable blur,
 * whose radius grows toward the edge, so no crisp copy shows through the way it does under one masked blur. The blur
 * and page-colored tint build linearly across the whole overlay, reaching full strength only at the screen edge.
 */
/**
 * `solid`: the fade turns to solid page under a row of text labels (the iPad's tab strip), where blurred copy would read as
 * noise; `ramp` is how many points of it fade before it is solid, so a control over it sits on clean page. `soft` is a
 * lighter fade for a floating bar the copy may still show through (the Chats list's bar).
 */
export function EdgeFade({
  edge,
  height,
  width,
  solid = false,
  soft = false,
  ramp,
}: {
  edge: "top" | "bottom";
  height: number;
  width?: number;
  solid?: boolean;
  soft?: boolean;
  ramp?: number;
}) {
  const page = useTheme().colors.page;
  const flip = edge === "top" ? { start: { x: 0, y: 1 }, end: { x: 0, y: 0 } } : {};
  // A fixed `width` keeps the fade its size while the view under it grows or shrinks (the iPad's Chat as the sidebar
  const across = width === undefined ? { right: 0 } : { width };
  // Android has no progressive blur, so the tint alone must hide the copy: it turns solid for the last stretch, where a
  if (Platform.OS !== "ios")
    return (
      <View pointerEvents="none" style={{ position: "absolute", left: 0, ...across, [edge]: 0, height }}>
        <LinearGradient
          {...flip}
          colors={soft ? [`${page}00`, `${page}cc`] : [`${page}00`, page, page]}
          locations={soft ? undefined : [0, 0.3, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
    );
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, ...across, [edge]: 0, height }}>
      <ProgressiveBlurView
        {...NO_MATERIAL_TINT}
        direction={edge === "top" ? "blurredTopClearBottom" : "blurredBottomClearTop"}
        startOffset={0}
        blurAmount={soft ? 4 : 10}
        style={StyleSheet.absoluteFill}
      />
      {solid ? (
        <LinearGradient
          {...flip}
          colors={[`${page}00`, page, page]}
          locations={[0, ramp === undefined ? 0.35 : Math.min(1, ramp / height), 1]}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <LinearGradient {...flip} colors={[`${page}00`, `${page}${soft ? "4d" : edge === "bottom" ? "99" : "e6"}`]} style={StyleSheet.absoluteFill} />
      )}
    </View>
  );
}

/** A row that scrolls sideways past its trailing edge (the Terminal's keys): the edge fades into `color` to say there is more. */
export function TrailingFade({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <View style={{ flexGrow: 0 }}>
      {children}
      <LinearGradient
        pointerEvents="none"
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        colors={[`${color}00`, color]}
        style={{ position: "absolute", top: 1, right: 0, bottom: 0, width: 32 }}
      />
    </View>
  );
}
