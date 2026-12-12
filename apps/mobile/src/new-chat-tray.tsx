import { Pressable, Text, View } from "react-native";
import { ArrowDown01Icon, BubbleChatIcon, ComputerIcon, GitBranchIcon, GitForkIcon, LaptopIcon, Link04Icon } from "./icon-data";
import { CHATS_TRAY_LABEL } from "@milagre/shared/chats-home";
import { GithubLogo, Icon, LinearLogo } from "./icons";
import { DISABLED_OPACITY, PullDown, pressStyle, useStyles } from "./ui";
import { minTarget, space } from "./design-tokens";
import type { NewChatProject } from "./new-chat-project";
import type { OpenLink } from "@milagre/shared/model";

const TRAY_ROW = 30;
const TRAY_SLOP = { top: (minTarget - TRAY_ROW) / 2, bottom: (minTarget - TRAY_ROW) / 2 };

/** A new Chat in a Named Link: its Projects, then the issue pickers, in the tray a Project's new Chat has. */
export function LinkTray({
  link,
  linear,
  github,
  disabled,
  pick: [pickLinear, pickGithub],
}: {
  link: Pick<OpenLink, "projects">;
  linear: boolean;
  github: boolean;
  disabled: boolean;
  pick: [linear: () => unknown, github: () => unknown];
}) {
  const styles = useStyles();
  const names = link.projects.map((project) => project.name).join(", ");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}>
      {names ? (
        <View style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, paddingVertical: 6 }}>
          <Icon icon={Link04Icon} tone="ink2" size={12} />
          <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>
            {names}
          </Text>
        </View>
      ) : null}
      {linear && <IssueButton source="linear" labelled={!github && !names} disabled={disabled} onPress={() => void pickLinear()} />}
      {github && <IssueButton source="github" labelled={!linear && !names} disabled={disabled} onPress={() => void pickGithub()} />}
    </View>
  );
}

