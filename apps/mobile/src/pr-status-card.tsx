import React, { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import {
  checksRow,
  conflictsRow,
  primaryAction,
  reviewsRow,
  type PullRequestCheck,
  type PullRequestDetail,
  type StatusRow,
} from "@milagre/shared/pull-request-review";
import type { PrReview } from "@milagre/shared/pr-review";
import type { PullRequestRow } from "@milagre/shared/pull-request-list";
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Clock01Icon,
  DashedLineCircleIcon,
  GitBranchIcon,
  GitMergeIcon,
  Layers01Icon,
  MinusSignCircleIcon,
  SparklesIcon,
  UserCheck01Icon,
  UserIcon,
  UserRemove01Icon,
  Wrench01Icon,
} from "./icon-data";
import type { Client } from "./client";
import { Icon, SpinnerRing, type IconData, type Tone } from "./icons";
import { Avatar, VERDICT } from "./pr-lists";
import { PR_LIFECYCLE, lifecycleOf } from "./pr-state-mark";
import { MERGE_METHODS } from "./pr-review";
import type { PrActions } from "./pr-actions";
import { FindingsList, ReviewButton, type useReviewForMe } from "./review-findings";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { InlineError, PillButton, PullDown, pressStyle, tap, useStyles } from "./ui";

const TONE: Record<StatusRow["tone"], Tone> = { pass: "green", fail: "red", running: "orange", none: "ink3" };
const CHECK_ICON: Record<StatusRow["tone"], IconData | null> = {
  pass: CheckmarkCircle02Icon,
  fail: CancelCircleIcon,
  running: null,
  none: CircleIcon,
};
const REVIEW_ICON: Record<StatusRow["tone"], IconData> = { pass: UserCheck01Icon, fail: UserRemove01Icon, running: UserIcon, none: UserIcon };
const OUTCOME: Record<PullRequestCheck["outcome"], { icon: IconData | null; tone: Tone; label: string }> = {
  fail: { icon: CancelCircleIcon, tone: "red", label: "Failed" },
  running: { icon: null, tone: "orange", label: "Running" },
  pass: { icon: CheckmarkCircle02Icon, tone: "green", label: "Passed" },
  skipped: { icon: MinusSignCircleIcon, tone: "ink3", label: "Skipped" },
  neutral: { icon: CircleIcon, tone: "ink3", label: "Neutral" },
};
const CHECK_ORDER: Record<PullRequestCheck["outcome"], number> = { fail: 0, running: 1, pass: 2, neutral: 3, skipped: 4 };

type Agent = { enabled: boolean; review: PrReview | null; open: number; refresh: () => void };

/** One 48pt row of the status card; with children it folds them open under it. */
function CardRow({
  icon,
  tone,
  title,
  trailing,
  first,
  children,
}: {
  icon: IconData | null;
  tone: Tone;
  title: string;
  trailing?: React.ReactNode;
  first?: boolean;
  children?: React.ReactNode;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const foldable = !!children;
  const body = (
    <>
      {icon ? <Icon icon={icon} tone={tone} size={20} /> : <SpinnerRing size={20} tone={tone} />}
      <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
        {title}
      </Text>
      {typeof trailing === "string" ? <Text style={[styles.footnote, { fontVariant: ["tabular-nums"] }]}>{trailing}</Text> : trailing}
      {foldable ? <Icon icon={open ? ArrowUp01Icon : ArrowDown01Icon} tone="ink3" size={16} /> : null}
    </>
  );
  const row = { minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.xl } as const;
  return (
    <View>
      {first ? null : <View style={[styles.separator, { marginLeft: space.xl + 20 + space.lg }]} />}
      {foldable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={typeof trailing === "string" && trailing ? `${title}, ${trailing}` : title}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            tap();
            setOpen((value) => !value);
          }}
          style={({ pressed }) => [row, pressStyle({ pressed, kind: "row" })]}
        >
          {body}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={title} style={row}>
          {body}
        </View>
      )}
      {open ? <View style={{ paddingLeft: space.xl + 20 + space.lg, paddingRight: space.xl, paddingBottom: space.lg, gap: space.md }}>{children}</View> : null}
    </View>
  );
}

function Line({
  icon,
  tone,
  text,
  trailing,
  bold,
  onPress,
}: {
  icon?: React.ReactNode | IconData;
  tone?: Tone;
  text: string;
  trailing?: string;
  bold?: boolean;
  onPress?: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const glyph =
    icon && typeof icon === "object" && "length" in (icon as object) ? (
      <Icon icon={icon as IconData} tone={tone ?? "ink3"} size={16} />
    ) : (
      (icon as React.ReactNode)
    );
  return (
    <Pressable
      disabled={!onPress}
      accessibilityRole={onPress ? "link" : undefined}
      onPress={onPress}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 28 }, pressStyle({ pressed })]}
    >
      {glyph}
      <Text
        numberOfLines={1}
        style={{ flex: 1, color: bold ? colors.ink : colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: bold ? "600" : "400" }}
      >
        {text}
      </Text>
      {trailing ? <Text style={styles.footnote}>{trailing}</Text> : null}
    </Pressable>
  );
}

