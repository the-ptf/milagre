import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon, CloudUploadIcon, LinkSquare02Icon, MoreHorizontalIcon } from "./icon-data";
import { pullRequestStack } from "@milagre/shared/pull-request-list";
import { mergeStatus, resolveConflictsMessage, type PullRequestDetail } from "@milagre/shared/pull-request-review";
import type { Client } from "./client";
import { Icon, type IconData } from "./icons";
import { ErrorNotice, PageScroll, PillButton, PullDown, Segmented, pressStyle, tap, useStyles } from "./ui";
import { fonts, useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { usePrDetail } from "./pr-store";
import { prChoiceKey, prefillChat, sendToChat, type PrChoice } from "./pr-chat";
import { isOldMacError } from "./file-mentions";
import { useRpc } from "./use-rpc";
import type { PrPage } from "./pr-nav";
import type { DiffFilesResult } from "@milagre/shared/git-diff";
import { Avatar } from "./pr-lists";
import { agoLabel, askPrefill, middleTruncate, notInPrLine, repoOf } from "./pr-review";
import { PR_LIFECYCLE, lifecycleOf } from "./pr-state-mark";
import { usePrActions } from "./pr-actions";
import { fixOpenFindings, usePrAgentReview, useReviewForMe } from "./review-findings";
import { StatusCard } from "./pr-status-card";
import { ChangedFiles, Counts, Description, LabelsRow } from "./pr-overview-sections";
import { PrActivity } from "./pr-activity";
import { PrWorkBar, WORK_BAR_HEIGHT, type WorkAction } from "./pr-work-bar";
import { useListedPullRequests } from "./use-pull-requests";
import { openChat } from "./tab-navigation";

const NO_CHOICES: PrChoice[] = [];
const PULL_TO_CLOSE = 80;

function usePageGestures(onPullDown: (() => void) | undefined, reloads: (() => unknown)[]) {
  const [refreshing, setRefreshing] = useState(false);
  const reload = () => reloads.forEach((run) => run());
  if (onPullDown) {
    return {
      reload,
      scroll: {
        onScrollEndDrag: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          const { contentOffset, contentInset } = event.nativeEvent;
          if (contentOffset.y + contentInset.top < -PULL_TO_CLOSE) onPullDown();
        },
      },
    };
  }
  return {
    reload,
    scroll: {
      refreshControl: (
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            reload();
            setTimeout(() => setRefreshing(false), 500);
          }}
        />
      ),
    },
  };
}

export type PrOverviewProps = {
  reviewClient?: Client | null;
  client: Client;
  cwd: string;
  number: number;
  chatKey?: string;
  onOpen: (page: PrPage, extra?: Record<string, string>) => void;
  onChat: () => void;
  onClose?: () => void;
  /** Where the header's leading button leads: back out of the phone's sheet, or closed on the iPad's pane. */
  closeKind?: "back" | "close";
  /** In a sheet: pulling the page down past its top calls this, to close it as the sheet's grabber does. */
  onPullDown?: () => void;
  /** Starts a new Chat on the PR's branch with this text in its composer; only where the PR's Worktree is known. */
  onNewChat?: (prefill: string) => void;
  choices?: PrChoice[];
  onPick?: (key: string) => void;
  project?: { name: string; path: string };
  onChanges?: () => void;
};

