import React, { useState, type ReactNode } from "react";
import { Platform, Text, TextInput, View, type StyleProp, type TextInputInstance, type TextInputProps, type ViewStyle } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import { lineHeight } from "../design-tokens";
import { useTheme } from "../theme";
import { useStyles } from "./styles";

export function Field({
  label,
  hideLabel = false,
  invalid = false,
  bare = false,
  leading,
  trailing,
  containerStyle,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & {
  label: string;
  hideLabel?: boolean;
  invalid?: boolean;
  bare?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  ref?: React.Ref<TextInputInstance>;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  const edge = bare
    ? { borderWidth: 0, backgroundColor: "transparent" }
    : { borderColor: focused ? colors.accent : invalid ? colors.redInk : colors.lineStrong };
  const adorned = leading != null || trailing != null;
  const textInput = (
    <TextInput
      accessibilityLabel={label}
      autoCapitalize="none"
      autoCorrect={false}
      placeholderTextColor={colors.ink3}
      selectionColor={colors.accent}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      // ponytail: lineHeight only on multiline; a single-line iOS TextInput drawn with one sits off centre.
      style={[styles.input, props.multiline && { lineHeight: lineHeight.body }, adorned ? INNER : edge, props.style]}
    />
  );
  const input = Platform.OS === "android" && props.multiline ? <SharedTouch>{textInput}</SharedTouch> : textInput;
  return (
    <View style={[{ gap: 8 }, containerStyle]}>
      {!hideLabel && <Text style={styles.label}>{label}</Text>}
      {adorned ? (
        <View style={[styles.input, { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 0 }, edge]}>
          {leading}
          {input}
          {trailing}
        </View>
      ) : (
        input
      )}
    </View>
  );
}

/** Android's multiline input claims every touch on press, which cancels a swipe an ancestor is waiting to recognise (the
 * composer's swipe up to Done); handing the input to the gesture system lets that swipe win once it starts. */
function SharedTouch({ children }: { children: ReactNode }) {
  const native = useNativeGesture({ disallowInterruption: false });
  return <GestureDetector gesture={native}>{children}</GestureDetector>;
}

const INNER = { flex: 1, borderWidth: 0, borderRadius: 0, backgroundColor: "transparent", paddingHorizontal: 0 } as const;