function StackRow({ stack, number }: { stack: { items: PullRequestRow[]; position: number; base: string }; number: number }) {
  return (
    <CardRow icon={Layers01Icon} tone="ink2" title="Stack" trailing={`${stack.position} of ${stack.items.length}`}>
      {stack.items.map((item) => {
        const state = PR_LIFECYCLE[lifecycleOf(item)];
        return <Line key={item.url} icon={state.icon} tone={state.tone} text={`#${item.number} ${item.title}`} bold={item.number === number} />;
      })}
      <Line icon={GitBranchIcon} text={stack.base} />
    </CardRow>
  );
}

function ChecksRow({ pr }: { pr: PullRequestDetail }) {
  const row = checksRow(pr.checks);
  const checks = pr.checks.slice().sort((a, b) => CHECK_ORDER[a.outcome] - CHECK_ORDER[b.outcome]);
  return (
    <CardRow icon={CHECK_ICON[row.tone]} tone={TONE[row.tone]} title={row.title} trailing={row.trailing} first>
      {checks.length
        ? checks.map((check) => {
            const outcome = OUTCOME[check.outcome];
            return (
              <Line
                key={`${check.workflow ?? ""}/${check.name}/${check.url ?? ""}`}
                icon={outcome.icon ?? <SpinnerRing size={16} tone={outcome.tone} />}
                tone={outcome.tone}
                text={check.workflow ? `${check.workflow} / ${check.name}` : check.name}
                trailing={outcome.label}
                onPress={check.url ? () => void Linking.openURL(check.url!).catch(() => {}) : undefined}
              />
            );
          })
        : null}
    </CardRow>
  );
}

function ReviewsRow({ pr, onReviewers, onReview }: { pr: PullRequestDetail; onReviewers?: () => void; onReview?: () => void }) {
  const { colors } = useTheme();
  const row = reviewsRow(pr);
  const pending = pr.pendingReview?.count ?? 0;
  return (
    <CardRow icon={REVIEW_ICON[row.tone]} tone={TONE[row.tone]} title={row.title} trailing={row.trailing}>
      {pr.reviewers.map((reviewer) => (
        <Line
          key={reviewer.login}
          icon={<Avatar login={reviewer.login} size={20} team={reviewer.team} ring={colors[VERDICT[reviewer.state].tone]} />}
          text={reviewer.login}
          trailing={`${VERDICT[reviewer.state].label}${reviewer.stale ? ", before the last push" : ""}`}
        />
      ))}
      {onReviewers || onReview ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: space.xs }}>
          {onReview ? <PillButton size="small" secondary title={pending ? `Submit review (${pending})` : "Review"} onPress={onReview} /> : null}
          {onReviewers ? <PillButton size="small" secondary title="Request reviewers" onPress={onReviewers} /> : null}
        </View>
      ) : null}
    </CardRow>
  );
}

function AgentRow({ client, agent, forMe }: { client: Client; agent: Agent; forMe: ReturnType<typeof useReviewForMe> }) {
  const things = (count: number) => `${count} ${count === 1 ? "thing" : "things"}`;
  if (agent.review)
    return (
      <CardRow
        icon={SparklesIcon}
        tone="orange"
        title={agent.open ? `${forMe.name} found ${things(agent.open)}` : `${forMe.name} found nothing open`}
        trailing="Review"
      >
        <FindingsList client={client} review={agent.review} refresh={agent.refresh} />
      </CardRow>
    );
  if (!forMe.available) return null;
  return (
    <CardRow
      icon={SparklesIcon}
      tone="ink3"
      title={`${forMe.name} hasn't reviewed it`}
      trailing={<ReviewButton color={forMe.color} reviewing={forMe.reviewing} onPress={() => void forMe.send()} />}
    />
  );
}

const PRIMARY = {
  auto: { title: "Merge when ready", icon: Clock01Icon, filled: false },
  waiting: { title: "Merges when ready", icon: Clock01Icon, filled: false },
  resolve: { title: "Resolve conflicts", icon: Wrench01Icon, filled: false },
  ready: { title: "Ready for review", icon: undefined, filled: true },
} as const;

