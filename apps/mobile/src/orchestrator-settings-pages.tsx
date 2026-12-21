import type { ComponentType, ReactNode } from "react";
import { Text, View } from "react-native";
import {
  activeRoles,
  type OrchestratorComputer,
  type OrchestratorProject,
  type OrchestratorSettings,
  type OrchestratorSnapshot,
} from "@milagre/shared/orchestrator";
import type { AgentModels } from "@milagre/shared/model";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import type { Client } from "./client";
import { space } from "./design-tokens";
import { AUTOPILOT, AutopilotSection } from "./orchestrator-autopilot-section";
import { BabysittingSection } from "./orchestrator-babysitting-section";
import { modelName } from "./orchestrator-board";
import { ComputersSection } from "./orchestrator-computers-section";
import { IdeasSection } from "./orchestrator-ideas-section";
import { LookSection } from "./orchestrator-look-section";
import { MemorySection } from "./orchestrator-memory-section";
import type { AngeloPageId } from "./orchestrator-pages";
import { ProjectsSection, routesTo } from "./orchestrator-projects-section";
import { RolesSection } from "./orchestrator-roles-section";
import { RoutingSection } from "./orchestrator-routing-section";
import { dimmed } from "./orchestrator-section";
import { SidebarSection } from "./orchestrator-sidebar-section";
import { StartingSection } from "./orchestrator-starting-section";
import { SteppingSection } from "./orchestrator-stepping-section";
import type { OrchestratorStore } from "./orchestrator-store";
import { OrchestratorVoiceSection } from "./orchestrator-voice-section";
import { useSession } from "./session";
import { ErrorNotice, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorComputers, useOrchestratorProjects } from "./use-orchestrator-lists";

export type AngeloContext = {
  client: Client;
  store: OrchestratorStore;
  snapshot: OrchestratorSnapshot;
  settings: OrchestratorSettings;
  save: (patch: Partial<OrchestratorSettings>) => void;
  models: AgentModels | null;
  projects: readonly OrchestratorProject[];
  computers: readonly OrchestratorComputer[];
};

type PageEntry = {
  Page: ComponentType<AngeloContext>;
  /** What its row shows as the current value. */
  value?: (context: AngeloContext) => string | undefined;
  hidden?: (context: AngeloContext) => boolean;
  /** Stays usable while Angelo is off. */
  whileOff?: boolean;
};

const onOff = (on: boolean) => (on ? "On" : "Off");

export const PAGES: Record<AngeloPageId, PageEntry> = {
  "starting-tasks": { Page: StartingSection, value: ({ settings }) => (settings.autoStart ? "On their own" : "Wait for you") },
  "stepping-into-chats": {
    Page: SteppingSection,
    value: ({ settings }) => onOff(!!settings.suggestSeparateWorkInChats || settings.babysitSidebarChats),
  },
  babysitting: { Page: BabysittingSection, value: ({ settings }) => onOff(settings.babysitTasks) },
  ideas: { Page: IdeasSection, value: ({ settings }) => onOff(settings.ideasFollowUps || settings.ideasScout) },
  routing: { Page: RoutingSection, value: ({ settings, models }) => modelName(settings.router.provider, settings.router.model, models) },
  autopilot: { Page: AutopilotSection, value: ({ settings }) => AUTOPILOT.find((mode) => mode.value === settings.autopilot)?.title },
  roles: { Page: RolesSection, value: ({ settings }) => `${activeRoles(settings.roles).length} on` },
  projects: {
    Page: ProjectsSection,
    value: ({ settings, projects }) => (projects.length ? String(projects.filter((project) => routesTo(settings, project)).length) : undefined),
  },
  memory: {
    Page: MemorySection,
    value: ({ snapshot: { memory } }) => `${memory.notes.length} ${memory.notes.length === 1 ? "note" : "notes"}`,
    whileOff: true,
  },
  computers: { Page: ComputersSection, value: ({ settings }) => onOff(settings.useOtherComputers), hidden: ({ computers }) => !computers.length },
  "voice-calls": {
    Page: OrchestratorVoiceSection,
    value: ({ settings }) => CALL_LANGUAGES.find((language) => language.value === settings.callLanguage)?.label,
  },
  sidebar: { Page: SidebarSection },
  look: { Page: LookSection },
};

/** Draws a page of the home computer's Angelo settings, or why it can't: no computer, an older Milagre, a failed read. */
export function AngeloSettings({ children }: { children: (context: AngeloContext) => ReactNode }) {
  const styles = useStyles();
  const { models } = useSession();
  const { client, recent } = useOrchestratorClient();
  const { snapshot, error: readError, todaySaveError, unavailable, store } = useOrchestrator(client);
  const error = readError || todaySaveError;
  const projects = useOrchestratorProjects(client);
  const computers = useOrchestratorComputers(client);
  if (!client) return <Text style={styles.muted}>Connect to a computer to change Angelo.</Text>;
  if (unavailable) return <Text style={styles.muted}>Update Milagre on your computer to use Angelo.</Text>;
  if (!snapshot || !store) return error ? <ErrorNotice message={error} /> : null;
  return (
    <View style={{ gap: space.section }}>
      {error ? <ErrorNotice message={error} /> : null}
      {children({
        client,
        store,
        snapshot,
        settings: snapshot.settings,
        save: (patch) => void store.saveSettings(patch).catch(() => {}),
        models,
        projects: projects ?? recent.map((project) => ({ path: project.path, name: project.name ?? "", included: true, hints: null, defaultHints: null })),
        computers: computers ?? [],
      })}
    </View>
  );
}

/** Settings that only answer to a touch while Angelo is on. */
export function WhileOn({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <View pointerEvents={on ? "auto" : "none"} style={[{ gap: space.section }, dimmed(on)]}>
      {children}
    </View>
  );
}

/** One page under Settings › Church › Angelo. */
export function AngeloSettingsPage({ id }: { id: AngeloPageId }) {
  const styles = useStyles();
  const { Page, whileOff } = PAGES[id];
  return (
    <AngeloSettings>
      {(context) => {
        const on = context.settings.enabled || !!whileOff;
        return (
          <>
            {on ? null : <Text style={styles.muted}>Turn Angelo on to change the settings below.</Text>}
            <WhileOn on={on}>
              <Page {...context} />
            </WhileOn>
          </>
        );
      }}
    </AngeloSettings>
  );
}
