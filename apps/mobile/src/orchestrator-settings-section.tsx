import { Platform, Text, View } from "react-native";
import { OrchestratorVoiceSection } from "./orchestrator-voice-section";
import { router } from "expo-router";
import { TASK_OUTCOMES, TASK_PERMISSION_MODES, normalizeTaskOutcome, type OrchestratorMemory, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { memorySummary } from "./orchestrator-memory-section";
import { RolesSection, SidebarSection, StartDelayRow } from "./orchestrator-roles-section";
import { ComputersPreferences, ProjectsSection } from "./orchestrator-projects-section";
import { useOrchestratorComputers, useOrchestratorProjects } from "./use-orchestrator-lists";
import { dimmed, OrchestratorSection, MenuRow } from "./orchestrator-section";
import { useSession } from "./session";
import { Group, Row } from "./settings-list";
import { ErrorNotice, useStyles } from "./ui";
import { useGlassesMode } from "./glasses-mode-setting";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";

/** The Orchestrator page's one Memory row, opening its own page. */
function MemoryRow({ memory }: { memory: OrchestratorMemory }) {
  return (
    <Group inset={0}>
      <Row title="Memory" subtitle={memorySummary(memory)} onPress={() => router.push("/orchestrator-memory")} />
    </Group>
  );
}

function MetaGlassesRow() {
  const [glasses] = useGlassesMode();
  return (
    <Group inset={0}>
      <Row title="Meta glasses" value={glasses ? "On" : "Off"} onPress={() => router.push("/meta-glasses")} />
    </Group>
  );
}

/** Settings › Church › Orchestrator: the home computer's Orchestrator, everything below the first row dimmed while it's off. */
export function OrchestratorSettingsPage() {
  const styles = useStyles();
  const session = useSession();
  const home = useOrchestratorClient();
  const { client } = home;
  const { snapshot, error, unavailable, store } = useOrchestrator(client);
  const projects = useOrchestratorProjects(client);
  const computers = useOrchestratorComputers(client);
  if (!client) return <Text style={styles.muted}>Connect to a computer to change Angelo.</Text>;
  if (unavailable) return <Text style={styles.muted}>Update Milagre on your computer to use Angelo.</Text>;
  if (!snapshot || !store) return error ? <ErrorNotice message={error} /> : null;
  const settings = snapshot.settings;
  const save = (patch: Partial<OrchestratorSettings>) => void store.saveSettings(patch).catch(() => {});
  return (
    <View style={{ gap: space.section }}>
      {error ? <ErrorNotice message={error} /> : null}
      <OrchestratorSection
        settings={settings}
        models={session.models}
        save={save}
        starting={
          <Group title="Starting tasks" inset={0} footer="Outcome and permission mode apply to new tasks.">
            <StartDelayRow settings={settings} save={save} />
            <MenuRow
              title="Required outcome"
              subtitle={TASK_OUTCOMES.find((option) => option.value === settings.outcome)?.description}
              value={TASK_OUTCOMES.find((option) => option.value === settings.outcome)?.label ?? "PR created"}
              sections={[{ items: TASK_OUTCOMES.map((option) => ({ id: option.value, title: option.label, checked: option.value === settings.outcome })) }]}
              onSelect={(value) => save({ outcome: normalizeTaskOutcome(value) })}
            />
            <MenuRow
              title="Permission mode"
              subtitle={TASK_PERMISSION_MODES.find((option) => option.value === settings.permissionMode)?.description}
              value={TASK_PERMISSION_MODES.find((option) => option.value === settings.permissionMode)?.label ?? "Same as new Chats"}
              sections={[
                {
                  items: TASK_PERMISSION_MODES.map((option) => ({
                    id: option.value,
                    title: option.label,
                    checked: option.value === settings.permissionMode,
                  })),
                },
              ]}
              onSelect={(value) => {
                const option = TASK_PERMISSION_MODES.find((entry) => entry.value === value);
                if (option) save({ permissionMode: option.value });
              }}
            />
          </Group>
        }
        sidebar={<SidebarSection settings={settings} save={save} />}
        voice={<OrchestratorVoiceSection settings={settings} client={client} save={save} />}
        computers={computers?.length ? <ComputersPreferences settings={settings} computers={computers} save={save} /> : null}
      />
      <View pointerEvents={settings.enabled ? "auto" : "none"} style={[{ gap: space.section }, dimmed(settings.enabled)]}>
        <MemoryRow memory={snapshot.memory} />
        <ProjectsSection
          client={client}
          settings={settings}
          projects={
            projects ?? home.recent.map((project) => ({ path: project.path, name: project.name ?? "", included: true, hints: null, defaultHints: null }))
          }
          save={save}
        />
        <RolesSection settings={settings} models={session.models} save={save} />
      </View>
      {Platform.OS === "ios" && <MetaGlassesRow />}
    </View>
  );
}
