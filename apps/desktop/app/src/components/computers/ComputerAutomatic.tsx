import { useState } from "react";
import { ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon, RamMemoryIcon, Search01Icon, TimeScheduleIcon } from "@hugeicons/core-free-icons";
import { COMPUTER_DEFAULTS, memoryPercent } from "@milagre/shared/computer-settings";
import { formatDisk, tracksProcesses, type ComputerResources } from "@milagre/shared/computer-resources";
import { useComputerSettings } from "../../lib/use-computer";
import type { MilagreBridge } from "../../electron";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Icon } from "../primitives/Icon";
import { RangeSlider } from "../primitives/RangeSlider";
import { MemoryThresholds } from "./MemoryThresholds";
import { PauseActionChoice } from "./PauseActionChoice";
import { ProcessorLimit } from "./ProcessorLimit";
import { Select } from "../primitives/Select";
import { Group, Row } from "../settings/SettingsGroup";

const IDLE_OPTIONS = [
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
];
const BUILT_IN = [
  ["~/Pictures/Photos Library.photoslibrary", "Managed by Photos"],
  ["~/Library/Keychains, Mail, Messages", "Managed by macOS"],
  ["~/Library/Application Support", "App databases and logins"],
  ["Xcode Archives, Docker volumes", "Shipped builds and container data"],
  ["Repos edited this week or with unpushed work", "Checked with git status"],
] as const;

