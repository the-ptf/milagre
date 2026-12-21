import { View } from "react-native";
import { LaptopIcon, Alert02Icon, CheckmarkCircle02Icon, GitMergeIcon, GitPullRequestIcon, HourglassIcon } from "./icon-data";
import { PR_TONE } from "@milagre/shared/pr-blockers";
import { radius } from "./design-tokens";
import { Icon, SpinnerRing } from "./icons";
import { shownPullRequestMark, type BoardItem } from "./orchestrator-board";
import { PR_ICONS } from "./pr-look";
import { useTheme } from "./theme";

export type Projects = readonly { path: string; name?: string }[];

export function TaskMark({ item }: { item: BoardItem }) {
  const { colors } = useTheme();
  if (item.away) return <Icon icon={LaptopIcon} tone="ink3" size={16} />;
  if (item.kind === "deciding" || item.kind === "loading" || item.kind === "remote") return <SpinnerRing size={16} />;
  if (item.kind === "waiting") return <Icon icon={HourglassIcon} tone="ink3" size={16} />;
  if (item.kind === "failed" || item.mark === "failed") return <Icon icon={Alert02Icon} tone="red" size={16} />;
  if (item.column === "needs")
    return (
      <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} />
      </View>
    );
  const pr = shownPullRequestMark(item);
  if (pr)
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={pr.label}>
        <Icon icon={PR_ICONS[pr.icon]} tone={PR_TONE[pr.tone].icon} size={16} />
      </View>
    );
  if (item.column === "review" && item.pullRequest === "open") return <Icon icon={GitPullRequestIcon} tone="green" size={16} />;
  if (item.column === "review") return <Icon icon={CheckmarkCircle02Icon} tone="ink3" size={16} />;
  if (item.column === "done")
    return item.pullRequest === "merged" ? <Icon icon={GitMergeIcon} tone="purple" size={16} /> : <Icon icon={CheckmarkCircle02Icon} tone="ink3" size={16} />;
  if (item.mark === "running" || item.mark === "background") return <SpinnerRing size={16} />;
  if (item.mark === "unread")
    return (
      <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.accent }} />
      </View>
    );
  return <Icon icon={CheckmarkCircle02Icon} tone="ink3" size={16} />;
}
