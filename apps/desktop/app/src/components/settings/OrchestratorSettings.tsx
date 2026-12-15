import { useEffect, useState } from "react";
import { ArrowLeft01Icon, ArrowRight01Icon, ComputerIcon, ShieldAlertIcon } from "@hugeicons/core-free-icons";
import {
  COMPUTER_PREFERENCES,
  MASCOT_AVATARS,
  MASCOT_COLORS,
  VETO_SECONDS,
  TASK_OUTCOMES,
  TASK_PERMISSION_MODES,
  type AutopilotMode,
  type ComputerPreference,
  type OrchestratorComputer,
  type OrchestratorSettings as Settings,
} from "@milagre/shared/orchestrator";
import type { ModelOption } from "../../model";
import { useShortcutLabel } from "../../lib/keybindings";
import { ORCHESTRATOR_DESCRIPTION } from "../../lib/orchestrator-copy";
import { saveOrchestratorSettings, useOrchestrator } from "../../lib/orchestrator-store";
import { Button, IconButton } from "../primitives/Button";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Input } from "../primitives/Field";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { Select } from "../primitives/Select";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { Mascot } from "../orchestrator/Mascot";
import { AUTOPILOT_TITLES } from "../../lib/orchestrator-names";
import { Group, Row } from "./SettingsGroup";
import { SettingsTitle } from "./SettingsTitle";
import { SettingsNavRow } from "./settings-parts";
import { MODEL_SEPARATOR as SEP, modelOptions, splitModel } from "./orchestrator-models";
import { OrchestratorMemoryRow, OrchestratorMemorySettings } from "./OrchestratorMemorySettings";
import { OrchestratorProjectsSettings } from "./OrchestratorProjectsSettings";
import { OrchestratorRolesSettings } from "./OrchestratorRolesSettings";
import { OrchestratorVoiceSettings } from "./OrchestratorVoiceSettings";
import { StartDelayField } from "./StartDelayField";
import { IdeasGroup } from "./OrchestratorIdeasSettings";
import { BabysitSidebarRows, BabysittingGroup } from "./OrchestratorBabysitSettings";

const PREFERENCE_TITLES: Record<ComputerPreference, string> = { prefer: "Prefer", normal: "Normal", less: "Less often", manual: "Manual only", never: "Never" };
const VETO_TITLES: Record<number, string> = { 0: "None", 30: "30 seconds", 120: "2 minutes", 600: "10 minutes" };
type Save = (patch: Partial<Settings>) => void;

function useSave() {
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Partial<Settings>) => {
    setError(null);
    void saveOrchestratorSettings(patch).catch((cause: Error) => setError(cause.message));
  };
  return { error, save };
}

export function OrchestratorRow({ onOpen }: { onOpen: () => void }) {
  const { settings, loaded } = useOrchestrator();
  return (
    <SettingsNavRow
      data-settings-row
      data-orchestrator-settings-row
      title="Angelo"
      description={ORCHESTRATOR_DESCRIPTION}
      status={loaded && (settings.enabled ? "On" : "Off")}
      iconSize={16}
      onOpen={onOpen}
    />
  );
}

function computerLine(computer: OrchestratorComputer) {
  if (!computer.online) return "Offline";
  const parts = [
    computer.cpu === null ? null : `${Math.round(computer.cpu * 100)}% CPU`,
    computer.memoryFree === null ? null : `${Math.round(computer.memoryFree * 100)}% memory free`,
    computer.agents === null ? null : `${computer.agents} ${computer.agents === 1 ? "agent" : "agents"} running`,
    computer.takesTasks ? null : "Update Milagre there to send it tasks",
  ];
  return parts.filter(Boolean).join(" · ") || "Online";
}

function ComputersGroup({ settings, save }: { settings: Settings; save: Save }) {
  const [computers, setComputers] = useState<OrchestratorComputer[] | null>(null);
  useEffect(() => {
    void window.milagre
      .readOrchestratorComputers()
      .then((list) => {
        setComputers(list);
        return list;
      })
      .catch(() => setComputers([]));
  }, []);
  if (computers?.length === 0) return null;
  return (
    <Group title="Computers">
      <Row label="Use other computers" description="When a Project is on several computers, a task runs where there is the most room">
        <SettingCheckbox label="Use other computers" checked={settings.useOtherComputers} onChange={(useOtherComputers) => save({ useOtherComputers })} />
      </Row>
      {computers?.map((computer) => (
        <div key={computer.id} className={`flex min-h-12 items-center gap-3 px-4 py-2 ${settings.useOtherComputers ? "" : "opacity-40"}`}>
          <span className="flex text-ink-3">
            <Icon icon={ComputerIcon} size={16} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-13 font-medium text-ink">{computer.name}</span>
            <span className="text-12 text-ink-3">{computerLine(computer)}</span>
          </span>
          <Select<ComputerPreference>
            label={`How often to use ${computer.name}`}
            width={180}
            disabled={!settings.useOtherComputers}
            value={settings.computerPreferences[computer.id] ?? "normal"}
            options={COMPUTER_PREFERENCES.map((preference) => ({ value: preference, label: PREFERENCE_TITLES[preference] }))}
            onChange={(preference) => save({ computerPreferences: { ...settings.computerPreferences, [computer.id]: preference } })}
          />
        </div>
      ))}
    </Group>
  );
}

