import { Text, View } from "react-native";
import { COMPUTER_PREFERENCES, type ComputerPreference, type OrchestratorComputer, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { dimmed, MenuRow } from "./orchestrator-section";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

const PREFERENCE_LABEL: Record<ComputerPreference, string> = { prefer: "Prefer", normal: "Normal", less: "Less often", manual: "Manual only", never: "Never" };
const percent = (value: number | null) => (value === null ? null : `${Math.round(value * 100)}%`);

function computerLoad(computer: OrchestratorComputer) {
  if (!computer.online) return "Offline";
  const cpu = percent(computer.cpu);
  const memory = percent(computer.memoryFree);
  const load = [cpu && `${cpu} CPU in use`, memory && `${memory} memory free`, computer.agents ? `${computer.agents} running` : null].filter(Boolean);
  return [...load, computer.takesTasks ? null : "Update Milagre there to send it tasks"].filter(Boolean).join(" · ") || "Online";
}

function ComputersPreferences({ settings, computers, save }: { settings: OrchestratorSettings; computers: readonly OrchestratorComputer[]; save: Save }) {
  return (
    <View style={dimmed(settings.useOtherComputers)}>
      {computers.map((computer) => {
        const preference = settings.computerPreferences[computer.id] ?? "normal";
        return (
          <MenuRow
            key={computer.id}
            title={computer.name}
            subtitle={computerLoad(computer)}
            value={PREFERENCE_LABEL[preference]}
            sections={[{ items: COMPUTER_PREFERENCES.map((id) => ({ id, title: PREFERENCE_LABEL[id], checked: id === preference })) }]}
            onSelect={(id) => {
              const next = COMPUTER_PREFERENCES.find((entry) => entry === id);
              if (next) save({ computerPreferences: { ...settings.computerPreferences, [computer.id]: next } });
            }}
          />
        );
      })}
    </View>
  );
}

export function ComputersSection({ settings, computers, save }: { settings: OrchestratorSettings; computers: readonly OrchestratorComputer[]; save: Save }) {
  const styles = useStyles();
  return (
    <Group inset={0}>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Use other computers" selected={settings.useOtherComputers} onPress={() => save({ useOtherComputers: !settings.useOtherComputers })} />
        <Text style={styles.caption}>When a Project is on several computers, a task runs where there is the most room.</Text>
      </View>
      <ComputersPreferences settings={settings} computers={computers} save={save} />
    </Group>
  );
}
