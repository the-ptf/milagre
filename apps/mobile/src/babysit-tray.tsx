import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeInDown, FadeOutDown, LinearTransition, ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import {
  babysitClock,
  babysitFoot,
  babysitGroups,
  babysitRow,
  type AngeloBabysitAction,
  type AngeloBabysitGroup,
  type AngeloBabysitStatus,
} from "@milagre/shared/angelo-babysit";
import { BABYSIT_LEVELS } from "@milagre/shared/babysit";
import type { Client } from "./client";
import { composerLedge, duration, easing, radius, space, type } from "./design-tokens";
import {
  AiBrain01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  CheckmarkCircle02Icon,
  DashedLineCircleIcon,
  GitCommitIcon,
  GitMergeIcon,
  HelpCircleIcon,
  Message01Icon,
  SlidersHorizontalIcon,
  ViewOffIcon,
  Wrench01Icon,
} from "./icon-data";
import { Icon, type IconData, type Tone } from "./icons";
import { Mascot } from "./mascot";
import { useMotionScale, useReducedMotion } from "./motion";
import { PageScroll } from "./primitives/page-scroll";
import { PillButton } from "./primitives/pill-button";
import { useTheme } from "./theme";
import { ErrorNotice, useStyles } from "./ui";
import { useOrchestratorState } from "./use-orchestrator";

const GROUP_ICONS: Record<AngeloBabysitGroup["icon"], IconData> = {
  commit: GitCommitIcon,
  message: Message01Icon,
  skip: ViewOffIcon,
  quiet: DashedLineCircleIcon,
};
const BODY_MAX = 320;
const ENTER = Easing.bezier(...easing.enter);

/** Angelo's babysitting of the PR this Chat opened, read again on each "routines" signal; null when it isn't Angelo's. */
export function useBabysitStatus(client: Client | null, chatId: string) {
  const [read, setRead] = useState<{ client: Client; chatId: string; status: AngeloBabysitStatus | null } | null>(null);
  const refresh = useCallback(() => {
    if (!client) return;
    client.call<AngeloBabysitStatus | null>("babysit:status", [chatId]).then(
      (status) => setRead({ client, chatId, status: status ?? null }),
      () => setRead({ client, chatId, status: null }),
    );
  }, [client, chatId]);
  useEffect(() => {
    refresh();
    if (!client) return;
    let down = false;
    const live = client.live("", {
      onSignal: (signal) => {
        if (signal === "routines") refresh();
      },
      onStatus: (up) => {
        if (up && down) refresh();
        down = !up;
      },
    });
    return () => live.close();
  }, [client, refresh]);
  const status = read && read.client === client && read.chatId === chatId ? read.status : null;
  const setStatus = useCallback((next: AngeloBabysitStatus) => client && setRead({ client, chatId, status: next }), [client, chatId]);
  return { status, setStatus, refresh };
}

type Act = (work: () => Promise<unknown>) => void;

