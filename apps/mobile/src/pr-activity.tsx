import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  ACTIVITY_FILTERS,
  pullRequestActivity,
  type ActivityFilter,
  type AgentReviewEntry,
  type PullRequestActivity,
  type PullRequestDetail,
} from "@milagre/shared/pull-request-review";
import {
  ArrowDown01Icon,
  ArrowUpDownIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  Message01Icon,
  SparklesIcon,
} from "./icon-data";
import type { Client } from "./client";
import { Icon, SpinnerRing, type IconData, type Tone } from "./icons";
import { Avatar, CommentCard, ThreadCard, VERDICT } from "./pr-lists";
import { agoLabel } from "./pr-review";
import { lineHeight, radius, space, type } from "./design-tokens";
import { fonts, useTheme, type Palette } from "./theme";
import { PillButton, PullDown, pressStyle, tap, useStyles, type Styles } from "./ui";

const NODE = 28;
const COMMITS_SHOWN = 5;
const VERB = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "had a review dismissed",
  REQUESTED: "was asked to review",
} as const;
const CHECKS: Record<string, { icon: IconData | null; tone: Tone }> = {
  pass: { icon: CheckmarkCircle02Icon, tone: "green" },
  fail: { icon: CancelCircleIcon, tone: "red" },
  running: { icon: null, tone: "orange" },
  none: { icon: CircleIcon, tone: "ink3" },
};

function Node({ icon, tone }: { icon: IconData | null; tone: Tone }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: NODE,
        height: NODE,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.lineStrong,
      }}
    >
      {icon ? <Icon icon={icon} tone={tone} size={16} /> : <SpinnerRing size={16} tone={tone} />}
    </View>
  );
}

function Headline({ who, what, at }: { who?: string; what: string; at?: string | null }) {
  const { colors } = useTheme();
  return (
    <View style={{ minHeight: NODE, justifyContent: "center" }}>
      <Text numberOfLines={2} style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        {who ? <Text style={{ color: colors.ink, fontWeight: "600" }}>{who} </Text> : null}
        {what}
        {at ? <Text style={{ color: colors.ink3 }}>{` · ${agoLabel(at)}`}</Text> : null}
      </Text>
    </View>
  );
}

