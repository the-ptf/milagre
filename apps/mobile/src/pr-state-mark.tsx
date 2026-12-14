import { Text, View } from "react-native";
import { PULL_REQUEST_BADGES, pullRequestBadge, type PullRequestBadge, type PullRequestListItem } from "@milagre/shared/pull-request-list";
import {
  Alert02Icon,
  Cancel01Icon,
  DashedLineCircleIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  PencilEdit02Icon,
  Tick02Icon,
} from "./icon-data";
import { Icon, type IconData, type Tone } from "./icons";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";

type Lifecycle = Pick<PullRequestListItem, "state" | "isDraft">;

export const PR_LIFECYCLE = {
  open: { icon: GitPullRequestIcon, tone: "green", ink: "greenInk", label: "Open" },
  draft: { icon: GitPullRequestDraftIcon, tone: "ink4", ink: "ink2", label: "Draft" },
  merged: { icon: GitMergeIcon, tone: "purple", ink: "purpleInk", label: "Merged" },
  closed: { icon: GitPullRequestClosedIcon, tone: "red", ink: "redInk", label: "Closed" },
} as const satisfies Record<string, { icon: IconData; tone: Tone; ink: Tone; label: string }>;

export function lifecycleOf(pr: Lifecycle): keyof typeof PR_LIFECYCLE {
  if (pr.state === "MERGED") return "merged";
  if (pr.state === "CLOSED") return "closed";
  return pr.isDraft ? "draft" : "open";
}

const BADGE: Record<PullRequestBadge, { icon: IconData; fill: Tone | null; glyph: Tone }> = {
  conflict: { icon: Alert02Icon, fill: "redInk", glyph: "onRedInk" },
  failed: { icon: Cancel01Icon, fill: "redInk", glyph: "onRedInk" },
  changes: { icon: PencilEdit02Icon, fill: "orangeInk", glyph: "onOrange" },
  running: { icon: DashedLineCircleIcon, fill: null, glyph: "orange" },
  ready: { icon: Tick02Icon, fill: "greenInk", glyph: "onGreen" },
};

const BADGE_SIZE = 14;
const RING = 2;

/** A PR's lifecycle glyph with its most urgent status in a ringed badge at the bottom right (shared `pullRequestBadge`). */
export function StateMark({
  pr,
  size = 20,
  ring,
}: {
  pr: Lifecycle & Pick<PullRequestListItem, "mergeable" | "checks" | "reviewDecision">;
  size?: 18 | 20;
  /** The colour behind the mark, which rings the badge. */
  ring?: string;
}) {
  const { colors } = useTheme();
  const state = PR_LIFECYCLE[lifecycleOf(pr)];
  const badge = pullRequestBadge(pr);
  const look = badge ? BADGE[badge] : null;
  const outer = BADGE_SIZE + RING * 2;
  const behind = ring ?? colors.page;
  return (
    <View style={{ width: size, height: size }}>
      <Icon icon={state.icon} tone={state.tone} size={size} />
      {look ? (
        <View
          style={{
            position: "absolute",
            right: -space.sm,
            bottom: -space.sm,
            width: outer,
            height: outer,
            borderRadius: radius.full,
            backgroundColor: behind,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              width: BADGE_SIZE,
              height: BADGE_SIZE,
              borderRadius: radius.full,
              backgroundColor: look.fill ? colors[look.fill] : behind,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon icon={look.icon} tone={look.glyph} size={12} strokeWidth={look.fill ? 2.4 : 2} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** What the badge says, for a row's accessibility label. */
export const badgeLabel = (pr: Parameters<typeof pullRequestBadge>[0]) => {
  const badge = pullRequestBadge(pr);
  return badge ? PULL_REQUEST_BADGES[badge] : "";
};

/** A PR label: a pill tinted with its GitHub colour and a dot of it. */
export function LabelPill({ name, color }: { name: string; color: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
        minHeight: 20,
        maxWidth: 140,
        paddingHorizontal: space.md,
        borderRadius: radius.full,
        borderCurve: "continuous",
        backgroundColor: `#${color}26`,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: `#${color}` }} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontWeight: "500" }}>
        {name}
      </Text>
    </View>
  );
}