function Badge({ kind }: { kind: NonNullable<ReturnType<typeof babysitRow>["badge"]> }) {
  const { colors } = useTheme();
  const [label, fill, ink] = {
    "needs-you": ["Needs you", colors.orangeTint, colors.orangeInk],
    ready: ["Ready", colors.greenTint, colors.greenInk],
    merged: ["Merged", colors.purpleTint, colors.purpleInk],
    closed: ["Closed", colors.field, colors.ink2],
    paused: ["Paused", colors.field, colors.ink2],
  }[kind];
  return (
    <View style={{ backgroundColor: fill, borderRadius: radius.chip, paddingHorizontal: space.sm, paddingVertical: space.xxs }}>
      <Text style={{ color: ink, fontSize: type.caption2, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function Chip({ icon, children }: { icon: IconData; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
        backgroundColor: colors.field,
        borderRadius: radius.chip,
        paddingHorizontal: space.sm,
        paddingVertical: space.xxs,
      }}
    >
      <Icon icon={icon} size={12} />
      <Text style={{ color: colors.ink2, fontSize: type.caption2 }}>{children}</Text>
    </View>
  );
}

function nowContent(status: AngeloBabysitStatus) {
  const pr = `#${status.pr.number}`;
  switch (status.state) {
    case "working":
      return { icon: Wrench01Icon, title: `Working on ${pr}`, body: status.working?.summary ?? null };
    case "ready": {
      const checks = status.checks?.total ? `${status.checks.total} of ${status.checks.total} checks pass` : "Nothing is failing";
      return {
        icon: CheckmarkCircle02Icon,
        title: `${pr} is ready to merge`,
        body: `${checks}${status.approved ? " · approved" : ""}. Merging waits for you.`,
      };
    }
    case "merged":
      return { icon: GitMergeIcon, title: `Merged ${pr}`, body: "Angelo stopped babysitting it." };
    case "closed":
      return { icon: CheckmarkCircle02Icon, title: `${pr} was closed`, body: "Angelo stopped babysitting it." };
    case "ended":
      return { icon: CheckmarkCircle02Icon, title: `Stopped watching ${pr}`, body: "Angelo stopped babysitting it." };
    case "held":
      return { icon: Wrench01Icon, title: `${pr} is back in this Chat`, body: "Angelo holds its passes until your next turn here ends." };
    case "asking":
      return {
        icon: Wrench01Icon,
        title: `Babysit ${pr} for you?`,
        body: "Angelo works on it in a Chat of its own and reports here, so this Chat stays quiet.",
      };
    case "paused":
      return { icon: Wrench01Icon, title: `Babysitting ${pr} is paused`, body: "No passes run until you resume it." };
    default:
      return { icon: Wrench01Icon, title: `Watching ${pr}`, body: "Angelo runs a pass when its checks, reviews or branch change." };
  }
}

function NowCard({
  status,
  client,
  chatId,
  act,
  busy,
  merge,
}: {
  status: AngeloBabysitStatus;
  client: Client;
  chatId: string;
  act: Act;
  busy: boolean;
  merge: ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const babysit = (action: AngeloBabysitAction, input?: unknown) => act(() => client.call("babysit:act", [chatId, action, input ?? {}]));
  const respond = (requestId: string, decision: "allow" | "deny") =>
    act(() => client.call("agent:respond-permission", [{ chatId: status.runnerChatId ?? "", requestId, decision }]));
  const level = BABYSIT_LEVELS.find((entry) => entry.level === status.level);
  const attention = status.state === "needs-you" ? status.attention : null;
  const handBack = <PillButton title="I'll do it in this Chat" variant="plain" size="small" disabled={busy} onPress={() => babysit("hand-back")} />;
  let icon: IconData;
  let title: string;
  let body: ReactNode;
  let actions: ReactNode = null;
  if (attention?.kind === "question") {
    icon = HelpCircleIcon;
    title = attention.question.question;
    body = attention.question.header || null;
    actions = (
      <>
        {attention.question.options.map((option, index) => (
          <PillButton
            key={option.label}
            title={option.label}
            size="small"
            variant={index === 0 ? "primary" : "secondary"}
            disabled={busy}
            onPress={() => babysit("answer", { requestId: attention.requestId, answers: { [attention.question.id]: [option.label] } })}
          />
        ))}
        {handBack}
      </>
    );
  } else if (attention?.kind === "approval") {
    icon = HelpCircleIcon;
    title = attention.title;
    body = attention.detail;
    actions = (
      <>
        <PillButton title="Allow" size="small" disabled={busy} onPress={() => respond(attention.requestId, "allow")} />
        <PillButton title="Deny" size="small" variant="secondary" disabled={busy} onPress={() => respond(attention.requestId, "deny")} />
        {handBack}
      </>
    );
  } else {
    ({ icon, title, body } = nowContent(status));
    if (status.state === "ready") actions = merge;
    if (status.state === "held")
      actions = <PillButton title="Let Angelo go on" size="small" variant="secondary" disabled={busy} onPress={() => babysit("resume")} />;
    if (status.state === "asking")
      actions = (
        <>
          <PillButton title="Let Angelo babysit it" size="small" disabled={busy} onPress={() => babysit("accept")} />
          <PillButton title="Not now" size="small" variant="plain" disabled={busy} onPress={() => babysit("decline")} />
        </>
      );
  }
  const tone =
    status.state === "needs-you"
      ? { fill: colors.orangeTint, line: colors.orange }
      : status.state === "ready"
        ? { fill: colors.greenTint, line: colors.green }
        : status.state === "merged"
          ? { fill: colors.purpleTint, line: colors.purple }
          : { fill: colors.inset, line: colors.lineStrong };
  return (
    <View
      style={{
        backgroundColor: tone.fill,
        borderColor: tone.line,
        borderWidth: 1,
        borderRadius: radius.card,
        borderCurve: "continuous",
        padding: space.lg,
        gap: space.sm,
      }}
    >
      <View style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
        <View style={{ paddingTop: 2 }}>
          <Icon icon={icon} tone="ink3" size={14} />
        </View>
        <Text style={[styles.text, { flex: 1, fontSize: type.subheadline, fontWeight: "600" }]}>{title}</Text>
      </View>
      {!!body && (
        <Text numberOfLines={4} style={[styles.label, { fontWeight: "400" }]}>
          {body}
        </Text>
      )}
      {(level || status.memory) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {level && (
            <Chip icon={SlidersHorizontalIcon}>
              Level {level.level} · {level.title}
            </Chip>
          )}
          {status.memory && <Chip icon={AiBrain01Icon}>Using your memory</Chip>}
        </View>
      )}
      {actions && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: space.xs }}>{actions}</View>}
    </View>
  );
}

