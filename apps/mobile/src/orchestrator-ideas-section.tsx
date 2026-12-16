import { Text, View } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { IDEAS_PER_DAY } from "@milagre/shared/orchestrator-ideas";
import { space } from "./design-tokens";
import { MenuRow } from "./orchestrator-section";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

const OFF = "off";
const HOURS = Array.from({ length: 24 }, (_, value) => value);
const hour = (value: number) => `${value}:00`;

/** Settings › Angelo › Ideas: whether Angelo looks for follow-ups and scouts each morning, how many a day, when it stays quiet and whether it notifies. */
export function IdeasSection({ settings, save }: { settings: OrchestratorSettings; save: (patch: Partial<OrchestratorSettings>) => void }) {
  const styles = useStyles();
  const quiet = settings.ideasQuiet;
  return (
    <Group inset={0} footer="Angelo never changes code, opens a pull request or messages anyone from an idea until you say Do it.">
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
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Scout my Projects every morning" selected={settings.ideasScout} onPress={() => save({ ideasScout: !settings.ideasScout })} />
        <Text style={styles.caption}>
          At 9:00 Angelo reads failing checks, stuck pull requests and issues assigned to you, and suggests up to 3 things. Change the time in Angelo&apos;s
          Routines.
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
        subtitle="From this hour, ideas wait and nothing notifies you."
        value={quiet ? hour(quiet.from) : "Off"}
        sections={[
          { items: [{ id: OFF, title: "Off", checked: !quiet }] },
          { items: HOURS.map((value) => ({ id: String(value), title: hour(value), checked: quiet?.from === value })) },
        ]}
        onSelect={(id) => {
          if (id === OFF) return save({ ideasQuiet: null });
          const from = Number(id);
          save({ ideasQuiet: { from, to: quiet && quiet.to !== from ? quiet.to : (from + 1) % 24 } });
        }}
      />
      {quiet && (
        <MenuRow
          title="Until"
          value={hour(quiet.to)}
          sections={[
            {
              items: HOURS.filter((value) => value !== quiet.from).map((value) => ({ id: String(value), title: hour(value), checked: quiet.to === value })),
            },
          ]}
          onSelect={(id) => save({ ideasQuiet: { from: quiet.from, to: Number(id) } })}
        />
      )}
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Notify me about ideas" selected={settings.ideasNotify} onPress={() => save({ ideasNotify: !settings.ideasNotify })} />
        <Text style={styles.caption}>On your computer and this phone, like a task that needs you</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Bring them up on calls and in Glasses mode" selected={settings.ideasVoice} onPress={() => save({ ideasVoice: !settings.ideasVoice })} />
        <Text style={styles.caption}>Once nothing else is waiting on you, Angelo asks “Want me to…?” and a yes does it.</Text>
      </View>
    </Group>
  );
}
