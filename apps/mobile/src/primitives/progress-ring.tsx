import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useTheme } from "../theme";

export function ProgressRing({
  size,
  stroke,
  progress,
  children,
  accessibilityLabel,
  valueText,
}: {
  size: number;
  stroke: number;
  progress: number;
  children?: ReactNode;
  accessibilityLabel?: string;
  valueText?: string;
}) {
  const { colors } = useTheme();
  const arc = (size - stroke) / 2;
  const circumference = 2 * Math.PI * arc;
  const filled = Math.max(0, Math.min(1, progress || 0));
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityRole={accessibilityLabel === undefined ? undefined : "progressbar"}
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={
        accessibilityLabel === undefined ? undefined : { min: 0, max: 100, now: Math.round(filled * 100), ...(valueText ? { text: valueText } : {}) }
      }
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Svg width={size} height={size} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={size / 2} cy={size / 2} r={arc} fill="none" stroke={colors.lineStrong} strokeWidth={stroke} />
        {filled > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={arc}
            fill="none"
            stroke={colors.ink}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={circumference * (1 - filled)}
          />
        ) : null}
      </Svg>
      {children}
    </View>
  );
}