function Chevron({ open, angle, scale }: { open: boolean; angle: number; scale: number }) {
  const turn = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(`${open ? angle : 0}deg`, { duration: Math.round(duration.slow * scale), easing: ENTER }) }],
  }));
  return (
    <Animated.View style={turn}>
      <Icon icon={angle === 90 ? ArrowRight01Icon : ArrowUp01Icon} tone="ink3" size={14} />
    </Animated.View>
  );
}

function Group({ group, scale }: { group: AngeloBabysitGroup; scale: number }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [open, setOpen] = useState(group.kind === "fixed");
  const count = group.times?.length ?? group.items.length;
  const tone: Tone = group.kind === "fixed" ? "green" : "ink3";
  return (
    <Animated.View
      layout={LinearTransition.duration(Math.round(duration.base * scale))
        .easing(ENTER)
        .reduceMotion(ReduceMotion.System)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.md }}
      >
        <Icon icon={GROUP_ICONS[group.icon]} tone={tone} size={16} />
        <Text style={[styles.text, { flex: 1, fontSize: type.footnote }]}>{group.label}</Text>
        <Text style={styles.caption}>{count}</Text>
        <Chevron open={open} angle={90} scale={scale} />
      </Pressable>
      {open && (
        <Animated.View
          entering={FadeIn.duration(Math.round(duration.base * scale)).reduceMotion(ReduceMotion.System)}
          style={{ paddingLeft: 24, paddingBottom: space.sm, gap: space.xs }}
        >
          {group.times ? (
            <Text style={styles.caption}>{group.times.map(babysitClock).join(", ")} · none of them wrote in this Chat</Text>
          ) : (
            group.items.map((item) => (
              <View key={`${item.at}:${item.text}`} style={{ flexDirection: "row", gap: space.md }}>
                <Text style={[styles.caption, { flex: 1, color: colors.ink2 }]}>{item.text}</Text>
                {item.sha && <Text style={[styles.caption, { fontFamily: "Menlo" }]}>{item.sha}</Text>}
                <Text style={styles.caption}>{babysitClock(item.at)}</Text>
              </View>
            ))
          )}
        </Animated.View>
      )}
    </Animated.View>
  );
}

/**
 * Angelo babysitting the PR this sidebar Chat opened: one row on the composer's ledge that grows upward into what it is
 * doing now, what needs the owner, and its passes grouped by what they did.
 */
