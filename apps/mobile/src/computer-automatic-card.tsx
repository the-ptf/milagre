import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { COMPUTER_DEFAULTS, type ComputerSettings } from "@milagre/shared/computer-settings";
import { pausesBusyProcesses } from "@milagre/shared/computer-resources";
import { createClient } from "./client";
import { relayRuntime } from "./relay-native";
import { CheckRow, PillButton, useStyles } from "./ui";
import { useTheme } from "./theme";
import { type } from "./design-tokens";
import type { SavedHost } from "./hosts-store";

const FLAGS: { key: "autoClean" | "autoPause" | "notifyMemory" | "diskAuto" | "notifyDisk" | "backgroundPriority"; title: string; subtitle: string }[] = [
  {
    key: "autoClean",
    title: "Clean up automatically",
    subtitle: "Stops idle Chats and processes with no Chat, 30 s past Clean up. A running turn is never stopped.",
  },
  {
    key: "autoPause",
    title: "Pause or stop busy things automatically",
    subtitle: "A Terminal or preview site nobody is looking at, when the processor stays high.",
  },
  { key: "notifyMemory", title: "Notify me when memory passes Warn", subtitle: "One notification. Not again until it drops back." },
  { key: "diskAuto", title: "Clear caches when disk is low", subtitle: "Only items that come back on their own." },
  { key: "notifyDisk", title: "Notify me when 20 GB or more can go", subtitle: "Checked once a day. Nothing is removed without you." },
  { key: "backgroundPriority", title: "Background priority for Chats you aren't viewing", subtitle: "Where the computer supports it." },
];

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (next: number) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text style={{ flex: 1, color: colors.ink, fontSize: type.body }}>{label}</Text>
      <PillButton title="−" size="small" variant="secondary" accessibilityLabel={`Lower ${label}`} onPress={() => onChange(value - 5)} />
      <Text style={{ width: 48, textAlign: "center", color: colors.ink, fontSize: type.body, fontVariant: ["tabular-nums"] }}>{value}%</Text>
      <PillButton title="+" size="small" variant="secondary" accessibilityLabel={`Raise ${label}`} onPress={() => onChange(value + 5)} />
    </View>
  );
}

type SettingsClient = Pick<ReturnType<typeof createClient>, "call">;

/** A computer's Computers settings, read from and saved on its host. `null` until read. */
export function useHostComputerSettings(client: SettingsClient | null, online: boolean) {
  const [settings, setSettings] = useState<ComputerSettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!online || !client) return;
    void client.call<ComputerSettings>("computer:settings:read", []).then(setSettings, (failure: Error) => setError(failure.message));
  }, [client, online]);
  const save = useCallback(
    (patch: Partial<ComputerSettings>) => {
      if (!client) return;
      setSettings((current) => (current ? { ...current, ...patch } : current));
      void client.call<ComputerSettings>("computer:settings:save", [patch]).then(setSettings, (failure: Error) => setError(failure.message));
    },
    [client],
  );
  return { settings, error, save };
}

export const useHostClient = (host: SavedHost | undefined) => useMemo(() => (host ? createClient(host, fetch, 5000, relayRuntime) : null), [host]);

/** Automatic on the phone: Warn and Clean up, and the checkboxes. Kept per computer, on that computer's host. */
export function ComputerAutomaticCard({ host, online, platform }: { host: SavedHost | undefined; online: boolean; platform?: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { settings, error, save } = useHostComputerSettings(useHostClient(host), online);
  if (!online || !settings) return null;
  const tracked = pausesBusyProcesses(platform);
  return (
    <View style={[styles.card, { gap: 12, paddingVertical: 16 }]}>
      <Text style={{ color: colors.ink, fontSize: type.title3, fontWeight: "600" }}>Automatic</Text>
      <Stepper label="Warn at" value={settings.warn} onChange={(warn) => save({ warn })} />
      <Stepper label="Clean up at" value={settings.cleanup} onChange={(cleanup) => save({ cleanup })} />
      {tracked ? (
        <Stepper label="Pause at (processor)" value={settings.pauseCpu} onChange={(pauseCpu) => save({ pauseCpu: Math.min(95, Math.max(50, pauseCpu)) })} />
      ) : null}
      {settings.autoPause && tracked ? (
        <>
          <CheckRow kind="radio" compact title="Pause, then resume" checked={settings.pauseAction === "pause"} onPress={() => save({ pauseAction: "pause" })} />
          <CheckRow kind="radio" compact title="Stop for good" checked={settings.pauseAction === "stop"} onPress={() => save({ pauseAction: "stop" })} />
        </>
      ) : null}
      {FLAGS.filter((flag) => tracked || flag.key !== "autoPause").map((flag) => (
        <CheckRow
          key={flag.key}
          kind="checkbox"
          compact
          title={flag.title}
          subtitle={flag.subtitle}
          checked={settings[flag.key]}
          onPress={() => save({ [flag.key]: !settings[flag.key] })}
        />
      ))}
      <PillButton title="Reset thresholds" variant="plain" onPress={() => save({ warn: COMPUTER_DEFAULTS.warn, cleanup: COMPUTER_DEFAULTS.cleanup })} />
      {error ? <Text style={{ color: colors.red, fontSize: type.footnote }}>{error}</Text> : null}
    </View>
  );
}
