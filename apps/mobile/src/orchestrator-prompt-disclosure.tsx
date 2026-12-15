import { useState } from "react";
import { Pressable, Text } from "react-native";
import { lineHeight, radius, space, type } from "./design-tokens";
import { File01Icon } from "./icon-data";
import { Icon } from "./icons";
import { fonts, useTheme } from "./theme";
import { pressStyle } from "./ui";

/** What an agent is told, in full, behind a "See the …" button. */
export function PromptDisclosure({ name, text }: { name: string; text: string }) {
  const { colors } = useTheme();
  const [full, setFull] = useState(false);
  return (
    <>
      <Pressable
        testID="prompt-disclosure"
        accessibilityRole="button"
        accessibilityState={{ expanded: full }}
        onPress={() => setFull(!full)}
        hitSlop={6}
        style={({ pressed }) => [
          { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32, alignSelf: "flex-start", marginTop: space.sm },
          pressStyle({ pressed }),
        ]}
      >
        <Icon icon={File01Icon} tone="ink2" size={16} />
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
          {full ? `Hide the ${name}` : `See the ${name}`}
        </Text>
      </Pressable>
      {full ? (
        <Text
          selectable
          style={{
            marginTop: space.sm,
            padding: space.md,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: colors.field,
            color: colors.ink2,
            fontFamily: fonts.mono,
            fontSize: type.caption1,
            lineHeight: lineHeight.caption1,
          }}
        >
          {text}
        </Text>
      ) : null}
    </>
  );
}
