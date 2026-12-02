import { useMemo } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { CLEANUP_BUTTON } from "@milagre/shared/storage";
import { HardDriveIcon, RamMemoryIcon } from "@hugeicons/core-free-icons";
import { BREAKDOWN_TITLE, MEASURING_TOOLTIP, UNREADABLE, partOpacity, resourceGauges, type ResourceGauge } from "@milagre/shared/computer-resources";
import { useSession } from "../../session";
import { useComputerStatus } from "../../use-computer-status";
import { useComputerResources } from "../../computer-resources-group";
import { ComputerIdleCard } from "../../computer-idle-card";
import { ComputerDiskCard } from "../../computer-disk-card";
import { ComputerAutomaticCard, useHostClient, useHostComputerSettings } from "../../computer-automatic-card";
import { Icon } from "../../icons";
import { ErrorNotice, PageScroll, PillButton, useStyles } from "../../ui";
import { useTheme } from "../../theme";
import { radius, space, type } from "../../design-tokens";

function PartsCard({ gauge, onCleanup }: { gauge: ResourceGauge; onCleanup?: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { gap: 12, paddingVertical: 16 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Icon icon={gauge.kind === "memory" ? RamMemoryIcon : HardDriveIcon} tone="ink2" size={20} />
        <Text style={{ color: colors.accent, fontSize: type.title3, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{gauge.milagre ?? "—"}</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: colors.ink3, fontSize: type.subheadline }}>
          {gauge.context}
        </Text>
        {gauge.refreshing ? <ActivityIndicator size="small" color={colors.ink3} accessibilityLabel={MEASURING_TOOLTIP} /> : null}
      </View>
      {gauge.measuring ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.xs }}>
          <ActivityIndicator size="small" color={colors.ink3} />
          <Text style={{ color: colors.ink3, fontSize: type.subheadline }}>{MEASURING_TOOLTIP}…</Text>
        </View>
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: 2, height: 8, borderRadius: radius.full, overflow: "hidden" }}>
            {gauge.parts.map((part, index) => (
              <View key={part.kind} style={{ flex: part.portion, backgroundColor: colors.accent, opacity: partOpacity(index) }} />
            ))}
          </View>
          {gauge.parts.map((part, index) => (
            <View
              key={part.kind}
              accessible
              accessibilityLabel={`${part.label}, ${part.value}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 28 }}
            >
              <View style={{ width: 10, height: 10, borderRadius: radius.chip, backgroundColor: colors.accent, opacity: partOpacity(index) }} />
              <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.body }}>
                {part.label}
              </Text>
              <Text style={{ color: colors.ink3, fontSize: type.body, fontVariant: ["tabular-nums"] }}>{part.value}</Text>
            </View>
          ))}
        </>
      )}
      {onCleanup ? <PillButton title={CLEANUP_BUTTON} variant="secondary" onPress={onCleanup} /> : null}
    </View>
  );
}

function ComputersOffCard({ onTurnOn }: { onTurnOn: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { gap: 12, paddingVertical: 16 }]}>
      <Text style={{ color: colors.ink2, fontSize: type.body }}>What is idle, the disk clean up and the automatic part are off on this computer.</Text>
      <PillButton title="Turn on" variant="secondary" onPress={onTurnOn} />
    </View>
  );
}

export default function ComputerUsageScreen() {
  const { colors } = useTheme();
  const session = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const host = session.hosts.find((saved) => saved.id === id);
  const hosts = useMemo(() => (host ? [host] : []), [host]);
  const status = useComputerStatus(hosts);
  const online = host ? status[host.id] !== "offline" : false;
  const { resources, error } = useComputerResources(host, online);
  const gauges = resources && online ? resourceGauges(resources) : null;
  const computers = useHostComputerSettings(useHostClient(host), online);
  const on = computers.settings?.enabled === true;
  return (
    <>
      <Stack.Screen options={{ title: BREAKDOWN_TITLE }} />
      <PageScroll>
        {!online ? (
          <Text style={{ color: colors.ink3, fontSize: type.subheadline, paddingVertical: 16 }}>Offline</Text>
        ) : gauges ? (
          <View style={{ gap: space.section }}>
            {on ? <ComputerIdleCard host={host} online={online} /> : null}
            <PartsCard gauge={gauges.memory} />
            {on ? (
              <>
                <ComputerDiskCard host={host} online={online} />
                <ComputerAutomaticCard host={host} online={online} />
              </>
            ) : computers.settings ? (
              <ComputersOffCard onTurnOn={() => computers.save({ enabled: true })} />
            ) : null}
            {gauges.disk ? (
              <PartsCard gauge={gauges.disk} onCleanup={host ? () => router.push({ pathname: "/computer-cleanup", params: { id: host.id } }) : undefined} />
            ) : null}
          </View>
        ) : error || resources ? (
          <ErrorNotice message={error || UNREADABLE} />
        ) : (
          <ActivityIndicator color={colors.ink3} style={{ marginTop: 24 }} />
        )}
      </PageScroll>
    </>
  );
}
