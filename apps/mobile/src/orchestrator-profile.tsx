import { Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { AiBrain01Icon, Clock01Icon, Folder01Icon, LaptopIcon } from "./icon-data";
import { lineHeight, space, type } from "./design-tokens";
import { Mascot } from "./mascot";
import { useSession } from "./session";
import { Group, Row } from "./settings-list";
import { promptText } from "./text-prompt";
import { useTheme } from "./theme";
import { EmptyState, ErrorNotice, PageScroll, PillButton, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorProjects } from "./use-orchestrator-lists";
import { useRoutines } from "./use-routines";
import { openSettingsPage } from "./tab-navigation";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The Orchestrator as a contact: its name and mascot, where it works and what it knows, and whether it notifies you. */
export function OrchestratorProfile() {
  const styles = useStyles();
  const { colors } = useTheme();
  const session = useSession();
  const home = useOrchestratorClient();
  const { snapshot, error, store } = useOrchestrator(home.client);
  const projects = useOrchestratorProjects(home.client);
  const { routines } = useRoutines(session.client);
  const settings = snapshot?.settings;
  if (!settings || !store)
    return (
      <View style={styles.screen}>
        <Stack.Screen options={{ title: "" }} />
        {error ? <ErrorNotice message={error} /> : <EmptyState title="Loading…">{"Reading Angelo from your computer."}</EmptyState>}
      </View>
    );
  const rename = () =>
    void promptText("Rename", { value: settings.name }).then((name) => {
      const next = name?.replace(/\s+/g, " ").trim();
      if (next && next !== settings.name) void store.saveSettings({ name: next }).catch(() => {});
      return next;
    });
  const included = projects?.filter((project) => project.included).length;
  const notes = snapshot.memory.notes.filter((note) => note.enabled).length;
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: "" }} />
      <PageScroll contentContainerStyle={{ gap: space.section }}>
        {error ? <ErrorNotice message={error} /> : null}
        <View style={{ alignItems: "center", gap: space.sm }}>
          <Mascot size={104} color={settings.mascotColor} live label={settings.name} />
          <Text
            accessibilityRole="header"
            style={{ marginTop: space.xs, color: colors.ink, fontSize: type.title2, lineHeight: lineHeight.title2, fontWeight: "600" }}
          >
            {settings.name}
          </Text>
          <PillButton title="Edit" size="small" variant="secondary" accessibilityLabel={`Rename ${settings.name}`} onPress={rename} />
        </View>
        <Group inset={0}>
          <Row
            title="Computer"
            icon={LaptopIcon}
            value={settings.useOtherComputers ? "Uses other computers" : home.hostName || "This computer"}
            onPress={() => openSettingsPage("/orchestrator-settings")}
          />
        </Group>
        <Group title="Configure" inset={0}>
          <Row
            title="Projects"
            icon={Folder01Icon}
            value={included === undefined ? undefined : String(included)}
            onPress={() => openSettingsPage("/orchestrator-settings/projects")}
          />
          <Row
            title="Routines"
            icon={Clock01Icon}
            value={`${routines.filter((routine) => routine.enabled).length} on`}
            onPress={() => router.push("/routines")}
          />
          <Row title="Memory" icon={AiBrain01Icon} value={plural(notes, "note", "notes")} onPress={() => openSettingsPage("/orchestrator-settings/memory")} />
        </Group>
        <Group inset={0} footer={`Get notified when ${settings.name} finishes or is waiting for you`}>
          <Row
            title="Notifications"
            chevron={false}
            toggle={{ value: settings.notify, onChange: () => void store.saveSettings({ notify: !settings.notify }).catch(() => {}) }}
          />
        </Group>
      </PageScroll>
    </View>
  );
}
