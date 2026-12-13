import { Pressable, Text, View } from "react-native";
import type { IconSvgElement } from "@hugeicons/react-native";
import { contextWindowFor } from "@milagre/shared/model-options";
import { effortCopy } from "@milagre/shared/model-copy";
import { formatTokens } from "@milagre/shared/usage";
import { formatCredits } from "@milagre/shared/kiro-models";
import type { EffortLevel, ModelProvider } from "@milagre/shared/model";
import { FlashIcon, StarIcon } from "./icon-data";
import { Icon, ProviderLogo } from "./icons";
import { EffortSlider } from "./effort-slider";
import { MorphText } from "./morph-text";
import { CheckRow, pressStyle } from "./ui";
import { hitSlopFor, lineHeight, radius, type } from "./design-tokens";
import { useTheme } from "./theme";

const STAR_FILLED = StarIcon.map(([tag, attrs]) => [tag, { ...attrs, fill: "currentColor" }]) as IconSvgElement;

function metaOf(model: { provider: ModelProvider; id: string; credits?: number; contextWindow?: number }) {
  if (model.credits) return { label: formatCredits(model.credits), spoken: `${formatCredits(model.credits)} the credits Auto would use` };
  const size = contextWindowFor(model);
  return size ? { label: formatTokens(size), spoken: `${formatTokens(size)} context window` } : null;
}

/** One model in the sheet: its star on the right, and the tick after it when it is the picked one. */
export function ModelRow({
  model,
  checked,
  pinned,
  onPress,
  onPin,
}: {
  model: { provider: ModelProvider; id: string; name: string; description?: string; credits?: number; contextWindow?: number };
  checked: boolean;
  pinned: boolean;
  onPress: () => void;
  onPin?: () => void;
}) {
  const { colors } = useTheme();
  const meta = metaOf(model);
  return (
    <CheckRow
      title={model.name}
      subtitle={model.description || undefined}
      checked={checked}
      onPress={onPress}
      leading={<ProviderLogo provider={model.provider} size={16} />}
      accessory={
        meta ? (
          <Text
            accessibilityLabel={meta.spoken}
            style={{
              color: colors.ink3,
              fontSize: type.caption2,
              lineHeight: lineHeight.caption2,
              fontWeight: "500",
              fontVariant: ["tabular-nums"],
              borderWidth: 1,
              borderColor: colors.lineStrong,
              borderRadius: radius.chip,
              borderCurve: "continuous",
              paddingHorizontal: 4,
              paddingVertical: 2,
              overflow: "hidden",
            }}
          >
            {meta.label}
          </Text>
        ) : undefined
      }
      trailingAction={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${pinned ? "Unpin" : "Pin"} ${model.name}`}
          disabled={!onPin}
          accessibilityState={{ disabled: !onPin }}
          onPress={onPin}
          style={({ pressed }) => [{ width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }, pressStyle({ pressed })]}
        >
          <Icon icon={pinned ? STAR_FILLED : StarIcon} tone={pinned ? "ink3" : "ink4"} size={16} />
        </Pressable>
      }
    />
  );
}

/** The model's name with its effort word under it, the word morphing letter by letter, above the capsule slider. */
export function EffortPanel({
  modelName,
  levels,
  effort,
  onChange,
}: {
  modelName: string;
  levels: EffortLevel[];
  effort: EffortLevel;
  onChange: (level: EffortLevel) => void;
}) {
  const { colors } = useTheme();
  const ultra = effort === "ultra";
  return (
    <View style={{ gap: 12 }}>
      <View accessible accessibilityLabel={`${modelName}, ${effortCopy(effort).name}`} style={{ flexDirection: "row", justifyContent: "center", gap: 6 }}>
        <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600" }}>{modelName}</Text>
        <MorphText
          text={effortCopy(effort).name}
          style={{ color: ultra ? colors.purpleInk : colors.ink3, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600" }}
        />
      </View>
      {levels.length > 1 && (
        <EffortSlider
          index={Math.max(0, levels.indexOf(effort))}
          count={levels.length}
          label="Thinking effort"
          valueText={effortCopy(effort).name}
          ultra={ultra}
          onChange={(index) => {
            const next = levels[index];
            if (next) onChange(next);
          }}
        />
      )}
    </View>
  );
}

/** Fast mode, in the footer as on desktop: orange while on. */
export function FastChip({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel="Fast mode"
      accessibilityHint="Quicker replies, higher usage"
      accessibilityState={{ checked: value }}
      hitSlop={hitSlopFor(32)}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [
        {
          minHeight: 32,
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          borderRadius: radius.full,
          borderCurve: "continuous",
          backgroundColor: value ? colors.orangeTint : colors.surface,
          borderWidth: 1,
          borderColor: value ? colors.orange : colors.lineStrong,
        },
        pressStyle({ pressed }),
      ]}
    >
      <Icon icon={FlashIcon} tone={value ? "orange" : "ink2"} size={16} />
      <Text style={{ color: value ? colors.orangeInk : colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500" }}>Fast</Text>
    </Pressable>
  );
}
