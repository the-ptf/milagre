import { Fragment } from "react";
import { Text, View } from "react-native";
import { radius, space, type } from "./design-tokens";
import { fonts, useTheme } from "./theme";

/** The code both devices show while a fleet join waits, in plain cells split three and three. */
export function CodeCells({ code, large = false }: { code: string; large?: boolean }) {
  const { colors } = useTheme();
  const size = large ? { width: 44, height: 56, fontSize: type.title1 } : { width: 40, height: 48, fontSize: type.title2 };
  return (
    <View
      accessible
      accessibilityLabel={`Code ${code.split("").join(" ")}`}
      style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: space.xs }}
    >
      {code.split("").map((digit, index) => (
        <Fragment key={index}>
          {index === 3 ? <View style={{ width: space.md }} /> : null}
          <View
            style={{
              width: size.width,
              height: size.height,
              borderRadius: radius.control,
              borderCurve: "continuous",
              backgroundColor: colors.field,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: colors.ink, fontFamily: fonts.mono, fontSize: size.fontSize, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
              {digit}
            </Text>
          </View>
        </Fragment>
      ))}
    </View>
  );
}
