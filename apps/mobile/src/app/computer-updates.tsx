import { useContext, useEffect, useSyncExternalStore } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { router } from "expo-router";
import { actionable, blocksInstall, offerId, running, tools, updateAction, type Offer } from "@milagre/shared/computer-updates";
import { PhoneUpdates } from "../phone-updates";
import { Alert02Icon, Cancel01Icon, Clock01Icon, ComputerIcon, Download04Icon, RefreshIcon, Tick02Icon } from "../icon-data";
import { Icon, ProviderLogo, SpinnerRing } from "../icons";
import { MilagreMark } from "../activity-source";
import { CircleButton, HeaderButton, PillButton, SheetHeader, useSheetBottomInset, useStyles } from "../ui";
import { duration, type } from "../design-tokens";
import { useTheme } from "../theme";

const layout = LinearTransition.duration(duration.slow).reduceMotion(ReduceMotion.System);
const exit = FadeOut.duration(duration.fast).reduceMotion(ReduceMotion.System);
const horizontal = { flexDirection: "row", alignItems: "center" } as const;

function Actions({ rows, name, disabled, tool }: { rows: Offer[]; name: string; disabled: boolean; tool?: Offer["tool"] }) {
  const store = useContext(PhoneUpdates);
  const first = rows[0];
  if (!first) return null;
  const retry = rows.every((r) => r.status === "failed");
  return (
    <View style={horizontal}>
      <HeaderButton label={`Dismiss ${name} for 48 hours`} icon={Clock01Icon} iconSize={16} onPress={() => store.snooze(first.host, tool)} />
      <HeaderButton
        label={`${retry ? "Retry" : "Update"} ${name}`}
        icon={retry ? RefreshIcon : Download04Icon}
        iconSize={18}
        disabled={disabled}
        onPress={() => void store.update(rows)}
      />
    </View>
  );
}

function ToolRow({ row, disabled }: { row: Offer; disabled: boolean }) {
  const { colors } = useTheme();
  const name = tools[row.tool];
  return (
    <Animated.View exiting={exit} layout={layout} style={[horizontal, { paddingLeft: 20, minHeight: 56, gap: 8 }]}>
      {row.tool === "milagre" ? <MilagreMark size={16} /> : <ProviderLogo provider={row.tool} />}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={horizontal}>
          <Text style={{ color: colors.ink, fontSize: type.subheadline, flexShrink: 1 }}>{name}</Text>
          {row.status === "failed" && (
            <HeaderButton
              label={`Why ${name} failed`}
              icon={Alert02Icon}
              iconSize={16}
              onPress={() => Alert.alert(`${name} update failed`, row.error || "Try again.")}
            />
          )}
        </View>
        <Text selectable style={{ color: colors.ink3, fontSize: type.caption1, fontVariant: ["tabular-nums"] }}>
          {row.from} → {row.version}
        </Text>
      </View>
      {actionable(row) ? (
        <Actions name={name} rows={[row]} tool={row.tool} disabled={disabled} />
      ) : row.status === "done" ? (
        <Animated.View entering={FadeIn.duration(duration.base).reduceMotion(ReduceMotion.System)} style={[horizontal, { gap: 4 }]}>
          <Icon icon={Tick02Icon} tone="green" size={16} />
          <Text style={{ color: colors.greenInk, fontSize: type.footnote }}>Updated</Text>
        </Animated.View>
      ) : row.status === "queued" ? (
        <Text style={{ color: colors.ink3, fontSize: type.footnote }}>Queued</Text>
      ) : (
        <View accessibilityLabel="Updating" style={[horizontal, { gap: 4 }]}>
          <SpinnerRing size={16} />
          {row.percent != null && <Text style={{ color: colors.ink2, fontSize: type.footnote }}>{row.percent}%</Text>}
        </View>
      )}
    </Animated.View>
  );
}

export default function ComputerUpdatesScreen() {
  const store = useContext(PhoneUpdates);
  const groups = useSyncExternalStore(store.subscribe, store.snapshot);
  const styles = useStyles();
  const { colors } = useTheme();
  const bottom = useSheetBottomInset();
  const rows = groups.flatMap((g) => g.rows);
  const { pending, busy, label } = updateAction(rows);
  useEffect(() => {
    if (!groups.length) router.back();
  }, [groups.length]);
  if (!groups.length) return null;
  return (
    <View style={[styles.screen, { paddingBottom: bottom + 12 }]}>
      <SheetHeader title="Updates" trailing={<CircleButton label="Close updates" icon={Cancel01Icon} onPress={() => router.back()} />} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {groups.map(({ target, rows: items }, index) => (
          <Animated.View key={target.id} layout={layout} exiting={exit} style={{ paddingVertical: 6 }}>
            {index > 0 && <View style={styles.separator} />}
            <View style={[horizontal, { minHeight: 44, gap: 8 }]}>
              <Icon icon={ComputerIcon} size={18} tone="ink2" />
              <Text numberOfLines={1} style={{ flex: 1, fontSize: type.callout, fontWeight: "600", color: colors.ink }}>
                {target.name}
              </Text>
              {!items.some(running) && <Actions rows={items.filter(actionable)} name={target.name} disabled={false} />}
            </View>
            {items.map((row) => (
              <ToolRow key={offerId(row)} row={row} disabled={items.some(blocksInstall)} />
            ))}
          </Animated.View>
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
        <PillButton title={label} disabled={busy || !pending.length} onPress={() => void store.update(pending)} />
      </View>
    </View>
  );
}
