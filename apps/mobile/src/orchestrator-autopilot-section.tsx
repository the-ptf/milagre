import { Text, View } from "react-native";
import { VETO_SECONDS, type AutopilotMode, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { lineHeight, space, type } from "./design-tokens";
import { MenuRow } from "./orchestrator-section";
import { Group } from "./settings-list";
import { useTheme } from "./theme";
import { Segmented, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

export const AUTOPILOT: { value: AutopilotMode; title: string; hint: string }[] = [
  {
    value: "answer",
    title: "Answer for me",
    hint: "Answers questions and approvals in the tasks it started, and notes why on the card. You can undo any answer.",
  },
  { value: "ask", title: "Ask me first", hint: "Proposes an answer and waits for your OK." },
  { value: "off", title: "Off", hint: "Every question and approval waits for you." },
];
const vetoLabel = (seconds: number) => (seconds === 0 ? "None" : seconds < 60 ? `${seconds} seconds` : `${seconds / 60} minutes`);

export function AutopilotSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const autopilot = AUTOPILOT.find((mode) => mode.value === settings.autopilot) ?? AUTOPILOT[0];
  return (
    <Group
      inset={0}
      footer={settings.autopilot === "off" ? undefined : "Always asks you before merging, pushing to main, deleting, deploying, paying or messaging someone."}
    >
      <View style={{ gap: space.md, paddingVertical: space.lg }}>
        <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>Answer threads for me</Text>
        <Segmented
          label="Answer threads for me"
          value={settings.autopilot}
          options={AUTOPILOT.map(({ value, title }) => ({ value, title }))}
          onChange={(value) => save({ autopilot: AUTOPILOT.find((mode) => mode.value === value)?.value ?? "answer" })}
        />
        <Text style={styles.caption}>{autopilot?.hint}</Text>
      </View>
      {settings.autopilot !== "off" ? (
        <MenuRow
          title="Time to veto"
          subtitle="How long it waits when unsure, so you can step in"
          value={vetoLabel(settings.vetoSeconds)}
          sections={[{ items: VETO_SECONDS.map((seconds) => ({ id: String(seconds), title: vetoLabel(seconds), checked: settings.vetoSeconds === seconds })) }]}
          onSelect={(id) => save({ vetoSeconds: Number(id) })}
        />
      ) : null}
    </Group>
  );
}
