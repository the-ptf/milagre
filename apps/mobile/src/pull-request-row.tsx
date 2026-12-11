import { findingsLabel, type ReviewCounts } from "@milagre/shared/pr-review";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  Alert02Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  DashedLineCircleIcon,
  Layers01Icon,
  Message01Icon,
  UserCheck01Icon,
  UserIcon,
  UserRemove01Icon,
} from "./icon-data";
import {
  pullRequestBadge,
  pullRequestBadgeShows,
  pullRequestChecksSummary,
  pullRequestReviewBadge,
  type PullRequestRow,
} from "@milagre/shared/pull-request-list";
import { Icon, type IconData, type Tone } from "./icons";
import { Avatar } from "./pr-lists";
import { ago } from "./pr-review";
import { LabelPill, StateMark, badgeLabel, lifecycleOf } from "./pr-state-mark";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, pressStyle, tap, useStyles } from "./ui";

const MARK = 22;
/** Where the hairline between rows starts: the text column's edge. */
const ROW_TEXT_INSET = space.gutter + MARK + space.lg;

const CHECKS: Partial<Record<PullRequestRow["checks"]["state"], { icon: IconData; tone: Tone }>> = {
  pass: { icon: CheckmarkCircle02Icon, tone: "green" },
  running: { icon: DashedLineCircleIcon, tone: "orange" },
  fail: { icon: CancelCircleIcon, tone: "red" },
};
const REVIEW: Partial<Record<NonNullable<PullRequestRow["reviewDecision"]>, { icon: IconData; tone: Tone }>> = {
  APPROVED: { icon: UserCheck01Icon, tone: "green" },
  CHANGES_REQUESTED: { icon: UserRemove01Icon, tone: "red" },
  REVIEW_REQUIRED: { icon: UserIcon, tone: "ink4" },
};

const repoName = (repo: string) => repo.slice(repo.lastIndexOf("/") + 1) || repo;
const count = (value: number) => value.toLocaleString();

/** The row's trailing status: conflicts, Angelo's findings, checks, review and size, less what the state mark's badge already shows. */
function StatusCluster({ row, findings }: { row: PullRequestRow; findings?: ReviewCounts }) {
  const { colors } = useTheme();
  const shown = pullRequestBadgeShows(pullRequestBadge(row));
  const checks = shown.checks ? undefined : CHECKS[row.checks.state];
  const review = row.reviewDecision && !shown.review ? REVIEW[row.reviewDecision] : undefined;
  const done = row.state !== "OPEN";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, flexShrink: 0, opacity: done ? DISABLED_OPACITY.row : 1 }}>
      {row.mergeable === "CONFLICTING" && !done && !shown.conflict ? <Icon icon={Alert02Icon} tone="red" size={16} /> : null}
      {findings?.open ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs }}>
          <Icon icon={Message01Icon} tone="orange" size={16} />
          <Text style={{ color: colors.orangeInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500", fontVariant: ["tabular-nums"] }}>
            {findings.open}
          </Text>
        </View>
      ) : null}
      {checks && !row.statsPending ? <Icon icon={checks.icon} tone={checks.tone} size={16} /> : null}
      {review ? <Icon icon={review.icon} tone={review.tone} size={16} /> : null}
      {row.statsPending ? null : (
        <Text style={{ fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500", fontVariant: ["tabular-nums"] }}>
          <Text style={{ color: colors.greenInk }}>+{count(row.additions)}</Text> <Text style={{ color: colors.redInk }}>−{count(row.deletions)}</Text>
        </Text>
      )}
    </View>
  );
}

const NO_LINK = { up: false, down: false };

