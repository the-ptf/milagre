import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { lineHeight, space, type } from "./design-tokens";
import { ArrowDown01Icon } from "./icon-data";
import { Icon } from "./icons";
import type { MenuSection } from "./primitives/menu";
import { Findable } from "./settings-find";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, PullDown, Toggle, useStyles } from "./ui";

export const dimmed = (on: boolean) => (on ? null : { opacity: DISABLED_OPACITY.control });

/** A toggle over a line on what it does. */
export function CaptionToggle({ title, caption, selected, onPress }: { title: string; caption: ReactNode; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <View style={{ gap: space.xs, paddingVertical: space.md }}>
      <Toggle title={title} selected={selected} onPress={onPress} />
      <Text style={styles.caption}>{caption}</Text>
    </View>
  );
}

/** A row whose value opens a native menu of checked choices. */
export function MenuRow({
  title,
  subtitle,
  value,
  sections,
  onSelect,
}: {
  title: string;
  subtitle?: string;
  value: string;
  sections: MenuSection[];
  onSelect: (id: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <Findable title={title}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: subtitle ? 56 : 52, paddingVertical: space.md }}>
        <View style={{ flex: 1, gap: space.xs }}>
          <Text style={{ color: colors.ink, fontSize: subtitle ? type.callout : type.body, lineHeight: subtitle ? lineHeight.callout : lineHeight.body }}>
            {title}
          </Text>
          {subtitle ? <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{subtitle}</Text> : null}
        </View>
        <PullDown label={title} sections={sections} onSelect={onSelect}>
          <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: 200 }}>
            <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
              {value}
            </Text>
            <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
          </View>
        </PullDown>
      </View>
    </Findable>
  );
}
