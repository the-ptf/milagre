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
import { PageScroll, useStyles } from "./ui";

function TodayTitle({ date }: { date: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center" }}>
      <Text style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>Today</Text>
      <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{date}</Text>
    </View>
  );
}

function Section({ title, count, dot = false, children }: { title: string; count: number; dot?: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View>
      <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", height: 32, paddingHorizontal: space.lg, gap: space.sm }}>
        {dot && count > 0 ? <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} /> : null}
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500" }}>
          {title}
          <Text style={{ color: colors.ink3, fontWeight: "400", fontVariant: ["tabular-nums"] }}>{`  ${count}`}</Text>
        </Text>
      </View>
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
          children
        ) : (
          <Text style={{ color: colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center", padding: space.lg }}>
            Nothing here.
          </Text>
        )}
      </View>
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
  const { today, now, items, home, store, refresh } = useOrchestratorToday();
  const listed = useOrchestratorProjects(home.client);
  const names = new Map(routableProjects(listed, home.recent).flatMap((project) => (project.name ? [[project.path, project.name] as const] : [])));
  const { perform, openRow } = useTodayActions({ items, home, store, refresh });
  return (
    <View style={styles.screen}>
      <Stack.Screen options={todayHeader(todayDate(now))} />
      <PageScroll>
        {(
          [
            ["Needs you", "needs", today.needs],
            ["Your queue", "queue", today.queue],
            ["Angelo is on it", "working", today.working],
          ] as const
        ).map(([title, role, rows]) => (
          <Section key={role} title={title} count={rows.length} dot={role === "needs"}>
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
        <Section title="Done today" count={today.done.length}>
          {today.done.map((item) => (
            <DoneRow key={item.key} item={item} onOpen={openRow} />
          ))}
        </Section>
      </PageScroll>
      {Platform.OS === "ios" && <EdgeFade edge="top" height={headerHeight + space.md} />}
    </View>
  );
}
