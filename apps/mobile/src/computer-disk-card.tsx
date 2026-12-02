import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Text, View } from "react-native";
import { formatDisk } from "@milagre/shared/computer-resources";
import { createClient } from "./client";
import { relayRuntime } from "./relay-native";
import { CheckRow, PillButton, useStyles } from "./ui";
import { useTheme } from "./theme";
import { type } from "./design-tokens";
import type { SavedHost } from "./hosts-store";

type Item = { id: string; group: "safe" | "review"; title: string; detail: string; bytes: number; on: boolean; lock: string | null };
type Check = { items: Item[]; checkedAt: number | null; canGo: number; history: { thisMonth: number; lastClean: number | null } };
type Clean = Check & { freed: number; trashed: number; results: { id: string; trashed?: boolean }[] };

/** Using disk on the phone: what can go, checked by the rules on that computer, with Clean up and Undo. Nothing is removed unless checked. */
export function ComputerDiskCard({ host, online }: { host: SavedHost | undefined; online: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const client = useMemo(() => (host ? createClient(host, fetch, 5000, relayRuntime) : null), [host]);
  const [check, setCheck] = useState<Check | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const show = useCallback((next: Check) => {
    setCheck(next);
    setPicked(Object.fromEntries(next.items.map((item) => [item.id, item.on && !item.lock])));
  }, []);
  const load = useCallback(
    async (fresh: boolean) => {
      if (!client) return;
      try {
        show(await client.call<Check>("computer:disk:check", [{ fresh }]));
      } catch (failure) {
        setNotice((failure as Error).message);
      }
    },
    [client, show],
  );
  useFocusEffect(
    useCallback(() => {
      if (online) void load(false);
    }, [online, load]),
  );
  if (!online || !check) return null;
  const chosen = check.items.filter((item) => picked[item.id] && !item.lock);
  async function clean() {
    if (!client) return;
    setBusy(true);
    try {
      const result = await client.call<Clean>("computer:disk:clean", [{ ids: chosen.map((item) => item.id) }]);
      show(result);
      const moved = result.results.filter((entry) => entry.trashed).map((entry) => entry.id);
      setUndo(moved);
      setNotice(
        `Freed ${formatDisk(result.freed)}.${moved.length ? ` ${formatDisk(result.trashed)} moved to Trash; that frees space once it is emptied.` : ""}`,
      );
    } catch (failure) {
      setNotice((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function putBack() {
    if (!client) return;
    setBusy(true);
    try {
      show(await client.call<Check & { restored: string[] }>("computer:disk:undo", [{ ids: undo }]));
      setUndo([]);
      setNotice("Put back.");
    } catch (failure) {
      setNotice((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[styles.card, { gap: 12, paddingVertical: 16 }]}>
      <Text style={{ color: colors.ink, fontSize: type.title3, fontWeight: "600" }}>Using disk · {formatDisk(check.canGo)} can go</Text>
      {check.items.length === 0 ? <Text style={{ color: colors.ink3, fontSize: type.subheadline }}>Nothing to clean.</Text> : null}
      {check.items.map((item) => (
        <CheckRow
          key={item.id}
          kind="checkbox"
          compact
          title={item.title}
          subtitle={`${item.lock ? `${item.lock} · skipped` : item.detail} · ${formatDisk(item.bytes)}${item.group === "review" ? " · to Trash" : ""}`}
          checked={Boolean(picked[item.id]) && !item.lock}
          disabled={Boolean(item.lock)}
          onPress={() => setPicked((current) => ({ ...current, [item.id]: !current[item.id] }))}
        />
      ))}
      <PillButton
        title={chosen.length ? `Clean up ${chosen.length} · ${formatDisk(chosen.reduce((sum, item) => sum + item.bytes, 0))}` : "Nothing selected"}
        variant="secondary"
        destructive
        disabled={!chosen.length || busy}
        loading={busy}
        onPress={() => void clean()}
      />
      {undo.length ? <PillButton title="Undo" variant="plain" onPress={() => void putBack()} /> : null}
      <Text style={{ color: colors.ink3, fontSize: type.footnote }}>
        {notice || `Freed ${formatDisk(check.history.thisMonth)} this month. Caches are deleted; installers and idle build folders go to the Trash.`}
      </Text>
    </View>
  );
}