function Block({ title, description, action, children }: { title: string; description: string; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-4 py-3">
      <div className="flex items-center justify-between gap-6">
        <div className="grid gap-0.5">
          <span className="text-13 font-medium text-ink">{title}</span>
          <span className="text-12 text-ink-3">{description}</span>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

/** The toolbar item as it will look beside Routines and Search, for the card that picks it. */
function StyleCard({ style, active, hot, percent, onPick }: { style: "full" | "minimal"; active: boolean; hot: boolean; percent: number; onPick: () => void }) {
  const pill = "flex h-7 items-center justify-center gap-1 rounded-control px-1.5 text-ink-2";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      data-toolbar-style={style}
      onClick={onPick}
      className={`flex flex-col gap-2 rounded-card border bg-surface px-4 py-3 text-left transition-[box-shadow,background-color] duration-fast hover:bg-hover ${active ? "border-ink ring-1 ring-inset ring-ink" : "border-line"}`}
    >
      <span aria-hidden className="flex items-center justify-center gap-1 rounded-control bg-field py-2">
        <span className={pill}>
          <Icon icon={TimeScheduleIcon} />
        </span>
        <span className={`${pill} ${style === "full" && hot ? "text-orange-ink" : ""}`}>
          <Icon icon={RamMemoryIcon} />
          {style === "full" && (
            <>
              <span className="block h-1 w-4 overflow-hidden rounded-full bg-line-strong">
                <span className="block h-full bg-current" style={{ width: `${percent}%` }} />
              </span>
              <span className="text-12 tabular-nums">{percent}%</span>
            </>
          )}
        </span>
        <span className={pill}>
          <Icon icon={Search01Icon} />
        </span>
      </span>
      <span className="grid gap-0.5">
        <span className="text-13 font-medium text-ink">{style === "full" ? "Full" : "Minimal"}</span>
        <span className="text-12 text-ink-3">{style === "full" ? "Bar and percent, orange past Warn" : "Icon only, same color as the others"}</span>
      </span>
    </button>
  );
}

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
  const [floorDraft, setFloorDraft] = useState<number | null>(null);
  const [protectedOpen, setProtectedOpen] = useState(false);
  const [adding, setAdding] = useState("");
  const used = resources ? (memoryPercent(resources.memory) ?? 0) : 0;
  const cpu = typeof resources?.cpu === "number" ? Math.round(resources.cpu * 100) : 0;
  const freeGb = resources?.disk ? Math.round(resources.disk.available / 1e9) : null;
  const commitFloor = () => {
    if (floorDraft === null) return;
    void save({ diskFloor: floorDraft });
    setFloorDraft(null);
  };
  const mac = (resources?.platform ?? "darwin") === "darwin";
  const tracked = tracksProcesses(resources?.platform);
  const show = settings.toolbar !== "off";
  const addPath = () => {
    const entry = adding.trim();
    if (entry && !settings.protectedPaths.includes(entry)) void save({ protectedPaths: [...settings.protectedPaths, entry] });
    setAdding("");
  };
  return (
    <Group title={`Automatic on ${name}`}>
      <Block
        title="Memory thresholds"
        description="Drag either marker."
        action={
          <SettingCheckbox label="Automatic clean up" disabled={!ready} checked={settings.autoClean} onChange={(autoClean) => void save({ autoClean })} />
        }
      >
        <div className="mt-2">
          <MemoryThresholds percent={used} settings={settings} ready={ready} save={save} />
        </div>
        <div className="mt-1 grid grid-cols-2 gap-4 text-12 text-ink-3">
          <span>
            <b className="font-medium text-orange-ink">Warn</b>: the toolbar item turns orange{settings.notifyMemory ? " and you get one notification" : ""}.
          </span>
          <span>
            <b className="font-medium text-ink">Clean up</b>: stops idle Chats and processes with no Chat, after 30 s past it. A running turn is never stopped.
          </span>
        </div>
      </Block>
      <Block
        title="Busy things"
        description={
          tracked ? "Pause or stop the busiest Terminal or preview site when the processor stays high." : "Not supported on this computer's system yet."
        }
        action={
          <SettingCheckbox
            label="Pause or stop busy things automatically"
            disabled={!ready || !tracked}
            checked={settings.autoPause && tracked}
            onChange={(autoPause) => void save({ autoPause })}
          />
        }
      >
        <div className="mt-2">
          <ProcessorLimit percent={cpu} settings={settings} ready={ready} save={save} />
        </div>
        <PauseActionChoice settings={settings} disabled={!ready || !settings.autoPause} save={save} />
        <span className="text-12 text-ink-3">
          Above {settings.pauseCpu}% for 30 s, one at a time, never one in view or with a turn running.
          {settings.pauseAction === "pause"
            ? " It resumes when the processor is 10 points lower for 30 s, or when you open its Chat."
            : " It closes for good."}{" "}
          You get a notification each time.
        </span>
      </Block>
      <Block
        title="Clear caches when disk is low"
        description={`Only "Comes back on its own" items. Anything under Review first always asks.`}
        action={
          <SettingCheckbox
            label="Clear caches when disk is low"
            disabled={!ready}
            checked={settings.diskAuto}
            onChange={(diskAuto) => void save({ diskAuto })}
          />
        }
      >
        <div data-disk-floor className={`mt-2 ${settings.diskAuto ? "" : "opacity-50"}`} onPointerUp={commitFloor} onBlur={commitFloor}>
          <RangeSlider
            label="Clear caches below"
            value={floorDraft ?? settings.diskFloor}
            min={5}
            max={100}
            step={5}
            disabled={!ready || !settings.diskAuto}
            onValueChange={setFloorDraft}
            formatValueText={(value) => `${value} GB`}
          />
          <div className="mt-1 flex justify-between text-11 tabular-nums text-ink-3">
            <span>5 GB</span>
            <span>
              Clears below {floorDraft ?? settings.diskFloor} GB{freeGb !== null ? ` · free now ${freeGb} GB` : ""}
            </span>
            <span>100 GB</span>
          </div>
        </div>
      </Block>
      <Row label="Notify me when memory passes Warn" description="One notification with Free up in it. Not again until it drops back.">
        <SettingCheckbox
          label="Notify me when memory passes Warn"
          disabled={!ready}
          checked={settings.notifyMemory}
          onChange={(notifyMemory) => void save({ notifyMemory })}
        />
      </Row>
      <Row label="Notify me when 20 GB or more can go" description="Checked once a day. Nothing is removed without you.">
        <SettingCheckbox
          label="Notify me when 20 GB or more can go"
          disabled={!ready}
          checked={settings.notifyDisk}
          onChange={(notifyDisk) => void save({ notifyDisk })}
        />
      </Row>
      <Row label="Chats count as idle after" description="No turn, not in view, and no sound from their terminals for this long.">
        <Select<string>
          label="Idle for at least"
          width={160}
          value={String(settings.idleMinutes)}
          options={
            IDLE_OPTIONS.some((option) => option.value === String(settings.idleMinutes))
              ? IDLE_OPTIONS
              : [
                  { value: String(settings.idleMinutes), label: `${settings.idleMinutes} ${settings.idleMinutes === 1 ? "minute" : "minutes"}` },
                  ...IDLE_OPTIONS,
                ]
          }
          onChange={(value) => void save({ idleMinutes: Number(value) })}
        />
      </Row>
      <Row
        label="Background priority for Chats you aren't viewing"
        description={mac ? "Their agents run at background priority so the Chat in view keeps the processor." : "Not supported on this computer's system yet."}
      >
        <SettingCheckbox
          label="Background priority"
          disabled={!ready || !mac}
          checked={settings.backgroundPriority && mac}
          onChange={(backgroundPriority) => void save({ backgroundPriority })}
        />
      </Row>
      {here && (
        <Block
          title="Memory in the toolbar"
          description="Beside Routines."
          action={<SettingCheckbox label="Show memory in the toolbar" checked={show} onChange={(on) => void save({ toolbar: on ? "full" : "off" })} />}
        >
          <div role="radiogroup" aria-label="Style" className={`mt-2 grid grid-cols-2 gap-3 ${show ? "" : "pointer-events-none opacity-50"}`}>
            {(["full", "minimal"] as const).map((style) => (
              <StyleCard
                key={style}
                style={style}
                active={settings.toolbar === style}
                hot={used >= settings.warn}
                percent={used}
                onPick={() => void save({ toolbar: style })}
              />
            ))}
          </div>
        </Block>
      )}
      <button
        type="button"
        data-protected-toggle
        aria-expanded={protectedOpen}
        onClick={() => setProtectedOpen(!protectedOpen)}
        className="flex min-h-12 w-full items-center justify-between gap-6 px-4 py-2 text-left hover:bg-hover/50"
      >
        <span className="grid gap-0.5">
          <span className="text-13 font-medium text-ink">Protected from Clean up</span>
          <span className="text-12 text-ink-3">Clean up and automatic cache clearing always skip these, even if you ask.</span>
        </span>
        <Icon icon={protectedOpen ? ArrowUp01Icon : ArrowDown01Icon} size={14} />
      </button>
      {protectedOpen && (
        <div data-protected-list className="grid gap-2 px-4 pb-3">
          {BUILT_IN.map(([place, why]) => (
            <div key={place} className="grid gap-0.5">
              <code className="truncate text-12 text-ink">{place}</code>
              <span className="text-12 text-ink-3">{why}</span>
            </div>
          ))}
          {settings.protectedPaths.map((place) => (
            <div key={place} className="flex items-center justify-between gap-2">
              <span className="grid min-w-0 gap-0.5">
                <code className="truncate text-12 text-ink">{place}</code>
                <span className="text-12 text-ink-3">Added by you</span>
              </span>
              <button
                type="button"
                aria-label={`Stop protecting ${place}`}
                className="flex size-6 items-center justify-center rounded-control text-ink-3 hover:bg-hover"
                onClick={() => void save({ protectedPaths: settings.protectedPaths.filter((entry) => entry !== place) })}
              >
                <Icon icon={Cancel01Icon} size={12} />
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              aria-label="Folder to protect"
              placeholder="~/Work/important"
              value={adding}
              onChange={(event) => setAdding(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && addPath()}
              className="h-8 min-w-0 flex-1 rounded-control bg-field px-2.5 text-12 text-ink outline-none ring-1 ring-line-strong focus-visible:ring-accent"
            />
            <button type="button" className="h-8 rounded-control px-3 text-12 font-medium text-ink shadow-btn hover:bg-hover" onClick={addPath}>
              Protect
            </button>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 px-4 py-2 text-12 text-ink-3">
        <span>
          Clean up stays at least 5% above Warn. Only what Milagre started is ever stopped.
          {resources?.disk ? ` ${formatDisk(resources.disk.available)} free on disk.` : ""}
        </span>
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