/** One PR on the Pull requests page: where it is and when it moved, its title, then labels and its status cluster. */
export function PullRequestRowView({
  row,
  findings,
  now,
  computer,
  stackedOn,
  link = NO_LINK,
  selected = false,
  onOpen,
  onPressIn,
}: {
  row: PullRequestRow;
  findings?: ReviewCounts;
  now: number;
  computer: string;
  /** The number of the listed PR this one's base branch belongs to. */
  stackedOn?: number;
  /** Stack lines to the rows above and below, when they are this PR's stack neighbours. */
  link?: { up: boolean; down: boolean };
  /** The PR shown beside the list on an iPad. */
  selected?: boolean;
  onOpen: () => void;
  onPressIn?: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const when = ago(row.updatedAt, now);
  const author = row.author?.login ?? "";
  const done = lifecycleOf(row) === "merged" || lifecycleOf(row) === "closed";
  const label = [
    row.title,
    `${row.repo} #${row.number}${author ? ` by ${author}` : ""}`,
    stackedOn ? `Stacked on #${stackedOn}` : "",
    row.offline ? `${computer}, offline` : "",
    badgeLabel(row),
    row.statsPending ? "" : pullRequestChecksSummary(row.checks),
    row.state === "OPEN" ? pullRequestReviewBadge(row).label : "",
    findings?.open ? findingsLabel(findings.open) : "",
    row.statsPending ? "" : `${row.additions} added, ${row.deletions} removed`,
    when ? `Updated ${when === "now" ? "just now" : `${when} ago`}` : "",
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPressIn={onPressIn}
      onPress={() => {
        tap();
        onOpen();
      }}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "flex-start", gap: space.lg, paddingHorizontal: space.gutter, paddingVertical: space.lg },
        selected && { backgroundColor: colors.hover2 },
        row.offline && { opacity: DISABLED_OPACITY.row },
        pressStyle({ pressed, kind: "row" }),
      ]}
    >
      <View style={{ width: MARK, alignItems: "center", paddingTop: space.xxs, alignSelf: "stretch" }}>
        {link.up ? <View style={[s.stackLine, { top: -space.lg, height: space.lg, backgroundColor: colors.ink4 }]} /> : null}
        <StateMark pr={row} ring={selected ? undefined : colors.page} />
        {link.down ? <View style={[s.stackLine, { top: 20 + space.md, bottom: -space.lg, backgroundColor: colors.ink4 }]} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: space.xs }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          {author ? <Avatar login={author} size={18} /> : null}
          <Text numberOfLines={1} style={[styles.footnote, { flexShrink: 1 }]}>
            {repoName(row.repo)} #{row.number}
            {row.offline ? ` · ${computer}, offline` : ""}
          </Text>
          {stackedOn ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs, flexShrink: 0 }}>
              <Icon icon={Layers01Icon} tone="ink3" size={12} />
              <Text style={styles.footnote}>on #{stackedOn}</Text>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {when ? <Text style={[styles.footnote, { fontVariant: ["tabular-nums"] }]}>{when}</Text> : null}
        </View>
        <Text numberOfLines={2} style={{ color: done ? colors.ink2 : colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "500" }}>
          {row.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 24 }}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.xs, overflow: "hidden" }}>
            {row.labels.slice(0, 2).map((entry) => (
              <LabelPill key={entry.name} name={entry.name} color={entry.color} />
            ))}
          </View>
          <StatusCluster row={row} findings={findings} />
        </View>
      </View>
    </Pressable>
  );
}

/** The hairline between two rows, from the text column's edge. */
export function PullRequestRowDivider() {
  const styles = useStyles();
  return <View style={[styles.separator, { marginLeft: ROW_TEXT_INSET }]} />;
}

/** A row's shape while the first answer is on its way. */
export function PullRequestRowSkeleton() {
  const { colors } = useTheme();
  const bar = (width: number | `${number}%`, height: number) => ({ width, height, borderRadius: radius.chip, backgroundColor: colors.field });
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: "row", gap: space.lg, paddingHorizontal: space.gutter, paddingVertical: space.lg }}
    >
      <View style={{ width: MARK, alignItems: "center", paddingTop: space.xxs }}>
        <View style={[bar(20, 20), { borderRadius: radius.full }]} />
      </View>
      <View style={{ flex: 1, gap: space.sm }}>
        <View style={bar("40%", 12)} />
        <View style={bar("85%", 16)} />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <View style={bar("25%", 12)} />
          <View style={bar("30%", 12)} />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  stackLine: { position: "absolute", width: 2, left: MARK / 2 - 1, borderRadius: radius.full },
});