function NameField({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  const commit = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (next && next !== name) onSave(next);
    else setDraft(name);
  };
  return (
    <Input
      size={32}
      aria-label="Angelo name"
      value={draft}
      maxLength={40}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") {
          setDraft(name);
          event.currentTarget.blur();
        }
      }}
      className="w-[220px]"
    />
  );
}

function StartingTasksGroup({ settings, save }: { settings: Settings; save: Save }) {
  const outcome = TASK_OUTCOMES.find((option) => option.value === settings.outcome);
  const permission = TASK_PERMISSION_MODES.find((option) => option.value === settings.permissionMode);
  return (
    <Group title="Starting tasks" footer="Outcome and permission mode apply to new tasks.">
      <Row label="Start tasks on their own" description="Off, every task waits after its brief until you choose Start now or Cancel">
        <SettingCheckbox label="Start tasks on their own" checked={settings.autoStart} onChange={(autoStart) => save({ autoStart })} />
      </Row>
      {settings.autoStart && (
        <Row label="Wait before starting" description="Seconds to read the brief and Start now or Cancel; 0 starts at once">
          <StartDelayField value={settings.startDelaySeconds} onCommit={(startDelaySeconds) => save({ startDelaySeconds })} />
        </Row>
      )}
      <Row label="Required outcome" description={outcome?.description}>
        <Select<Settings["outcome"]>
          label="Required outcome"
          width={180}
          value={settings.outcome}
          options={TASK_OUTCOMES.map(({ value, label }) => ({ value, label }))}
          onChange={(next) => save({ outcome: next })}
        />
      </Row>
      <Row label="Permission mode" description={permission?.description}>
        <Select<Settings["permissionMode"]>
          label="Permission mode"
          width={180}
          value={settings.permissionMode}
          options={TASK_PERMISSION_MODES.map(({ value, label }) => ({ value, label }))}
          onChange={(permissionMode) => save({ permissionMode })}
        />
      </Row>
    </Group>
  );
}

function RoutingGroup({ settings, models, save }: { settings: Settings; models: ModelOption[]; save: Save }) {
  return (
    <Group title="Routing">
      <Row label="Router model" description="Reads your prompt, notes and Project hints, on your account">
        <Select
          label="Router model"
          width={240}
          searchable
          value={`${settings.router.provider}${SEP}${settings.router.model}`}
          options={modelOptions(models, settings.router)}
          onChange={(value) => save({ router: splitModel(value) })}
        />
      </Row>
      <Row label="Assistant model" description="Answers with your Connectors, the web or files">
        <Select
          label="Assistant model"
          width={240}
          searchable
          value={`${settings.assistant.provider}${SEP}${settings.assistant.model}`}
          options={modelOptions(models, settings.assistant)}
          onChange={(value) => save({ assistant: splitModel(value) })}
        />
      </Row>
      <Row
        label="When no Project fits"
        description={settings.whenUnsure === "ask" ? "The task waits in Needs you until you pick" : "Runs in the closest match; you can re-route it"}
      >
        <Select<Settings["whenUnsure"]>
          label="When no Project fits"
          width={180}
          value={settings.whenUnsure}
          options={[
            { value: "ask", label: "Ask me" },
            { value: "guess", label: "Best guess" },
          ]}
          onChange={(whenUnsure) => save({ whenUnsure })}
        />
      </Row>
      <Row
        label="Account"
        description={settings.account === "least-used" ? "Spreads work and skips an account at its limit" : "Uses the account each Project already picked"}
      >
        <Select<Settings["account"]>
          label="Account"
          width={180}
          value={settings.account}
          options={[
            { value: "least-used", label: "Least used today" },
            { value: "project", label: "The Project's account" },
          ]}
          onChange={(account) => save({ account })}
        />
      </Row>
    </Group>
  );
}

