import { useState } from "react";
import { COMPUTER_DEFAULTS, memoryPercent, normalizeComputerSettings, type ComputerSettings } from "@milagre/shared/computer-settings";
import type { ComputerResources } from "@milagre/shared/computer-resources";
import { useComputerSettings } from "../../lib/use-computer";
import type { MilagreBridge } from "../../electron";
import { ContextBar } from "../ContextBar";
import { SettingCheckbox } from "../primitives/Checkbox";
import { RangeSlider } from "../primitives/RangeSlider";
import { Segmented } from "../primitives/Segmented";
import { Select } from "../primitives/Select";
import { Group, Row } from "../settings/SettingsGroup";

const NAMES = { noun: "Memory", first: "Warn", second: "Clean up" };
const IDLE_OPTIONS = [
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
];

/** Settings › a computer › Automatic. Thresholds and the rest are kept per computer, on that computer's host. */
export function ComputerAutomatic({
  bridge,
  name,
  here,
  resources,
}: {
  bridge: MilagreBridge;
  name: string;
  here: boolean;
  resources: ComputerResources | null;
}) {
  const { settings, ready, error, save } = useComputerSettings(bridge);
  const [draft, setDraft] = useState<ComputerSettings | null>(null);
  const shown = draft ?? settings;
  const used = resources ? (memoryPercent(resources.memory) ?? 0) : 0;
  const commit = () => {
    if (!draft) return;
    void save({ warn: draft.warn, cleanup: draft.cleanup });
    setDraft(null);
  };
  const mac = (resources?.platform ?? "darwin") === "darwin";
  return (
    <Group title={`Automatic on ${name}`}>
      <div data-computer-thresholds className="grid gap-1 px-4 py-3">
        <div className="flex items-center justify-between gap-6">
          <div className="grid gap-0.5">
            <span className="text-13 font-medium text-ink">Memory thresholds</span>
            <span className="text-12 text-ink-3">Drag either marker. The checkbox turns automatic clean up on or off.</span>
          </div>
          <SettingCheckbox label="Automatic clean up" disabled={!ready} checked={settings.autoClean} onChange={(autoClean) => void save({ autoClean })} />
        </div>
        <div className="relative mt-2" onPointerUp={commit} onBlur={commit}>
          <ContextBar percent={used} settings={{ buttonThreshold: shown.warn, autoThreshold: shown.cleanup }} names={NAMES} editable />
          <div className="absolute inset-0">
            <RangeSlider
              variant="context"
              label="Warn at"
              value={shown.warn}
              min={0}
              max={100}
              disabled={!ready}
              onValueChange={(warn) => setDraft(normalizeComputerSettings({ ...shown, warn: Math.min(warn, 90) }))}
              secondary={{
                label: "Clean up at",
                value: shown.cleanup,
                min: 0,
                max: 100,
                disabled: !ready,
                onValueChange: (cleanup) => setDraft(normalizeComputerSettings({ ...shown, cleanup })),
              }}
            />
          </div>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-4 text-12 text-ink-3">
          <span>
            <b className="font-medium text-orange-ink">Warn</b>: the toolbar item turns orange{settings.notifyMemory ? " and you get one notification" : ""}.
          </span>
          <span>
            <b className="font-medium text-ink">Clean up</b>: stops idle Chats and processes with no Chat, after 30 s past it. A running turn is never stopped.
          </span>
        </div>
      </div>
      <Row label="Notify me when memory passes Warn" description="One notification with Free up in it. Not again until it drops back.">
        <SettingCheckbox
          label="Notify me when memory passes Warn"
          disabled={!ready}
          checked={settings.notifyMemory}
          onChange={(notifyMemory) => void save({ notifyMemory })}
        />
      </Row>
      <Row label="Chats count as idle after" description="No turn, not in view, and no sound from their terminals for this long.">
        <Select<string>
          label="Idle for at least"
          width={160}
          value={String(settings.idleMinutes)}
          options={IDLE_OPTIONS}
          onChange={(value) => void save({ idleMinutes: Number(value) as ComputerSettings["idleMinutes"] })}
        />
      </Row>
      <Row
        label="Background priority for Chats you aren't viewing"
        description={mac ? "Their agents run at background priority so the Chat in view keeps the CPU." : "Not supported on this computer's system yet."}
      >
        <SettingCheckbox
          label="Background priority"
          disabled={!ready || !mac}
          checked={settings.backgroundPriority && mac}
          onChange={(backgroundPriority) => void save({ backgroundPriority })}
        />
      </Row>
      <Row
        label="Start new Chats where there is room"
        description="When a computer passes its warning, new Chats and Orchestrator tasks start on the one with the most free memory."
      >
        <SettingCheckbox
          label="Start new Chats where there is room"
          disabled={!ready}
          checked={settings.startWhereRoom}
          onChange={(startWhereRoom) => void save({ startWhereRoom })}
        />
      </Row>
      {here && (
        <Row label="Memory in the toolbar" description="Beside Routines. Click it to see every computer and free up memory.">
          <Segmented<ComputerSettings["toolbar"]>
            label="Toolbar style"
            value={settings.toolbar}
            options={[
              { value: "full", label: "Full" },
              { value: "minimal", label: "Minimal" },
              { value: "off", label: "Off" },
            ]}
            onChange={(toolbar) => void save({ toolbar })}
          />
        </Row>
      )}
      <div className="flex items-center justify-between gap-3 px-4 py-2 text-12 text-ink-3">
        <span>Clean up stays at least 5% above Warn. Only what Milagre started is ever stopped.</span>
        <button
          type="button"
          disabled={!ready}
          className="text-accent-ink"
          onClick={() => void save({ warn: COMPUTER_DEFAULTS.warn, cleanup: COMPUTER_DEFAULTS.cleanup })}
        >
          Reset to defaults
        </button>
      </div>
      {error && (
        <p role="alert" className="px-4 pb-3 text-12 text-red-ink">
          {error}
        </p>
      )}
    </Group>
  );
}