/** The card's full-width split button: the main action, and its chevron with the merge methods. */
function MergeButton({ pr, actions, onResolve }: { pr: PullRequestDetail; actions: PrActions; onResolve: () => void }) {
  const { colors } = useTheme();
  const kind = primaryAction(pr);
  if (!kind) return null;
  const method = MERGE_METHODS.find((entry) => entry.value === actions.method) ?? MERGE_METHODS[0]!;
  const admin = actions.confirming === "admin";
  const look = admin
    ? { title: "Confirm merge anyway", icon: GitMergeIcon, filled: true }
    : kind === "merge"
      ? { title: actions.confirming === "merge" ? "Confirm merge" : method.title, icon: GitMergeIcon, filled: true }
      : PRIMARY[kind];
  const fill = admin ? colors.redInk : look.filled ? colors.ink : colors.field;
  const ink = admin ? colors.onRedInk : look.filled ? colors.onInk : colors.ink;
  const press = () => {
    if (admin) actions.merge(true);
    else if (kind === "merge") actions.merge();
    else if (kind === "auto") actions.auto(true);
    else if (kind === "resolve") onResolve();
    else if (kind === "ready") actions.draft(false);
  };
  const canAdmin = kind === "auto" && pr.viewerCanMergeAsAdmin;
  const sections = [
    {
      title: "Merge method",
      items: MERGE_METHODS.map((entry) => ({ id: `method:${entry.value}`, title: entry.title, checked: entry.value === actions.method })),
    },
    {
      items: [
        ...(kind === "auto" ? [{ id: "auto", title: "Merge when ready" }] : []),
        ...(pr.autoMerge ? [{ id: "auto-off", title: "Turn off auto-merge", systemImage: "xmark.circle" }] : []),
        ...(canAdmin ? [{ id: "admin", title: "Merge anyway", systemImage: "exclamationmark.triangle" }] : []),
      ],
    },
  ].filter((section) => section.items.length);
  const shape = { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: fill } as const;
  return (
    <View style={{ flexDirection: "row", borderRadius: radius.control, borderCurve: "continuous", overflow: "hidden" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={look.title}
        accessibilityState={{ busy: actions.busy, disabled: actions.busy || kind === "waiting" }}
        disabled={actions.busy || kind === "waiting"}
        onPress={() => {
          tap();
          press();
        }}
        style={({ pressed }) => [shape, { flex: 1, paddingHorizontal: space.xl }, pressStyle({ pressed, filled: true })]}
      >
        {actions.busy ? <ActivityIndicator size="small" color={ink} /> : look.icon ? <Icon icon={look.icon} color={ink} size={16} strokeWidth={2} /> : null}
        <Text numberOfLines={1} style={{ color: ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
          {look.title}
        </Text>
      </Pressable>
      {kind !== "ready" && kind !== "resolve" ? (
        <>
          <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: look.filled ? colors.onInk : colors.lineStrong }} />
          <PullDown
            label="Merge options"
            sections={sections}
            onSelect={(id) => {
              if (id.startsWith("method:")) actions.setMethod(id.slice(7) as typeof actions.method);
              else if (id === "auto") actions.auto(true);
              else if (id === "auto-off") actions.auto(false);
              else if (id === "admin") actions.merge(true);
            }}
          >
            <View style={[shape, { width: 48 }]}>
              <Icon icon={ArrowDown01Icon} color={ink} size={16} strokeWidth={2} />
            </View>
          </PullDown>
        </>
      ) : null}
    </View>
  );
}

/** Overview's status card: checks, stack, reviews, Angelo's review and conflicts, with the merge button inside at the bottom. */
export function StatusCard({
  pr,
  client,
  actions,
  stack,
  agent,
  forMe,
  onReviewers,
  onReview,
  onResolve,
}: {
  pr: PullRequestDetail;
  client: Client;
  actions: PrActions;
  stack: { items: PullRequestRow[]; position: number; base: string } | null;
  agent: Agent;
  forMe: ReturnType<typeof useReviewForMe>;
  onReviewers?: () => void;
  onReview?: () => void;
  onResolve: () => void;
}) {
  const { colors } = useTheme();
  const open = pr.state === "OPEN";
  const conflicts = conflictsRow(pr);
  const merge = primaryAction(pr) ? (
    <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg, paddingTop: space.xs }}>
      <MergeButton pr={pr} actions={actions} onResolve={onResolve} />
    </View>
  ) : null;
  return (
    <View style={{ gap: space.lg }}>
      <View
        style={{
          borderRadius: radius.card,
          borderCurve: "continuous",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.line,
          backgroundColor: colors.surface,
          overflow: "hidden",
        }}
      >
        <ChecksRow pr={pr} />
        {stack ? <StackRow stack={stack} number={pr.number} /> : null}
        <ReviewsRow pr={pr} onReviewers={open ? onReviewers : undefined} onReview={open ? onReview : undefined} />
        {open && (agent.enabled || forMe.available) ? <AgentRow client={client} agent={agent} forMe={forMe} /> : null}
        {open ? (
          <CardRow
            icon={conflicts.tone === "fail" ? Alert02Icon : conflicts.tone === "running" ? DashedLineCircleIcon : CheckmarkCircle02Icon}
            tone={TONE[conflicts.tone]}
            title={conflicts.title}
          />
        ) : null}
        {merge}
      </View>
      <InlineError message={actions.error || forMe.error} />
    </View>
  );
}