function AutopilotGroup({ settings, save }: { settings: Settings; save: Save }) {
  return (
    <Group
      title="Autopilot"
      footer={
        settings.autopilot === "off" ? undefined : (
          <span className="flex items-start gap-2">
            <span className="flex pt-px text-orange">
              <Icon icon={ShieldAlertIcon} size={14} />
            </span>
            Always asks you before merging, pushing to main, deleting, deploying, paying or messaging someone.
          </span>
        )
      }
    >
      <Row
        label="Answer threads for me"
        description={
          settings.autopilot === "answer"
            ? "Answers in the tasks it started and notes why. You can undo any answer."
            : settings.autopilot === "ask"
              ? "Proposes an answer and waits for your OK."
              : "Every question and approval waits for you."
        }
      >
        <Select<AutopilotMode>
          label="Answer threads for me"
          width={180}
          value={settings.autopilot}
          options={(Object.keys(AUTOPILOT_TITLES) as AutopilotMode[]).map((mode) => ({ value: mode, label: AUTOPILOT_TITLES[mode] }))}
          onChange={(autopilot) => save({ autopilot })}
        />
      </Row>
      {settings.autopilot !== "off" && (
        <Row label="Time to veto" description="How long it waits when unsure, so you can step in">
          <Select
            label="Time to veto"
            width={180}
            value={String(settings.vetoSeconds)}
            options={VETO_SECONDS.map((seconds) => ({ value: String(seconds), label: VETO_TITLES[seconds] ?? `${seconds} seconds` }))}
            onChange={(value) => save({ vetoSeconds: Number(value) })}
          />
        </Row>
      )}
    </Group>
  );
}

function SidebarGroup({ settings, save }: { settings: Settings; save: Save }) {
  return (
    <Group title="Sidebar and notifications">
      <Row label="Notify me when a task needs me" description="Approvals and questions from any task">
        <SettingCheckbox label="Notify me when a task needs me" checked={settings.notify} onChange={(notify) => save({ notify })} />
      </Row>
      <Row label="Keep task Chats out of the sidebar" description="Move one there from its card or its Chat">
        <SettingCheckbox label="Keep task Chats out of the sidebar" checked={settings.hideTaskChats} onChange={(hideTaskChats) => save({ hideTaskChats })} />
      </Row>
      <Row label="Show the board" description="Adds a Chat and Board switch to Angelo's page">
        <SettingCheckbox label="Show the board" checked={!settings.boardHidden} onChange={(shown) => save({ boardHidden: !shown })} />
      </Row>
    </Group>
  );
}

