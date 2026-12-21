import { Text, View } from "react-native";
import { type } from "./design-tokens";
import { ArrowDown01Icon } from "./icon-data";
import { Icon } from "./icons";
import { useTheme } from "./theme";

/** The value a small menu shows, with the arrow that says it opens. */
export function MenuValue({ text, minWidth }: { text?: string; minWidth?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ minWidth, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text style={{ color: colors.ink2, fontSize: type.footnote }}>{text}</Text>
      <Icon icon={ArrowDown01Icon} size={12} tone="ink3" />
    </View>
  );
}
