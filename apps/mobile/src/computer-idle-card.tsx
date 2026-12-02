import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { formatMemory, type ComputerResources } from "@milagre/shared/computer-resources";
import { idleList, idleRow, sizeOf, usageLine } from "@milagre/shared/computer-items";
import { createClient } from "./client";
import { relayRuntime } from "./relay-native";
import { PillButton, useStyles } from "./ui";
import { useTheme } from "./theme";
import { space, type } from "./design-tokens";
import type { SavedHost } from "./hosts-store";

const REFRESH_MS = 5000;

/** What runs on a computer and what is idle there, with a button to close what is unused. The computer's own host closes it; running turns are never touched. */
export function ComputerIdleCard({ host, online }: { host: SavedHost | undefined; online: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const client = useMemo(() => (host ? createClient(host, fetch, 5000, relayRuntime) : null), [host]);
  const [resources, setResources] = useState<ComputerResources | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const read = useCallback(async () => {
    if (!client) return;
    try {
      setResources(await client.call<ComputerResources>("computer:resources:read", [{ items: true }]));
    } catch {
      setResources(null);
    }
  }, [client]);
  useFocusEffect(
    useCallback(() => {
      if (!online || !client) return;
      void read();
      const timer = setInterval(() => void read(), REFRESH_MS);
      return () => clearInterval(timer);
    }, [client, online, read]),
  );
  if (!online || !resources?.items) return null;
  const usage = usageLine(resources);
  const idle = idleList(resources.items);
  async function stopIdle() {
    if (!client) return;
    setBusy(true);
    try {
      const { freed } = await client.call<{ freed: number }>("computer:free", [{ ids: idle.map((item) => item.id), idleOnly: true }]);
      setNotice(`Freed ${formatMemory(freed)}.`);
      await read();
    } catch (failure) {
      setNotice((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[styles.card, { gap: 12, paddingVertical: 16 }]}>
      <Text style={{ color: colors.ink, fontSize: type.title3, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{usage.percent ?? "–"}% memory in use</Text>
      <Text style={{ color: colors.ink3, fontSize: type.subheadline, fontVariant: ["tabular-nums"] }}>
        {usage.used}
        {" in use"}
      </Text>
      {idle.map((item) => {
        const row = idleRow(item);
        return (
          <View
            key={row.id}
            accessible
            accessibilityLabel={`${row.title}, ${formatMemory(row.bytes)}`}
            style={{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 36 }}
          >
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.body }}>
                {row.title}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote }}>
                {row.detail}
              </Text>
            </View>
            <Text style={{ color: colors.ink2, fontSize: type.subheadline, fontVariant: ["tabular-nums"] }}>{formatMemory(row.bytes)}</Text>
          </View>
        );
      })}
      {idle.length > 0 ? (
        <>
          <PillButton
            title={`Free up ${formatMemory(sizeOf(idle))}`}
            variant="secondary"
            destructive
            disabled={busy}
            loading={busy}
            onPress={() => void stopIdle()}
          />
          <Text style={{ color: colors.ink3, fontSize: type.footnote }}>
            {notice || "Work in progress is left alone. Files stay safe. Assistants reopen when you message them."}
          </Text>
        </>
      ) : (
        <Text style={{ color: colors.ink3, fontSize: type.footnote }}>{notice || "Nothing to close right now."}</Text>
      )}
    </View>
  );
}
