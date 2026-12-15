import { Text, View } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { IDEAS_PER_DAY } from "@milagre/shared/orchestrator-ideas";
import { space } from "./design-tokens";
import { MenuRow } from "./orchestrator-section";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

const QUIET_PRESETS = [
  { id: "off", title: "Off", quiet: null },
  { id: "22-8", title: "22:00 to 8:00", quiet: { from: 22, to: 8 } },
  { id: "23-7", title: "23:00 to 7:00", quiet: { from: 23, to: 7 } },
  { id: "21-9", title: "21:00 to 9:00", quiet: { from: 21, to: 9 } },
  { id: "0-8", title: "0:00 to 8:00", quiet: { from: 0, to: 8 } },
] as const;

const hour = (value: number) => `${value}:00`;

function quietId(quiet: OrchestratorSettings["ideasQuiet"]) {
  if (!quiet) return "off";
  return QUIET_PRESETS.find((preset) => preset.quiet?.from === quiet.from && preset.quiet.to === quiet.to)?.id ?? "custom";
}

/** Settings › Angelo › Ideas: whether Angelo looks for follow-ups, how many a day, when it stays quiet and whether it notifies. */
export function OrchestratorIdeasSection({ settings, save }: { settings: OrchestratorSettings; save: (patch: Partial<OrchestratorSettings>) => void }) {
  const styles = useStyles();
  const quiet = settings.ideasQuiet;
  const current = quietId(quiet);
  const custom = current === "custom" && quiet ? [{ id: "custom", title: `${hour(quiet.from)} to ${hour(quiet.to)}` }] : [];
  return (
    <Group title="Ideas" inset={0} footer="Angelo never changes code, opens a pull request or messages anyone from an idea until you say Do it.">
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Suggest follow-ups after my tasks"
          selected={settings.ideasFollowUps}
          onPress={() => save({ ideasFollowUps: !settings.ideasFollowUps })}
        />
        <Text style={styles.caption}>
          When a task finishes, Angelo looks once for related work: the same bug elsewhere, a missing test. It only reads until you say Do it.
        </Text>
      </View>
      <MenuRow
        title="At most"
        subtitle="A noise guard. Past it, ideas wait for tomorrow."
        value={`${settings.ideasPerDay} a day`}
        sections={[{ items: IDEAS_PER_DAY.map((count) => ({ id: String(count), title: `${count} a day`, checked: count === settings.ideasPerDay })) }]}
        onSelect={(id) => {
          const count = IDEAS_PER_DAY.find((value) => String(value) === id);
          if (count) save({ ideasPerDay: count });
        }}
      />
      <MenuRow
        title="Quiet hours"
        subtitle="Ideas wait until then, and nothing notifies you."
        value={quiet ? `${hour(quiet.from)} to ${hour(quiet.to)}` : "Off"}
        sections={[{ items: [...custom, ...QUIET_PRESETS].map((preset) => ({ id: preset.id, title: preset.title, checked: preset.id === current })) }]}
        onSelect={(id) => {
          const preset = QUIET_PRESETS.find((entry) => entry.id === id);
          if (preset) save({ ideasQuiet: preset.quiet });
        }}
      />
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Notify me about ideas" selected={settings.ideasNotify} onPress={() => save({ ideasNotify: !settings.ideasNotify })} />
        <Text style={styles.caption}>On your computer and this phone, like a task that needs you</Text>
      </View>
    </Group>
  );
}