function LookGroup({ settings, save, onOpenKeybindings }: { settings: Settings; save: Save; onOpenKeybindings?: () => void }) {
  const shortcut = useShortcutLabel("orchestrator.open");
  return (
    <Group title="Look and shortcut">
      <Row label="Name" description="Up to 40 characters">
        <NameField key={settings.name} name={settings.name} onSave={(name) => save({ name })} />
      </Row>
      <Row label="Avatar" description="From Open Bot Avatar">
        <div role="radiogroup" aria-label="Mascot avatar" className="flex flex-wrap gap-1">
          {MASCOT_AVATARS.map((avatar) => (
            <button
              key={avatar.id}
              type="button"
              role="radio"
              aria-checked={settings.mascotAvatar === avatar.id}
              aria-label={avatar.name}
              title={avatar.name}
              data-mascot-avatar={avatar.id}
              onClick={() => save({ mascotAvatar: avatar.id })}
              className={`grid size-8 place-items-center rounded-control transition-[box-shadow,background-color] duration-fast hover:bg-hover ${settings.mascotAvatar === avatar.id ? "ring-2 ring-ink ring-offset-1 ring-offset-surface" : ""}`}
            >
              <Mascot size={24} color={settings.mascotColor} avatar={avatar.id} still />
            </button>
          ))}
        </div>
      </Row>
      <Row label="Color">
        <div role="radiogroup" aria-label="Mascot color" className="flex gap-2.5">
          {MASCOT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={settings.mascotColor === color}
              aria-label={color}
              onClick={() => save({ mascotColor: color })}
              className={`size-5 rounded-full shadow-hairline transition-shadow ${settings.mascotColor === color ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
              style={{ background: color }}
            />
          ))}
        </div>
      </Row>
      <Row label="Open from anywhere" description="Drops the box over any Chat">
        <span className="flex items-center gap-2">
          {shortcut ? <ShortcutKeys shortcut={shortcut} /> : <span className="text-12 text-ink-3">No shortcut</span>}
          {onOpenKeybindings && (
            <Button variant="quiet" size={28} onClick={onOpenKeybindings}>
              Change
            </Button>
          )}
        </span>
      </Row>
    </Group>
  );
}

function OrchestratorForm({
  settings,
  models,
  onOpenKeybindings,
  onOpenMemory,
}: {
  settings: Settings;
  models: ModelOption[];
  onOpenKeybindings?: () => void;
  onOpenMemory: () => void;
}) {
  const { error, save } = useSave();
  return (
    <>
      <InlineError size={12} className="mt-3 px-1">
        {error}
      </InlineError>
      <section data-orchestrator-header className="mt-4 flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
        <Mascot size={40} color={settings.mascotColor} avatar={settings.mascotAvatar} followPointer />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-15 font-semibold text-ink">{settings.name}</span>
          <span className="text-12 text-ink-3">
            One box for every Project: it picks the Project, role, model and account, then runs the work as a Chat. Off keeps your tasks.
          </span>
        </span>
        <SettingCheckbox label="Turn on Angelo" checked={settings.enabled} onChange={(enabled) => save({ enabled })} />
      </section>
      {!settings.enabled && <p className="px-1 pt-3 text-12 text-ink-3">Turn Angelo on to change the settings below.</p>}
      <div data-orchestrator-options inert={!settings.enabled} className={`transition-opacity duration-base ${settings.enabled ? "" : "opacity-40"}`}>
        <StartingTasksGroup settings={settings} save={save} />
        <Group title="Stepping into Chats">
          <Row
            label="Suggest separate work in Chats"
            description="When an agent finds work outside its Chat, Angelo offers to take it as a separate task. You approve each suggestion."
          >
            <SettingCheckbox
              label="Suggest separate work in Chats"
              checked={!!settings.suggestSeparateWorkInChats}
              onChange={(suggestSeparateWorkInChats) => save({ suggestSeparateWorkInChats })}
            />
          </Row>
          <Row label="Which Chats">
            <Select<Settings["suggestionScope"]>
              label="Which Chats"
              width={180}
              disabled={!settings.suggestSeparateWorkInChats}
              value={settings.suggestionScope ?? "personal"}
              options={[
                { value: "personal", label: "Chats I work in" },
                { value: "all", label: "Every Chat" },
              ]}
              onChange={(suggestionScope) => save({ suggestionScope })}
            />
          </Row>
          <BabysitSidebarRows settings={settings} save={save} />
        </Group>
        <BabysittingGroup settings={settings} save={save} />
        <IdeasGroup settings={settings} save={save} />
        <RoutingGroup settings={settings} models={models} save={save} />
        <AutopilotGroup settings={settings} save={save} />
        <SidebarGroup settings={settings} save={save} />
        <LookGroup settings={settings} save={save} onOpenKeybindings={onOpenKeybindings} />
        <OrchestratorVoiceSettings settings={settings} save={save} />
        <OrchestratorProjectsSettings settings={settings} save={save} memory={<OrchestratorMemoryRow onOpen={onOpenMemory} />} />
        <OrchestratorRolesSettings settings={settings} models={models} save={save} />
        <ComputersGroup settings={settings} save={save} />
      </div>
    </>
  );
}

function PageTitle({ trail, back, onBack }: { trail: string[]; back: string; onBack: () => void }) {
  return (
    <SettingsTitle
      back={<IconButton label={back} icon={ArrowLeft01Icon} onClick={onBack} />}
      title={
        <>
          {trail.map((part, index) => (
            <span key={part} className="flex items-center gap-2">
              {index > 0 && (
                <span className="text-ink-3">
                  <Icon icon={ArrowRight01Icon} size={16} />
                </span>
              )}
              <span className={index < trail.length - 1 ? "text-ink-3" : ""}>{part}</span>
            </span>
          ))}
        </>
      }
    />
  );
}

export function OrchestratorSettingsPage({ models, onBack, onOpenKeybindings }: { models: ModelOption[]; onBack: () => void; onOpenKeybindings?: () => void }) {
  const { settings, loaded } = useOrchestrator();
  const [page, setPage] = useState<"main" | "memory">("main");
  if (page === "memory")
    return (
      <div data-orchestrator-memory-page>
        <PageTitle trail={["Angelo", "Memory"]} back="Back to Angelo" onBack={() => setPage("main")} />
        <OrchestratorMemorySettings />
      </div>
    );
  return (
    <div data-orchestrator-settings-page>
      <PageTitle trail={["Church", "Angelo"]} back="Back to Church" onBack={onBack} />
      {loaded && <OrchestratorForm settings={settings} models={models} onOpenKeybindings={onOpenKeybindings} onOpenMemory={() => setPage("memory")} />}
    </div>
  );
}