/** The PR sheet, and the iPad panel's PR tab: what the PR is, an Overview of where it stands and its Activity. */
export function PrOverview({
  client,
  reviewClient = client,
  cwd,
  number,
  chatKey,
  onOpen,
  onChat,
  onClose,
  closeKind = "back",
  onPullDown,
  onNewChat,
  choices = NO_CHOICES,
  onPick,
  onChanges,
  project,
}: PrOverviewProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { pr, error, loading, refresh } = usePrDetail(client, cwd, number);
  const oldMac = !pr && isOldMacError(error);
  const { data: branchPr } = useRpc<{ number: number; url: string } | null>(oldMac ? client : null, "worktree:pull-request", [cwd]);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"overview" | "activity">("overview");
  const scroller = useRef<ScrollViewInstance>(null);
  const filesAt = useRef(0);
  const actions = usePrActions(client, cwd, pr);
  const agent = usePrAgentReview(reviewClient, pr?.url ?? "");
  const forMe = useReviewForMe(pr, agent.enabled);
  const listed = useListedPullRequests();
  const local = useRpc<DiffFilesResult>(onChanges ? client : null, "git:diff-files", [{ cwd, mode: "uncommitted" }]);
  const [localCount, setLocalCount] = useState(0);
  const counted = local.data?.isRepo ? local.data.files.length : null;
  if (counted !== null && counted !== localCount) setLocalCount(counted);
  const { reload, scroll } = usePageGestures(onPullDown, [refresh, local.refresh, agent.refresh]);
  const leading = onClose ? (
    <RoundButton label={closeKind === "back" ? "Back" : "Close"} icon={closeKind === "back" ? ArrowLeft01Icon : Cancel01Icon} onPress={onClose} />
  ) : null;

  if (!pr) return <PrLoading close={leading} number={number} oldMac={oldMac} branchPr={branchPr} error={error} loading={loading} refresh={refresh} />;

  const isOpen = pr.state === "OPEN";
  const description = pr.body.trim();
  const localLine = onChanges && isOpen ? notInPrLine(localCount, pr.localCommits ?? 0) : "";
  const row = listed.find((entry) => entry.url === pr.url);
  const stack = pullRequestStack(listed, pr.url);
  const status = mergeStatus(pr);
  const openGitHub = (url = pr.url) => void Linking.openURL(url).catch(() => {});
  const ask = () => {
    if (prefillChat(chatKey, askPrefill(pr))) onChat();
    else setNotice("Open this PR's Chat to ask about it.");
  };
  const showFiles = () => {
    setTab("overview");
    setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, filesAt.current - space.lg), animated: true }), 50);
  };
  const resolve = async () => {
    const sent = await sendToChat(chatKey, resolveConflictsMessage(pr));
    if (sent === "unavailable") openGitHub(`${pr.url}/conflicts`);
    else onChat();
  };
  const work = workActions({
    agent,
    reviewClient,
    ask,
    onNewChat: onNewChat && (() => onNewChat(askPrefill(pr))),
    onError: setNotice,
  });

  const menu = (
    <PrMenu pr={pr} cwd={cwd} choices={choices} project={project} onPick={onPick} onOpen={onOpen} onAsk={ask} onGitHub={() => openGitHub()} onReload={reload} />
  );

  return (
    <View collapsable={false} style={{ flex: 1 }}>
      <PrHeader pr={pr} leading={leading} menu={menu} />
      <PageScroll
        ref={scroller}
        {...scroll}
        contentContainerStyle={{ gap: space.lg, paddingTop: space.md, paddingBottom: WORK_BAR_HEIGHT + Math.max(insets.bottom, space.lg) + space.xl }}
      >
        <StateLine pr={pr} actions={actions} />
        <Text selectable accessibilityRole="header" style={{ color: colors.ink, fontSize: type.title2, lineHeight: lineHeight.title2, fontWeight: "600" }}>
          {pr.title}
        </Text>
        <PrMeta pr={pr} localLine={localLine} onChanges={onChanges} onCopied={setNotice} />
        {!!notice && (
          <Text accessibilityLiveRegion="polite" style={styles.caption}>
            {notice}
          </Text>
        )}
        <Segmented
          label="PR view"
          value={tab}
          options={[
            { value: "overview", title: "Overview" },
            { value: "activity", title: "Activity" },
          ]}
          onChange={(value) => setTab(value as "overview" | "activity")}
        />
        {tab === "activity" ? (
          <PrActivity
            pr={pr}
            client={client}
            cwd={cwd}
            agentName={forMe.name}
            agentReview={agent.review ? { reviewedAt: agent.review.reviewedAt, summary: agent.review.summary, open: agent.open } : null}
            onOpenFile={(path) => onOpen("diff", { path })}
            onFindings={() => setTab("overview")}
          />
        ) : (
          <>
            <StatusCard
              pr={pr}
              client={reviewClient ?? client}
              actions={actions}
              stack={stack}
              agent={agent}
              forMe={forMe}
              onReviewers={() => onOpen("reviewers")}
              onReview={() => onOpen("review")}
              onResolve={() => void resolve()}
            />
            {isOpen && (status.title === "Behind" || status.title === "Blocked") ? <Text style={styles.footnote}>{status.detail}</Text> : null}
            <LabelsRow pr={pr} onEdit={isOpen ? () => onOpen("labels") : undefined} />
            {description ? <Description text={description} client={client} cwd={cwd} /> : null}
            <View onLayout={(event) => (filesAt.current = event.nativeEvent.layout.y)}>
              <ChangedFiles pr={pr} onOpenFile={(path) => onOpen("diff", { path })} />
            </View>
          </>
        )}
      </PageScroll>
      <PrWorkBar
        chats={row?.chats ?? []}
        actions={work}
        onFiles={showFiles}
        onOpenChat={(chat) => openChat({ pathname: "/chat", params: { id: String(chat.chatId), projectPath: chat.projectPath, hostId: chat.computerId } })}
      />
    </View>
  );
}