function Commits({ commits }: { commits: PullRequestDetail["commits"] }) {
  const { colors } = useTheme();
  const [all, setAll] = useState(false);
  const shown = all ? commits : commits.slice(-COMMITS_SHOWN);
  return (
    <View style={{ gap: space.sm }}>
      {shown.map((commit) => (
        <View key={commit.oid} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {commit.headline}
          </Text>
          <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontFamily: fonts.mono }}>{commit.oid.slice(0, 7)}</Text>
        </View>
      ))}
      {commits.length > COMMITS_SHOWN ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            setAll((value) => !value);
          }}
          style={({ pressed }) => [{ minHeight: 28, justifyContent: "center", alignSelf: "flex-start" }, pressStyle({ pressed })]}
        >
          <Text style={{ color: colors.accentInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
            {all ? "Show fewer" : `Show all ${commits.length} commits`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type Context = {
  pr: PullRequestDetail;
  client: Client;
  cwd: string;
  agentName: string;
  onOpenFile: (path: string) => void;
  onFindings?: () => void;
};

function entryOf(item: PullRequestActivity, context: Context, styles: Styles, colors: Palette) {
  const { pr, client, cwd } = context;
  switch (item.kind) {
    case "opened":
      return { node: <Node icon={GitPullRequestIcon} tone="green" />, body: <Headline who={item.author} what="opened this PR" at={item.at} /> };
    case "commits":
      return {
        node: <Node icon={GitCommitIcon} tone="ink2" />,
        body: (
          <>
            <Headline what={`${item.commits.length} ${item.commits.length === 1 ? "commit" : "commits"}`} />
            <Commits commits={item.commits} />
          </>
        ),
      };
    case "comment":
      return {
        node: <Avatar login={item.comment.author} size={NODE} />,
        body: <CommentCard comment={item.comment} client={client} cwd={cwd} />,
      };
    case "thread":
      return {
        node: <Node icon={Message01Icon} tone="ink2" />,
        body: <ThreadCard client={client} cwd={cwd} pr={pr} thread={item.thread} showPath onOpenFile={() => context.onOpenFile(item.thread.path)} />,
      };
    case "agent-review":
      return {
        node: <Node icon={SparklesIcon} tone="orange" />,
        body: (
          <>
            <Headline who={context.agentName} what="reviewed this PR" at={item.at} />
            <View style={[styles.card, { gap: space.md }]}>
              {item.review.summary ? <Text style={styles.text}>{item.review.summary}</Text> : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <Text style={[styles.footnote, { flex: 1 }]}>
                  {item.review.open ? `${item.review.open} open ${item.review.open === 1 ? "finding" : "findings"}` : "No open findings"}
                </Text>
                {context.onFindings ? <PillButton size="small" secondary title="See findings" onPress={context.onFindings} /> : null}
              </View>
            </View>
          </>
        ),
      };
    case "review":
      return {
        node: <Avatar login={item.reviewer.login} size={NODE} team={item.reviewer.team} ring={colors[VERDICT[item.reviewer.state].tone]} />,
        body: <Headline who={item.reviewer.login} what={`${VERB[item.reviewer.state]}${item.reviewer.stale ? " before the last push" : ""}`} />,
      };
    case "checks": {
      const look = CHECKS[item.row.tone] ?? CHECKS.none!;
      return { node: <Node icon={look.icon} tone={look.tone} />, body: <Headline what={`${item.row.title} on the latest commit · ${item.row.trailing}`} /> };
    }
  }
}

function TimelineRow({ item, last, context }: { item: PullRequestActivity; last: boolean; context: Context }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { node, body } = entryOf(item, context, styles, colors);
  return (
    <View style={{ flexDirection: "row", gap: space.lg }}>
      <View style={{ width: NODE, alignItems: "center" }}>
        {node}
        {last ? null : <View style={{ flex: 1, width: 2, backgroundColor: colors.line }} />}
      </View>
      <View style={{ flex: 1, gap: space.md, paddingBottom: last ? 0 : space.xl }}>{body}</View>
    </View>
  );
}

/** The Activity tab: what happened on the PR as a timeline, filtered by kind and newest or oldest first. */
export function PrActivity({ pr, client, cwd, agentName, agentReview, onOpenFile, onFindings }: Context & { agentReview: AgentReviewEntry | null }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [newest, setNewest] = useState(true);
  const items = pullRequestActivity(pr, { filter, newest, agentReview });
  const label = ACTIVITY_FILTERS.find((entry) => entry.value === filter)?.label ?? "All activity";
  const context = { pr, client, cwd, agentName, onOpenFile, onFindings };
  return (
    <View style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <PullDown
          label={`Show ${label}`}
          sections={[{ items: ACTIVITY_FILTERS.map((entry) => ({ id: entry.value, title: entry.label, checked: entry.value === filter })) }]}
          onSelect={(id) => setFilter(id as ActivityFilter)}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 }}>
            <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>{label}</Text>
            <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
          </View>
        </PullDown>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={newest ? "Newest first. Show oldest first" : "Oldest first. Show newest first"}
          hitSlop={8}
          onPress={() => {
            tap();
            setNewest((value) => !value);
          }}
          style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 }, pressStyle({ pressed })]}
        >
          <Icon icon={ArrowUpDownIcon} tone="ink3" size={12} />
          <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{newest ? "Newest" : "Oldest"}</Text>
        </Pressable>
      </View>
      {items.length ? (
        <View>
          {items.map((item, index) => (
            <TimelineRow key={item.key} item={item} last={index === items.length - 1} context={context} />
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>Nothing here yet.</Text>
      )}
    </View>
  );
}
