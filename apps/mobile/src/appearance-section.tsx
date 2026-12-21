import { Pressable, Text, View } from "react-native";
import { Findable } from "./settings-find";
import { COMPOSER_STYLES, DIFF_PAIRS, MOTION_SPEEDS, PHONE_CODE_SIZES, PHONE_TEXT_SIZES, PROVIDER_ICON_STYLES } from "@milagre/shared/appearance";
import { DEFAULT_THEME_ID, seedsFrom, themes, themeSwatch, type ThemeChoice, type ThemeGroup } from "@milagre/shared/themes";
import { AppIconSection } from "./app-icon-section";
import { CustomThemeSection } from "./custom-theme-section";
import { useTheme } from "./theme";
import { lineHeight, radius, type } from "./design-tokens";
import { pressStyle, PullDown, SectionLabel, Segmented, tap, Toggle, useStyles } from "./ui";

const GROUPS: ThemeGroup[] = ["Milagre", "Catppuccin", "Popular"];
const MODES = [
  { value: "system", title: "System" },
  { value: "light", title: "Light" },
  { value: "dark", title: "Dark" },
];

const asOptions = (list: readonly { id: string; label: string }[]) => list.map((entry) => ({ value: entry.id, title: entry.label }));
const TEXT_SIZES = asOptions(PHONE_TEXT_SIZES);
const CODE_SIZES = asOptions(PHONE_CODE_SIZES);
const DIFF_COLORS = asOptions(DIFF_PAIRS);
const MOTIONS = asOptions(MOTION_SPEEDS);
const PROVIDER_ICONS = asOptions(PROVIDER_ICON_STYLES);
const COMPOSERS = asOptions(COMPOSER_STYLES);

function Choice({
  label,
  detail,
  value,
  options,
  onChange,
}: {
  label: string;
  detail: string;
  value: string;
  options: { value: string; title: string }[];
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const current = options.find((option) => option.value === value)?.title ?? "";
  return (
    <Findable title={label}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>{label}</Text>
          <Text style={styles.caption}>{detail}</Text>
        </View>
        <PullDown
          label={label}
          title={label}
          sections={[{ items: options.map((option) => ({ id: option.value, title: option.title, checked: option.value === value })) }]}
          nativeTrigger={{ title: current, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth: 160 }}
          onSelect={(id) => {
            if (id !== value && options.some((option) => option.value === id)) onChange(id);
          }}
        >
          <Text style={styles.text}>{current}</Text>
        </PullDown>
      </View>
    </Findable>
  );
}

function Tile({ id, label, name, detail }: { id: ThemeChoice; label: string; name: string; detail: string }) {
  const { colors, settings, set } = useTheme();
  const styles = useStyles();
  const selected = settings.colorTheme === id;
  const { page, accent } = themeSwatch(id, settings.customTheme);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={() => {
        tap();
        set({ colorTheme: id });
      }}
      style={({ pressed }) => [
        {
          width: "48%",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          padding: 12,
          borderRadius: radius.control,
          borderCurve: "continuous",
          backgroundColor: colors.field,
          borderWidth: 2,
          borderColor: selected ? colors.ink : "transparent",
        },
        pressStyle({ pressed }),
      ]}
    >
      <View style={{ width: 32, height: 32, borderRadius: radius.full, overflow: "hidden", backgroundColor: page, borderWidth: 1, borderColor: colors.line }}>
        <View style={{ position: "absolute", right: 0, bottom: 0, width: 16, height: 16, backgroundColor: accent }} />
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.text, { fontSize: type.subheadline, fontWeight: "500", lineHeight: lineHeight.subheadline }]}>
          {name}
        </Text>
        <Text numberOfLines={2} style={styles.caption}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