export function BabysitTray({ client, chatId }: { client: Client; chatId: string }) {
  const { status, setStatus } = useBabysitStatus(client, chatId);
  const { colors } = useTheme();
  const styles = useStyles();
  const reduced = useReducedMotion();
  const scale = useMotionScale();
  const look = useOrchestratorState(client).snapshot?.settings;
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bodyHeight, setBodyHeight] = useState(0);
  const state = status?.state;
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    setConfirming(false);
    if (state === "needs-you" || state === "asking") setOpen(true);
  }
  if (!status || !look) return null;
  const act: Act = (work) => {
    setBusy(true);
    setError("");
    void work()
      .then((result) => {
        if (result && typeof result === "object" && "ok" in result && result.ok === false)
          throw new Error((result as { message?: string }).message ?? "GitHub didn't do it.");
        if (result && typeof result === "object" && "routineId" in result) setStatus(result as AngeloBabysitStatus);
        return result;
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setBusy(false));
  };
  const merge = () => {
    if (!confirming) return setConfirming(true);
    if (status.cwd) act(() => client.call("pr:merge", [{ cwd: status.cwd, number: status.pr.number, method: "squash" }]));
  };
  const mergeButton = (
    <PillButton title={confirming ? "Confirm merge" : "Merge"} icon={GitMergeIcon} size="small" disabled={busy || !status.cwd} onPress={merge} />
  );
  const row = babysitRow(status);
  const live = !["merged", "closed", "ended"].includes(status.state);
  const rowAction =
    status.state === "ready" && !open ? (
      mergeButton
    ) : status.state === "needs-you" && !open ? (
      <PillButton title="Answer" size="small" variant="secondary" onPress={() => setOpen(true)} />
    ) : status.state === "paused" ? (
      <PillButton
        title="Resume"
        size="small"
        variant="secondary"
        disabled={busy}
        onPress={() => act(() => client.call("routines:update", [status.routineId, { enabled: true }]))}
      />
    ) : !live ? (
      <PillButton title="Dismiss" size="small" variant="plain" disabled={busy} onPress={() => act(() => client.call("babysit:act", [chatId, "dismiss", {}]))} />
    ) : null;
  const footAction =
    status.state === "ready" || status.state === "paused" ? (
      <PillButton
        title="Stop watching"
        size="small"
        variant="plain"
        disabled={busy}
        onPress={() => act(() => client.call("routines:delete", [status.routineId]))}
      />
    ) : live && status.state !== "asking" ? (
      <PillButton
        title="Pause"
        size="small"
        variant="plain"
        disabled={busy}
        onPress={() => act(() => client.call("routines:update", [status.routineId, { enabled: false }]))}
      />
    ) : null;
  const ms = Math.round(duration.slow * scale);
  return (
    <Animated.View
      key={status.routineId}
      entering={reduced ? undefined : FadeInDown.duration(ms)}
      exiting={reduced ? undefined : FadeOutDown.duration(ms)}
      layout={LinearTransition.duration(ms).easing(ENTER).reduceMotion(ReduceMotion.System)}
      style={{
        ...composerLedge,
        marginHorizontal: space.md,
        padding: space.md,
        paddingBottom: space.xl,
        marginBottom: -space.md,
        backgroundColor: colors.surface,
        borderColor: colors.line,
        gap: space.sm,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Mascot
          size={24}
          color={look.mascotColor}
          avatar={look.mascotAvatar}
          mood={state === "working" ? "thinking" : state === "ready" || state === "merged" ? "happy" : "idle"}
        />
        <Pressable
          style={{ flex: 1, minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.sm }}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
        >
          {row.badge && <Badge kind={row.badge} />}
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[styles.label, { flex: 1 }]}>
            {row.text}
            {row.detail ? <Text style={{ color: colors.ink3 }}> · {row.detail}</Text> : null}
            {row.tally ? <Text style={{ color: colors.ink3 }}> · {row.tally}</Text> : null}
          </Text>
          <Chevron open={open} angle={180} scale={scale} />
        </Pressable>
        {rowAction}
      </View>
      {open && (
        <Animated.View
          entering={FadeIn.delay(Math.round(60 * scale))
            .duration(Math.round(duration.base * scale))
            .reduceMotion(ReduceMotion.System)}
          style={{ gap: space.sm }}
        >
          <PageScroll
            fadeEdges
            nestedScrollEnabled
            contentInsetAdjustmentBehavior="never"
            style={{ height: Math.min(bodyHeight || 1, BODY_MAX) }}
            onContentSizeChange={(_, height) => setBodyHeight(Math.round(height))}
            contentContainerStyle={{ gap: space.sm, padding: 0 }}
          >
            <NowCard status={status} client={client} chatId={chatId} act={act} busy={busy} merge={mergeButton} />
            {babysitGroups(status).map((group) => (
              <Group key={group.kind} group={group} scale={scale} />
            ))}
          </PageScroll>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm }}>
            <Text numberOfLines={2} style={[styles.caption, { flex: 1 }]}>
              {babysitFoot(status)}
            </Text>
            {footAction}
          </View>
        </Animated.View>
      )}
      {!!error && <ErrorNotice message={error} />}
    </Animated.View>
  );
}
