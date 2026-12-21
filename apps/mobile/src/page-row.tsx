import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { lineHeight, radius, space, type } from "./design-tokens";
import { ArrowRight01Icon } from "./icon-data";
import { Icon, type IconData } from "./icons";
import { useTheme } from "./theme";

export function IconTile({ icon, size = 36 }: { icon: IconData; size?: 32 | 36 }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.control,
        borderCurve: "continuous",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.canvas,
      }}
    >
      <Icon icon={icon} tone="ink2" size={size / 2} />
    </View>
  );
}

/** What a card that opens a Design or an Artifact shows in a row: its icon, title and caption. */
export function PageRow({
  icon,
  size,
  title,
  caption,
  captionLines,
}: {
  icon: IconData;
  size?: 32 | 36;
  title: string;
  caption: ReactNode;
  captionLines?: number;
}) {
  const { colors } = useTheme();
  return (
    <>
      <IconTile icon={icon} size={size} />
      <View style={{ flex: 1, gap: space.xxs }}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
          {title}
        </Text>
        <Text numberOfLines={captionLines} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
          {caption}
        </Text>
      </View>
      <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
    </>
  );
}
