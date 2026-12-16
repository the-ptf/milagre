import { type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { EdgeFade } from "./bottom-fade";
import { lineHeight, radius, space, type } from "./design-tokens";
import { DoneRow, TodayRow } from "./orchestrator-today-rows";
import { todayDate } from "./orchestrator-today.ts";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";
import { useOrchestratorToday } from "./use-orchestrator-today";
import { useTodayActions } from "./use-today-actions";
import { useTheme } from "./theme";
import { Clock01Icon, GitMergeIcon, Tick02Icon } from "./icon-data";
import { ShimmerText } from "./running-logo";
import { EmptyState, PageScroll, useStyles } from "./ui";

function TodayTitle({ date }: { date: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center" }}>
      <Text style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>Today</Text>
      <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{date}</Text>
    </View>
  );
}

function Section({
  title,
  count,
  loading,
  unavailable,
  empty,
  dot = false,
  children,
}: {
  title: string;
  loading: boolean;
  unavailable: boolean;
  empty: string;
  count: number;
  dot?: boolean;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const status = count ? "Refreshing…" : "Loading…";
  return (
    <View>
      <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", height: 32, paddingHorizontal: space.lg, gap: space.sm }}>
        {dot && count > 0 ? <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} /> : null}
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500" }}>
          {title}
          <Text style={{ color: colors.ink3, fontWeight: "400", fontVariant: ["tabular-nums"] }}>
            {unavailable ? (!loading && count ? "  ·  Some items unavailable" : "") : loading && !count ? "" : `  ${count}`}
          </Text>
        </Text>
        {loading && (
          <ShimmerText settledChildren={status} style={{ fontSize: type.footnote, color: colors.ink3 }}>
            {status}
          </ShimmerText>
        )}
      </View>
      {!count && !loading ? (
        <EmptyState title={unavailable ? "Temporarily unavailable" : empty} preview={{ icons: [GitMergeIcon, Clock01Icon, Tick02Icon], tone: "ink3" }} />
      ) : (
        <View
          style={{
            backgroundColor: colors.surface,
            boxShadow: colors.shadowCard,
            borderRadius: radius.card,
            borderCurve: "continuous",
            paddingVertical: space.xs,
            marginBottom: space.xl,
          }}
        >
          {count ? (
            <PageScroll
              style={{ maxHeight: 360, flexGrow: 0 }}
              contentContainerStyle={{ padding: 0, paddingBottom: 0, gap: 0 }}
              contentInsetAdjustmentBehavior="never"
            >
              {children}
            </PageScroll>
          ) : (
            <View style={{ padding: space.lg, gap: space.md }}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={{ height: 16, borderRadius: radius.chip, backgroundColor: colors.field, width: i === 1 ? "60%" : "80%" }} />
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function todayHeader(date: string) {
  return {
    title: "Today",
    headerTitle: () => <TodayTitle date={date} />,
  };
}

/** Angelo's Today on the phone: what needs the owner, what could go to Angelo, what it is on and what got done. */
export function OrchestratorTodayScreen() {
  const styles = useStyles();
  const headerHeight = useHeaderHeight();
  const { colors } = useTheme();
  const { today, activity, now, items, home, store, refresh, loading, unavailable, openOnGithub } = useOrchestratorToday();
  const listed = useOrchestratorProjects(home.client);
  const names = new Map(routableProjects(listed, home.recent).flatMap((project) => (project.name ? [[project.path, project.name] as const] : [])));
  const { perform, openRow } = useTodayActions({ items, home, store, refresh, openOnGithub });
  return (
    <View style={styles.screen}>
      <Stack.Screen options={todayHeader(todayDate(now))} />
      <PageScroll>
        <View style={{ paddingHorizontal: space.lg, gap: space.md, marginBottom: space.md }}>
          {activity.map(({ label, count, percent }, index) => (
            <View key={label} style={{ gap: space.xs }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ fontSize: type.footnote, color: colors.ink2 }}>{label}</Text>
                <Text style={{ fontSize: type.footnote, fontVariant: ["tabular-nums"], fontWeight: "600", color: colors.ink }}>
                  {!count && (index === 0 ? loading.done : loading.queue) ? "…" : (count?.toLocaleString() ?? "Unavailable")}
                </Text>
              </View>
              <View style={{ height: 4, borderRadius: radius.full, backgroundColor: colors.hover }}>
                <View
                  style={{
                    height: 4,
                    borderRadius: radius.full,
                    width: `${percent}%`,
                    minWidth: count ? 2 : 0,
                    backgroundColor: index === 0 ? colors.green : colors.accent,
                  }}
                />
              </View>
            </View>
          ))}
        </View>
        {(
          [
            ["Needs you", "needs", today.needs, "Nothing needs you right now"],
            ["Your queue", "queue", today.queue, "Your queue is clear"],
            ["Angelo is on it", "working", today.working, "No work in progress"],
          ] as const
        ).map(([title, role, rows, empty]) => (
          <Section key={role} loading={loading[role]} unavailable={unavailable[role]} empty={empty} title={title} count={rows.length} dot={role === "needs"}>
            {rows.map((item, index) => (
              <TodayRow
                key={item.key}
                item={item}
                client={home.client}
                names={names}
                role={role}
                primary={role === "needs" && index === 0}
                onOpen={openRow}
                perform={perform}
              />
            ))}
          </Section>
        ))}
        <Section title="Done today" loading={loading.done} unavailable={unavailable.done} empty="Nothing finished today yet" count={today.done.length}>
          {today.done.map((item) => (
            <DoneRow client={home.client} names={names} key={item.key} item={item} onOpen={openRow} />
          ))}
        </Section>
      </PageScroll>
      {Platform.OS === "ios" && <EdgeFade edge="top" height={headerHeight + space.md} />}
    </View>
  );
}
