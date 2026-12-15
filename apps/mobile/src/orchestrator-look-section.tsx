import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MASCOT_AVATARS, MASCOT_COLORS, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { radius, space } from "./design-tokens";
import { Mascot } from "./mascot";
import { Findable } from "./settings-find";
import { Group } from "./settings-list";
import { useTheme } from "./theme";
import { Field, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

function AvatarPicker({ avatar, color, onPick }: { avatar: string; color: string; onPick: (avatar: string) => void }) {
  const { colors } = useTheme();
  return (
    <Findable title="Mascot avatar">
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Mascot avatar"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingVertical: space.lg }}
      >
        {MASCOT_AVATARS.map((option) => (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={option.name}
            accessibilityState={{ checked: option.id === avatar }}
            onPress={() => onPick(option.id)}
            style={{
              width: 44,
              height: 44,
              borderRadius: radius.control,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 2,
              borderColor: option.id === avatar ? colors.ink : "transparent",
            }}
          >
            <Mascot size={32} color={color} avatar={option.id} />
          </Pressable>
        ))}
      </View>
    </Findable>
  );
}

function Swatches({ color, onPick }: { color: string; onPick: (color: string) => void }) {
  const { colors } = useTheme();
  return (
    <Findable title="Mascot color">
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, paddingVertical: space.lg }}>
        <Mascot size={44} color={color} />
        <View accessibilityRole="radiogroup" accessibilityLabel="Mascot color" style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
          {MASCOT_COLORS.map((swatch, index) => (
            <Pressable
              key={swatch}
              accessibilityRole="radio"
              accessibilityLabel={index === 0 ? "White" : `Color ${index + 1}`}
              accessibilityState={{ checked: swatch === color }}
              onPress={() => onPick(swatch)}
              style={{
                width: 36,
                height: 36,
                borderRadius: radius.full,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 2,
                borderColor: swatch === color ? colors.ink : "transparent",
              }}
            >
              <View style={{ width: 26, height: 26, borderRadius: radius.full, backgroundColor: swatch, borderWidth: 1, borderColor: colors.lineStrong }} />
            </Pressable>
          ))}
        </View>
      </View>
    </Findable>
  );
}

function NameRow({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const styles = useStyles();
  const [draft, setDraft] = useState(name);
  const commit = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (next && next !== name) onSave(next);
    else setDraft(name);
  };
  return (
    <Findable title="Name">
      <View style={{ paddingVertical: space.lg }}>
        <Field
          label="Name"
          value={draft}
          maxLength={40}
          trailing={<Text style={styles.caption}>{`${draft.length}/40`}</Text>}
          autoCapitalize="words"
          returnKeyType="done"
          onChangeText={setDraft}
          onBlur={commit}
          onSubmitEditing={commit}
        />
      </View>
    </Findable>
  );
}

export function LookSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  return (
    <Group inset={0}>
      <Swatches color={settings.mascotColor} onPick={(mascotColor) => save({ mascotColor })} />
      <AvatarPicker avatar={settings.mascotAvatar} color={settings.mascotColor} onPick={(mascotAvatar) => save({ mascotAvatar })} />
      <NameRow key={settings.name} name={settings.name} onSave={(name) => save({ name })} />
    </Group>
  );
}