type Agent = ReturnType<typeof usePrAgentReview>;

function workActions({
  agent,
  reviewClient,
  ask,
  onNewChat,
  onError,
}: {
  agent: Agent;
  reviewClient: Client | null | undefined;
  ask: () => void;
  onNewChat?: () => void;
  onError: (message: string) => void;
}): WorkAction[] {
  const fixable = agent.review && agent.open ? agent.review : null;
  const fix =
    fixable && reviewClient
      ? {
          id: "fix",
          title: `Fix in Chat (${agent.open} ${agent.open === 1 ? "finding" : "findings"})`,
          run: () =>
            void fixOpenFindings(reviewClient, fixable).then(agent.refresh, (cause: unknown) =>
              onError(cause instanceof Error ? cause.message : "Could not start the fix."),
            ),
        }
      : null;
  const fresh = onNewChat ? { id: "new", title: "New Chat on this branch", run: onNewChat } : null;
  return [fix, { id: "ask", title: "Ask a Chat", run: ask }, fresh].filter((action): action is WorkAction => !!action);
}

function PrMenu({
  pr,
  cwd,
  choices,
  project,
  onPick,
  onOpen,
  onAsk,
  onGitHub,
  onReload,
}: {
  pr: PullRequestDetail;
  cwd: string;
  choices: PrChoice[];
  project?: { name: string; path: string };
  onPick?: (key: string) => void;
  onOpen: (page: PrPage) => void;
  onAsk: () => void;
  onGitHub: () => void;
  onReload: () => void;
}) {
  const pending = pr.pendingReview?.count ?? 0;
  const review = pr.state === "OPEN" ? [{ id: "review", title: pending ? `Submit review (${pending})` : "Review", systemImage: "text.bubble" }] : [];
  const picks =
    choices.length > 1 && onPick
      ? [
          {
            title: "This Chat's PRs",
            items: choices.map((choice, index) => ({
              id: `pr:${index}`,
              title: `#${choice.number} ${choice.title}`,
              subtitle: choice.project,
              checked: choice.number === pr.number && (!choice.cwd || choice.cwd === cwd),
            })),
          },
        ]
      : [];
  return (
    <PullDown
      label="PR actions"
      title={project ? `In ${project.name}` : undefined}
      sections={[
        { items: [...review, { id: "ask", title: "Ask Chat", systemImage: "sparkles" }] },
        ...picks,
        {
          items: [
            { id: "github", title: "Open on GitHub", systemImage: "safari" },
            { id: "copy", title: "Copy link", systemImage: "link" },
            { id: "refresh", title: "Refresh", systemImage: "arrow.clockwise" },
          ],
        },
      ]}
      onSelect={(id) => {
        if (id === "review") onOpen("review");
        else if (id === "ask") onAsk();
        else if (id.startsWith("pr:")) {
          const choice = choices[Number(id.slice(3))];
          if (choice) onPick?.(prChoiceKey(choice));
        } else if (id === "github") onGitHub();
        else if (id === "copy") void Clipboard.setStringAsync(pr.url);
        else if (id === "refresh") onReload();
      }}
    >
      <RoundButton label="PR actions" icon={MoreHorizontalIcon} />
    </PullDown>
  );
}

/** Who opened the PR and when it moved, its branches (a tap copies the branch), and the Worktree's work not in it yet. */
function PrMeta({
  pr,
  localLine,
  onChanges,
  onCopied,
}: {
  pr: PullRequestDetail;
  localLine: string;
  onChanges?: () => void;
  onCopied: (notice: string) => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const mono = { color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontFamily: fonts.mono } as const;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Avatar login={pr.author} size={20} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
          {pr.author}
        </Text>
        {pr.updatedAt ? <Text style={styles.footnote}>Updated {agoLabel(pr.updatedAt)}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Branch ${pr.headRefName} into ${pr.baseRefName}. Copy the branch name`}
        onPress={() => {
          tap();
          void Clipboard.setStringAsync(pr.headRefName);
          onCopied(`Copied ${pr.headRefName}.`);
        }}
        style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.xs }, pressStyle({ pressed })]}
      >
        <Text style={mono}>{pr.baseRefName}</Text>
        <Text style={[mono, { color: colors.ink4 }]}>←</Text>
        <Text numberOfLines={1} style={[mono, { flexShrink: 1 }]}>
          {middleTruncate(pr.headRefName, 36)}
        </Text>
      </Pressable>
      {localLine ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${localLine}. Show the changes`}
          onPress={() => {
            tap();
            onChanges?.();
          }}
          style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.sm }, pressStyle({ pressed })]}
        >
          <Icon icon={CloudUploadIcon} tone="orange" size={12} />
          <Text style={{ color: colors.orangeInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>{localLine}</Text>
          <Icon icon={ArrowRight01Icon} tone="orange" size={12} />
        </Pressable>
      ) : null}
    </>
  );
}