export function AppearanceSection() {
  const styles = useStyles();
  const { settings, set } = useTheme();
  function changeCustomTheme(enabled: boolean) {
    if (!enabled) {
      set({
        customThemeEnabled: false,
        ...(settings.colorTheme === "custom" ? { colorTheme: DEFAULT_THEME_ID } : {}),
      });
      return;
    }
    const from = settings.colorTheme === "custom" ? DEFAULT_THEME_ID : settings.colorTheme;
    set({
      customThemeEnabled: true,
      customTheme: settings.customTheme ?? seedsFrom(from),
      colorTheme: "custom",
    });
  }
  return (
    <View style={{ gap: 24 }}>
      <View style={styles.card}>
        <Text style={styles.label}>Mode</Text>
        <Segmented label="Mode" value={settings.mode} options={MODES} onChange={(mode) => set({ mode: mode as typeof settings.mode })} />
      </View>
      <View style={{ gap: 8 }}>
        <SectionLabel>Text and motion</SectionLabel>
        <View style={[styles.card, { gap: 16 }]}>
          <Choice
            label="Text size"
            detail="Messages and the composer."
            value={settings.textSize}
            options={TEXT_SIZES}
            onChange={(textSize) => set({ textSize: textSize as typeof settings.textSize })}
          />
          <Choice
            label="Composer"
            detail="Compact keeps the prompt on one row until it wraps."
            value={settings.composer}
            options={COMPOSERS}
            onChange={(composer) => set({ composer: composer as typeof settings.composer })}
          />
          <Choice
            label="Code size"
            detail="Code blocks and diffs."
            value={settings.codeSize}
            options={CODE_SIZES}
            onChange={(codeSize) => set({ codeSize: codeSize as typeof settings.codeSize })}
          />
          <Choice
            label="Diff colors"
            detail="Additions and deletions, including change counts."
            value={settings.diffColors}
            options={DIFF_COLORS}
            onChange={(diffColors) => set({ diffColors: diffColors as typeof settings.diffColors })}
          />
          <Choice
            label="Animations"
            detail="In-app motion. Navigation transitions stay native."
            value={settings.motion}
            options={MOTIONS}
            onChange={(motion) => set({ motion: motion as typeof settings.motion })}
          />
        </View>
      </View>
      <AppIconSection />
      <View style={{ gap: 8 }}>
        <SectionLabel>Icons</SectionLabel>
        <View style={styles.card}>
          <Choice
            label="Provider icons"
            detail="Original colors, or black and white to match the mode."
            value={settings.providerIcons}
            options={PROVIDER_ICONS}
            onChange={(providerIcons) => set({ providerIcons: providerIcons as typeof settings.providerIcons })}
          />
        </View>
      </View>
      {GROUPS.map((group) => (
        <View key={group} style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={group}>
          <SectionLabel>{group}</SectionLabel>
          <View style={[styles.card, { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 0, rowGap: 8 }]}>
            {themes
              .filter((theme) => theme.group === group)
              .map((theme) => (
                <Tile
                  key={theme.id}
                  id={theme.id}
                  label={group === "Milagre" ? theme.name : `${group} ${theme.name}`}
                  name={theme.name}
                  detail={
                    theme.id === "milagre-blue"
                      ? "Default"
                      : theme.id === "gray"
                        ? "Classic"
                        : theme.id === "black"
                          ? "True black"
                          : `Light: ${theme.lightName}`
                  }
                />
              ))}
            {group === "Milagre" && settings.customThemeEnabled && settings.customTheme ? (
              <Tile id="custom" label="Custom" name="Custom" detail="Your colors" />
            ) : null}
          </View>
        </View>
      ))}
      <View style={{ gap: 8 }}>
        <SectionLabel>Background</SectionLabel>
        <Findable title="Background dots">
          <View style={[styles.card, { gap: 4 }]}>
            <Toggle title="Background dots" selected={settings.dots !== "off"} onPress={() => set({ dots: settings.dots === "off" ? "on" : "off" })} />
            <Text style={styles.caption}>The dot grid behind the Chat.</Text>
          </View>
        </Findable>
      </View>
      <View style={{ gap: 8 }}>
        <SectionLabel>Custom theme</SectionLabel>
        <View style={[styles.card, { gap: 4 }]}>
          <Toggle title="Custom theme" selected={settings.customThemeEnabled} onPress={() => changeCustomTheme(!settings.customThemeEnabled)} />
          <Text style={styles.caption}>Build a theme from a few colors. It shows up as &quot;Custom&quot; with the Milagre themes.</Text>
        </View>
        {settings.customThemeEnabled && <CustomThemeSection />}
      </View>
    </View>
  );
}