function IssueButton({ source, labelled, disabled, onPress }: { source: "linear" | "github"; labelled: boolean; disabled: boolean; onPress: () => void }) {
  const styles = useStyles();
  const name = source === "github" ? "GitHub" : "Linear";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Start from a ${name} issue`}
      disabled={disabled}
      onPress={onPress}
      hitSlop={TRAY_SLOP}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingHorizontal: space.md,
        minHeight: TRAY_ROW,
        minWidth: minTarget,
        ...pressStyle({ pressed, disabled }),
      })}
    >
      {source === "github" ? <GithubLogo size={13} /> : <LinearLogo size={13} />}
      {labelled && <Text style={styles.label}>{`${name} issue`}</Text>}
    </Pressable>
  );
}

export function ChatsTrayLabel() {
  const styles = useStyles();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, paddingVertical: 6 }}>
      <Icon icon={BubbleChatIcon} tone="ink2" size={12} />
      <Text style={styles.label}>{CHATS_TRAY_LABEL}</Text>
    </View>
  );
}

type Worktree = { id: number; name: string; path?: string };

export function NewChatTray({
  computerName,
  computers,
  isOpenCopy,
  disabled,
  onComputer,
  isolation,
  onIsolation,
  newWorktree,
  branchName,
  branchDisabled,
  branches,
  base,
  worktrees,
  worktreeId,
  onBranch,
  linear,
  onIssue,
  github,
  onGithubIssue,
  wide,
  onRowWidth,
}: {
  computerName: string | undefined;
  computers: NewChatProject[];
  isOpenCopy: (item: NewChatProject) => boolean;
  disabled: boolean;
  onComputer: (hostId: string, path: string) => void;
  isolation: "local" | "worktree";
  onIsolation: (isolation: "local" | "worktree") => void;
  newWorktree: boolean;
  branchName: string;
  branchDisabled: boolean;
  branches: string[];
  base: string | undefined;
  worktrees: Worktree[];
  worktreeId: number;
  onBranch: (id: string) => void;
  linear: boolean;
  onIssue: () => void;
  github: boolean;
  onGithubIssue: () => void;
  wide: boolean;
  onRowWidth: (width: number) => void;
}) {
  const styles = useStyles();
  const local = isolation === "local";
  const inset = wide ? space.lg : space.md;
  const computerCap = wide ? 172 : 140;
  const branchCap = wide ? 204 : 180;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: wide ? space.xs : 0 }} onLayout={(event) => onRowWidth(event.nativeEvent.layout.width)}>
      <PullDown
        label="Choose computer"
        hitSlop={TRAY_SLOP}
        style={{ flexShrink: 1 }}
        nativeTrigger={{ title: computerName, systemImage: "desktopcomputer", icon: "computer", disabled, maxWidth: computerCap }}
        sections={[
          {
            title: "Run on",
            items: computers.map((item) => ({
              id: `${item.hostId}\n${item.path}`,
              title: item.hostName,
              subtitle: item.offline ? "Offline" : item.path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~"),
              systemImage: "desktopcomputer",
              icon: "computer",
              checked: isOpenCopy(item),
              disabled: disabled || item.offline,
            })),
          },
        ]}
        onSelect={(id) => {
          const [hostId = "", ...rest] = id.split("\n");
          if (!disabled) onComputer(hostId, rest.join("\n"));
        }}
      >
        <View
          style={{
            maxWidth: computerCap,
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: inset,
            minHeight: TRAY_ROW,
            opacity: disabled ? DISABLED_OPACITY.control : 1,
          }}
        >
          <Icon icon={ComputerIcon} tone="ink2" size={12} />
          <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>
            {computerName}
          </Text>
          <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
        </View>
      </PullDown>
      <PullDown
        label="Choose isolation"
        hitSlop={TRAY_SLOP}
        nativeTrigger={{
          title: local ? "Local" : "New Worktree",
          systemImage: local ? "laptopcomputer" : "arrow.triangle.branch",
          icon: local ? "laptop" : "fork",
          disabled,
        }}
        sections={[
          {
            title: "Isolation",
            items: [
              { id: "local", title: "Local", systemImage: "laptopcomputer", icon: "laptop", checked: local, disabled },
              { id: "worktree", title: "New Worktree", systemImage: "arrow.triangle.branch", icon: "fork", checked: !local, disabled },
            ],
          },
        ]}
        onSelect={(id) => {
          if (!disabled) onIsolation(id === "worktree" ? "worktree" : "local");
        }}
      >
        <View
          style={{
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: inset,
            minHeight: TRAY_ROW,
            opacity: disabled ? DISABLED_OPACITY.control : 1,
          }}
        >
          <Icon icon={local ? LaptopIcon : GitForkIcon} tone="ink2" size={12} />
          <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>
            {local ? "Local" : "New Worktree"}
          </Text>
          <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
        </View>
      </PullDown>
      <PullDown
        label="Choose branch"
        hitSlop={TRAY_SLOP}
        style={{ flexShrink: 1 }}
        searchable={{
          placeholder: newWorktree ? "Search branches" : "Search Worktrees",
          emptyLabel: newWorktree ? "No branches found." : "No worktrees found.",
        }}
        nativeTrigger={{ title: branchName, systemImage: "arrow.triangle.branch", disabled: branchDisabled, maxWidth: branchCap }}
        sections={[
          {
            title: newWorktree ? "Branch from" : "Choose a Worktree",
            items: newWorktree
              ? branches.map((item) => ({ id: item, title: item, checked: item === base, systemImage: "arrow.triangle.branch", disabled: branchDisabled }))
              : worktrees.map((item) => ({
                  id: String(item.id),
                  title: item.name,
                  subtitle: item.path?.split("/").findLast(Boolean),
                  checked: item.id === worktreeId,
                  systemImage: "arrow.triangle.branch",
                  disabled,
                })),
          },
        ]}
        onSelect={(id) => {
          if (!branchDisabled) onBranch(id);
        }}
      >
        <View
          style={{
            maxWidth: branchCap,
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: inset,
            minHeight: TRAY_ROW,
            opacity: branchDisabled ? DISABLED_OPACITY.control : 1,
          }}
        >
          <Icon icon={GitBranchIcon} tone="ink2" size={12} />
          <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>
            {branchName}
          </Text>
          <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
        </View>
      </PullDown>
      {linear && <IssueButton source="linear" labelled={wide && !github} disabled={disabled} onPress={onIssue} />}
      {github && <IssueButton source="github" labelled={wide && !linear} disabled={disabled} onPress={onGithubIssue} />}
    </View>
  );
}