function PrHeader({ pr, leading, menu }: { pr: PullRequestDetail; leading: React.ReactNode; menu: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.gutter, paddingBottom: space.sm }}>
      <View style={{ width: 36 }}>{leading}</View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${repoOf(pr.url)} #${pr.number}, open on GitHub`}
        onPress={() => void Linking.openURL(pr.url).catch(() => {})}
        style={({ pressed }) => [{ flex: 1, alignItems: "center" }, pressStyle({ pressed })]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
            #{pr.number}
          </Text>
          <Icon icon={LinkSquare02Icon} tone="ink3" size={12} />
        </View>
        <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
          {repoOf(pr.url)}
        </Text>
      </Pressable>
      <View style={{ width: 36 }}>{menu}</View>
    </View>
  );
}

/** The PR's state with what changes it (Ready for review, Convert to draft), then its size. */
function StateLine({ pr, actions }: { pr: PullRequestDetail; actions: ReturnType<typeof usePrActions> }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const state = PR_LIFECYCLE[lifecycleOf(pr)];
  const badge = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 28 }}>
      {actions.busy ? <ActivityIndicator size="small" color={colors[state.tone]} /> : <Icon icon={state.icon} tone={state.tone} size={16} strokeWidth={2} />}
      <Text style={{ color: colors[state.ink], fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>{state.label}</Text>
      {pr.state === "OPEN" ? <Icon icon={ArrowDown01Icon} tone="ink3" size={12} /> : null}
    </View>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      {pr.state === "OPEN" ? (
        <PullDown
          label={`${state.label}. Change`}
          sections={[
            {
              items: [
                pr.isDraft
                  ? { id: "ready", title: "Ready for review", systemImage: "eye" }
                  : { id: "draft", title: "Convert to draft", systemImage: "pencil.and.outline" },
              ],
            },
          ]}
          onSelect={(id) => actions.draft(id === "draft")}
        >
          {badge}
        </PullDown>
      ) : (
        badge
      )}
      <Counts additions={pr.additions} deletions={pr.deletions} />
      <Text style={styles.footnote}>
        · {pr.changedFiles.toLocaleString()} {pr.changedFiles === 1 ? "file" : "files"}
      </Text>
    </View>
  );
}

function PrLoading({
  close,
  number,
  oldMac,
  branchPr,
  error,
  loading,
  refresh,
}: {
  close: React.ReactNode;
  number: number;
  oldMac: boolean;
  branchPr: { number: number; url: string } | null;
  error: string;
  loading: boolean;
  refresh: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      {close && <View style={{ flexDirection: "row", paddingHorizontal: space.gutter, paddingBottom: space.xs }}>{close}</View>}
      {oldMac ? (
        <View style={{ padding: space.gutter, gap: space.lg }}>
          <Text style={[styles.label, { fontSize: type.callout, lineHeight: lineHeight.callout }]}>
            Update Milagre on this computer to review PR #{number} here.
          </Text>
          <Text style={styles.muted}>{"This computer's Milagre is older than the PR panel."}</Text>
          {branchPr?.number === number && branchPr.url && (
            <View style={{ flexDirection: "row" }}>
              <PillButton title="Open on GitHub" icon={LinkSquare02Icon} secondary onPress={() => void Linking.openURL(branchPr.url).catch(() => {})} />
            </View>
          )}
        </View>
      ) : error ? (
        <View style={{ padding: space.gutter }}>
          <ErrorNotice message={error} retry={refresh} retryTitle="Try again" />
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg }}>
          {loading && <ActivityIndicator color={colors.ink3} />}
          <Text style={styles.muted}>Reading PR #{number}…</Text>
        </View>
      )}
    </View>
  );
}

function RoundButton({ label, icon, onPress }: { label: string; icon: IconData; onPress?: () => void }) {
  const { colors } = useTheme();
  const body = (
    <View
      accessible={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        width: 36,
        height: 36,
        borderRadius: radius.full,
        backgroundColor: colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.lineStrong,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon icon={icon} tone="ink" size={16} />
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => pressStyle({ pressed })}
    >
      {body}
    </Pressable>
  );
}
