import { radius, space } from "./design-tokens";
import { ChatSwipeRow } from "./chat-swipe-row";
import { type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { GitBranchIcon, Link04Icon, MoreHorizontalIcon, PinIcon } from "./icon-data";
import { chatMarkTone } from "@milagre/shared/chats";
import type { PullRequest } from "@milagre/shared/model";
import { CHATS_GROUP_LABEL, NO_PROJECT_LABEL } from "@milagre/shared/chats-home";
import { chatsRowDetail } from "./chats-group";
import { linkedAccessibilityLabel } from "./chat-links";
import { type ChatMark } from "./indicators";
import { backgroundLabel } from "@milagre/shared/chat-activity";
import { ChatMarkIcon } from "./status-indicators";
import { Icon, SpinnerRing } from "./icons";
import { tap } from "./primitives/tap";
import { DISABLED_OPACITY, PullDown } from "./ui";
import { HoverView } from "./primitives/hover";
import { ChatsHomeIcon, ProjectIcon } from "./project-icon";
import { useNavigationChatMenu } from "./navigation-chat-menu";
import { canOpenBeside } from "./split-chats";
import { ArchivingOverlay } from "./archive-progress";
import { ChatPullRequestChips, InlinePullRequestLinks } from "./chat-pull-request-chips";
import { requestPullRequest } from "./pr-chat";
import { inkFor, useTheme, type Palette } from "./theme";
import { activityAgo } from "@milagre/shared/chat-row";
import { WaitingLabel } from "./offline-tray";
import { useS } from "./navigation-styles";
import { useActivityClock } from "./chat-row-store";
import { ComputerTag } from "./navigation-chrome";
import type { RowActions, RowProps, RowView } from "./navigation-row";
import { tabSet } from "./workspace-tabs-store";
import { rowChat } from "./workspace-tabs-kinds";

const AVATAR = 32;
const SUBCHAT_AVATAR = 24;
const AVATAR_GAP = 12;
const SUBCHAT_MIN_HEIGHT = 46;
const INBOX_AVATAR_LEFT = 16;
const GROUPED_MARGIN = 8;
const GROUPED_AVATAR_LEFT = GROUPED_MARGIN + 12;
const asksYou = (mark: ChatMark) => mark === "question" || mark === "waiting";
const subchatAvatarLeft = (rootLeft: number, depth: number) => rootLeft + AVATAR / 2 + AVATAR_GAP + SUBCHAT_AVATAR * (depth - 1);
const labels: Record<ChatMark, string> = {
  idle: "",
  running: "Running",
  background: "In the background",
  question: "Needs reply",
  waiting: "Needs approval",
  interrupted: "Interrupted",
  failed: "Failed",
  unread: "Unread",
};

type ChatRowContext = RowProps<"chat"> & { s: ReturnType<typeof useS>; colors: Palette; now: number };
type ChatRowBase = ChatRowContext & RowView & RowActions;

function chatRowSelection(ctx: ChatRowBase) {
  const { item, copy, currentHostId, currentPath, activeChatId, openRoot, wide, beside, archivingChats, archiveRequests, doneHours } = ctx;
  const offline = item.reach === "offline";
  const title = item.title;
  const besideRow = {
    hostId: item.hostId,
    projectPath: item.path,
    chatId: item.chat.id,
    archived: item.chat.archived,
    offline,
  };
  const offerBeside = canOpenBeside(
    besideRow,
    {
      wide,
      hostId: currentHostId,
      projectPath: currentPath,
      chatId: activeChatId,
    },
    beside,
  );
  const isBeside = wide && activeChatId !== undefined && beside?.hostId === item.hostId && beside.projectPath === item.path && beside.chatId === item.chat.id;
  const here = currentHostId === item.hostId;
  const tabOpen = here && currentPath === item.path && activeChatId !== undefined && !!item.folded?.chats.includes(activeChatId);
  const standIn = (!!item.family?.folded && here && openRoot === `${item.path}#${item.chat.id}`) || tabOpen;
  const selected = (currentHostId === item.hostId && currentPath === item.path && activeChatId === item.chat.id) || isBeside || standIn;
  const linked = item.linked ?? [];
  const doneable = doneHours[item.hostId] !== undefined;
  const archiving =
    archivingChats.has(`${copy?.project.path ?? item.path}#${item.chat.id}`) &&
    (item.hostId === currentHostId || archiveRequests.has(`${item.hostId}|${item.path}#${item.chat.id}`));
  return {
    offline,
    title,
    besideRow,
    offerBeside,
    isBeside,
    standIn,
    selected,
    linked,
    doneable,
    archiving,
  };
}

function chatRowLook(ctx: ChatRowBase & ReturnType<typeof chatRowSelection>) {
  const { item, copy, colors, rowShow, chatList, offline, title, linked } = ctx;
  const tone = chatMarkTone(item.mark);
  const pullRequests = rowShow.pullRequests ? item.pullRequests || [] : [];
  const linearIssue = rowShow.linearIssue ? item.linearIssue : undefined;
  const hasChips = pullRequests.length > 0 || !!linearIssue;
  const worktreeDiff = rowShow.diff && !copy?.project.link && !item.home ? copy?.project.state.worktrees[item.chat.worktree_id]?.diff : undefined;
  const diff = worktreeDiff && (worktreeDiff.added > 0 || worktreeDiff.removed > 0) ? worktreeDiff : undefined;
  const lastAt = rowShow.lastActivity ? item.chat.summary?.lastAt : undefined;
  const branchLine = copy?.project.link ? `Shared Chat · ${copy.project.link.projects.length} Projects` : rowShow.branch ? item.worktree : "";
  const asking = !!item.subchat && asksYou(item.mark);
  const markLabel = asking ? "Needs you" : item.mark === "background" && item.background ? backgroundLabel(item.background) : labels[item.mark];
  const markWord = item.mark === "running" || item.mark === "background" ? "" : markLabel;
  const markColor = asking ? colors.orangeInk : inkFor(colors, tone);
  const family = item.family;
  const familyLabel = family
    ? `${family.folded ? "Show" : "Hide"} ${family.count} Subchat${family.count === 1 ? "" : "s"}${family.asking ? ", one needs you" : ""}`
    : "";
  const depth = item.depth ?? 1;
  const subchatIndent = item.indent ? { paddingLeft: item.indent } : null;
  const grouped = chatList !== "list";
  const avatarLeft = item.subchat ? subchatAvatarLeft(grouped ? GROUPED_AVATAR_LEFT : INBOX_AVATAR_LEFT, depth) : undefined;
  const label = `${title}${item.chat.pinned ? ", pinned" : ""}, ${grouped ? item.worktree : `${item.project}, ${item.worktree}`}${markLabel ? `, ${markLabel}` : ""}${item.many ? `, ${item.hostName}${offline ? ", offline" : ""}` : ""}${linked.length ? `, ${linkedAccessibilityLabel(linked)}` : ""}`;
  return {
    tone,
    pullRequests,
    linearIssue,
    hasChips,
    worktreeDiff,
    diff,
    lastAt,
    branchLine,
    markLabel,
    markWord,
    markColor,
    family,
    familyLabel,
    depth,
    subchatIndent,
    grouped,
    avatarLeft,
    label,
  };
}

function chatRowPieces(ctx: ChatRowBase & ReturnType<typeof chatRowSelection> & ReturnType<typeof chatRowLook>) {
  const {
    item,
    copy,
    s,
    colors,
    currentHostId,
    now,
    chatList,
    selectedFill,
    clientOf,
    enter,
    act,
    foldSubchats,
    offline,
    selected,
    linked,
    archiving,
    diff,
    lastAt,
    branchLine,
    markWord,
    family,
    familyLabel,
    avatarLeft,
    background,
    grouped,
  } = ctx;
  const facts = (
    <>
      {diff && (
        <Text style={[s.detail, { fontVariant: ["tabular-nums"] }]}>
          <Text style={{ color: colors.add }}>+{diff.added}</Text> <Text style={{ color: colors.remove }}>−{diff.removed}</Text>
        </Text>
      )}
      {lastAt !== undefined && chatList !== "list" && <Text style={[s.detail, { fontVariant: ["tabular-nums"] }]}>{activityAgo(lastAt, now)}</Text>}
    </>
  );
  const linkedIcon = linked.length ? (
    <View accessible accessibilityLabel={linkedAccessibilityLabel(linked)}>
      <Icon icon={Link04Icon} tone="ink3" size={12} />
    </View>
  ) : null;
  const openPullRequest =
    item.hostId === currentHostId && !copy?.project.link && !item.pending
      ? (pr: PullRequest) => {
          requestPullRequest(`${item.path}#${item.chat.id}`, pr.number);
          void enter(item.hostId, item.path, item.chat.id);
        }
      : undefined;
  const openRow = () => {
    if (archiving) return;
    void enter(item.hostId, item.path, rowChat(tabSet, item.hostId, item.path, item.chat.id, item.folded), item.pending);
  };
  const foldFamily = () => {
    tap();
    foldSubchats(item.key);
  };
  const badge = (inline: boolean) =>
    family ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={familyLabel}
        accessibilityState={{ expanded: !family.folded }}
        hitSlop={13}
        onPress={foldFamily}
        style={[s.subchatBadge, { borderColor: selected ? selectedFill : background, backgroundColor: background }, inline && s.inlineSubchatBadge]}
      >
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: radius.full,
              backgroundColor: family.asking ? colors.orange : family.folded ? colors.lineStrong : colors.accentTint,
            },
          ]}
        />
        <Text
          style={[
            s.subchatBadgeText,
            {
              color: family.asking ? colors.onOrange : family.folded ? colors.ink2 : colors.accentInk,
            },
          ]}
        >
          {family.count}
        </Text>
      </Pressable>
    ) : null;
  const familyBadge = badge(false);
  const inlineFamilyBadge = badge(true);
  const subchatGuide =
    avatarLeft !== undefined ? (
      <View pointerEvents="none" style={[s.subchatGuide, { left: (item.indent ?? 0) + avatarLeft - AVATAR_GAP, backgroundColor: colors.line }]} />
    ) : null;
  const avatar = item.subchat ? SUBCHAT_AVATAR : AVATAR;
  const rowProjectIcon = (
    <View pointerEvents="box-none">
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {item.home ? <ChatsHomeIcon size={avatar} /> : <ProjectIcon client={clientOf(item.hostId)} path={item.members?.[0]?.path ?? item.path} size={avatar} />}
      </View>
      {!archiving && familyBadge}
    </View>
  );
  const computerTag = grouped && item.shared ? <ComputerTag name={item.hostName} offline={offline} /> : null;
  const secondLine = !!computerTag || !!branchLine || !!diff || lastAt !== undefined || !!item.chat.pinned || !!linkedIcon || !!markWord;
  const selectRowAction = (action: string) => {
    if (!item.pending && !archiving) void act(item, action);
  };
  return {
    facts,
    linkedIcon,
    openPullRequest,
    openRow,
    foldFamily,
    familyBadge,
    inlineFamilyBadge,
    subchatGuide,
    rowProjectIcon,
    computerTag,
    secondLine,
    selectRowAction,
  };
}

function chatRowParts(ctx: ChatRowContext) {
  const base: ChatRowBase = { ...ctx, ...ctx.view, ...ctx.view.actions };
  const selection = { ...base, ...chatRowSelection(base) };
  const look = { ...selection, ...chatRowLook(selection) };
  return { ...look, ...chatRowPieces(look) };
}
type ChatRowParts = ReturnType<typeof chatRowParts> & { menu: ReturnType<typeof useNavigationChatMenu> };

export function NavigationChatRow(props: RowProps<"chat">) {
  const s = useS();
  const { colors } = useTheme();
  const now = useActivityClock(props.view.rowShow.lastActivity || !!props.item.home);
  const row = chatRowParts({ ...props, s, colors, now });
  const parts = { ...row, menu: useNavigationChatMenu(row) };
  if (props.item.home && parts.chatList !== "list") return homeChatRow(parts);
  if (!parts.grouped) return inboxChatRow(parts);
  return groupedChatRow(parts);
}

/** The swipe row, hover fill, selection and archiving overlay every chat row shares; `nested` rows indent under their parent. */
function chatRowFrame(p: ChatRowParts, base: StyleProp<ViewStyle>[], content: ReactNode, nested = true) {
  const { item, copy, colors, offline, selectedFill, background, act, selected, doneable, archiving, title, subchatGuide, subchatIndent } = p;
  return (
    <ChatSwipeRow
      unread={!!item.chat.unread}
      disabled={offline || !!item.pending || archiving || !!item.chat.archived || !copy}
      doneable={doneable}
      background={background}
      onAction={(action) => act(item, action)}
    >
      <View
        pointerEvents={archiving ? "none" : "auto"}
        style={{
          opacity: offline ? DISABLED_OPACITY.row : 1,
          ...(nested ? subchatIndent : null),
        }}
      >
        {nested && subchatGuide}
        <HoverView
          style={[
            ...base,
            {
              backgroundColor: selected && !archiving ? selectedFill : "transparent",
            },
          ]}
          hoverStyle={!selected && !archiving ? { backgroundColor: colors.hover } : undefined}
        >
          {content}
          {archiving && <ArchivingOverlay title={title} />}
        </HoverView>
      </View>
    </ChatSwipeRow>
  );
}

function chatRowTitle(p: ChatRowParts, lines: number) {
  const { item, s, colors, selected, title } = p;
  return (
    <Text
      numberOfLines={lines}
      style={[
        s.chatTitle,
        {
          color: item.chat.unread || selected ? colors.ink : colors.ink2,
          fontWeight: item.chat.unread ? "600" : "500",
        },
      ]}
    >
      {title}
    </Text>
  );
}

function chatRowMore(p: ChatRowParts) {
  const { item, s, act, title, archiving } = p;
  return (
    !item.pending &&
    !archiving && (
      <PullDown sections={p.menu} label={`Actions for ${title}`} title={title} onSelect={(action) => void act(item, action)}>
        <View style={s.rowMore}>
          <Icon icon={MoreHorizontalIcon} tone="ink3" size={18} />
        </View>
      </PullDown>
    )
  );
}

function homeChatRow(p: ChatRowParts) {
  const { item, s, offline, now, enter, title, markLabel, markWord, markColor, archiving, selectRowAction } = p;
  const detail = chatsRowDetail(item.hostName + (offline ? ", offline" : ""), item.chat.summary?.lastAt, now);
  return chatRowFrame(
    p,
    [s.chat, s.grouped],
    <>
      <View
        style={{ flex: 1, opacity: archiving ? DISABLED_OPACITY.row : 1 }}
        accessibilityElementsHidden={archiving}
        importantForAccessibility={archiving ? "no-hide-descendants" : "auto"}
      >
        <PullDown
          sections={p.menu}
          label={`${title}${item.chat.pinned ? ", pinned" : ""}, ${NO_PROJECT_LABEL}, ${detail}${markLabel ? `, ${markLabel}` : ""}`}
          title={title}
          onSelect={selectRowAction}
          onPress={() => {
            if (!archiving) void enter(item.hostId, item.path, item.chat.id, item.pending);
          }}
          style={{ flex: 1 }}
        >
          <View style={s.chatBody}>
            <ChatMarkIcon mark={item.mark} background={item.background} />
            <View style={{ flex: 1, gap: space.xs }}>
              {chatRowTitle(p, 2)}
              <View
                style={{
                  flexDirection: "row",
                  gap: space.xs,
                  alignItems: "center",
                }}
              >
                {item.chat.pinned && <Icon icon={PinIcon} tone="ink3" size={12} />}
                <Text numberOfLines={1} style={[s.detail, { flexShrink: 1, fontVariant: ["tabular-nums"] }]}>
                  {detail}
                </Text>
                {!!markWord && <Text style={[s.detail, { color: markColor }]}>{markWord}</Text>}
                <WaitingLabel computerId={item.hostId} owner={item.path} sessionId={item.chat.id} style={s.detail} />
              </View>
            </View>
          </View>
        </PullDown>
      </View>
      {chatRowMore(p)}
    </>,
    false,
  );
}

const INBOX_LEFT = 16;
const INBOX_PROJECT_ICON = 16;

function inboxTrailing(p: ChatRowParts) {
  const { item, s, colors, now, lastAt } = p;
  if (item.mark === "running" || item.mark === "background")
    return (
      <View style={s.inboxTrailing}>
        <SpinnerRing size={12} tone="accent" />
      </View>
    );
  if (item.mark === "question" || item.mark === "waiting" || item.mark === "failed")
    return (
      <View style={s.inboxTrailing}>
        <ChatMarkIcon mark={item.mark} />
      </View>
    );
  return (
    <>
      {lastAt !== undefined && <Text style={[s.inboxTime, item.chat.unread && { color: colors.ink, fontWeight: "500" }]}>{activityAgo(lastAt, now)}</Text>}
      {item.chat.unread && (
        <View style={s.inboxTrailing}>
          <View style={[s.unread, { backgroundColor: colors[chatMarkTone("unread")] }]} />
        </View>
      )}
    </>
  );
}

function inboxProject(p: ChatRowParts) {
  const { item, copy, s, clientOf } = p;
  if (copy?.project.link)
    return (
      <>
        <Icon icon={Link04Icon} tone="ink3" size={12} />
        <Text numberOfLines={1} style={[s.inboxText, { flexShrink: 1 }]}>
          {copy.project.link.projects.length} Projects
        </Text>
      </>
    );
  return (
    <>
      {item.home ? (
        <ChatsHomeIcon size={INBOX_PROJECT_ICON} />
      ) : (
        <ProjectIcon client={clientOf(item.hostId)} path={item.members?.[0]?.path ?? item.path} size={INBOX_PROJECT_ICON} />
      )}
      <Text numberOfLines={1} style={[s.inboxText, { flexShrink: 1 }]}>
        {item.home ? CHATS_GROUP_LABEL : item.project}
      </Text>
    </>
  );
}

function inboxChatRow(p: ChatRowParts) {
  const {
    item,
    copy,
    s,
    colors,
    offline,
    rowShow,
    title,
    pullRequests,
    linearIssue,
    hasChips,
    diff,
    linked,
    linkedIcon,
    markLabel,
    openPullRequest,
    openRow,
    archiving,
    inlineFamilyBadge,
    selectRowAction,
    avatarLeft,
  } = p;
  const word = item.mark === "unread" ? "" : markLabel;
  const computer = rowShow.computer || item.many;
  const separator = <Text style={s.inboxSeparator}>·</Text>;
  const inboxLabel = [
    title,
    item.chat.pinned ? "pinned" : "",
    item.chat.unread ? "unread" : "",
    copy?.project.link ? `${copy.project.link.projects.length} Projects` : item.home ? CHATS_GROUP_LABEL : item.project,
    word,
    computer ? `${item.hostName}${offline ? ", offline" : ""}` : "",
    linked.length ? linkedAccessibilityLabel(linked) : "",
  ]
    .filter(Boolean)
    .join(", ");
  return chatRowFrame(
    p,
    [s.inbox],
    <>
      <PullDown sections={p.menu} label={inboxLabel} title={title} onSelect={selectRowAction} onPress={openRow} style={StyleSheet.absoluteFill} fill>
        <View style={{ flex: 1 }} />
      </PullDown>
      <View
        pointerEvents="box-none"
        style={[
          s.inboxContent,
          { paddingLeft: avatarLeft ?? INBOX_LEFT, opacity: archiving ? DISABLED_OPACITY.row : 1 },
          avatarLeft !== undefined && { minHeight: SUBCHAT_MIN_HEIGHT },
        ]}
        accessibilityElementsHidden={archiving}
        importantForAccessibility={archiving ? "no-hide-descendants" : "auto"}
      >
        <View pointerEvents="box-none" style={{ flex: 1, gap: space.xs }}>
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s.inboxLine}>
            {item.chat.pinned && <Icon icon={PinIcon} tone="ink3" size={12} />}
            <Text
              numberOfLines={1}
              style={[
                s.inboxTitle,
                {
                  flex: 0,
                  flexShrink: 1,
                  color: item.mark === "idle" && !item.chat.unread ? colors.ink2 : colors.ink,
                  fontWeight: item.chat.unread ? "600" : "500",
                },
              ]}
            >
              {title}
            </Text>
            {linkedIcon}
            <View style={{ flex: 1 }} />
            {inboxTrailing(p)}
          </View>
          <View pointerEvents="box-none" style={s.inboxLine}>
            <View pointerEvents="box-none" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, overflow: "hidden" }}>
              <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[s.inboxPart, { flexShrink: 1 }]}>
                {inboxProject(p)}
              </View>
              {!archiving && inlineFamilyBadge}
              {diff && (
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s.inboxPart}>
                  {separator}
                  <Text style={[s.inboxText, { fontVariant: ["tabular-nums"] }]}>
                    <Text style={{ color: colors.add }}>+{diff.added}</Text> <Text style={{ color: colors.remove }}>−{diff.removed}</Text>
                  </Text>
                </View>
              )}
              {computer && (
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[s.inboxPart, { flexShrink: 1 }]}>
                  <ComputerTag name={item.hostName} offline={offline} large />
                </View>
              )}
              <WaitingLabel computerId={item.hostId} owner={item.path} sessionId={item.chat.id} style={[s.inboxText, { color: colors.orangeInk }]} />
            </View>
            {hasChips && (
              <View pointerEvents="box-none" style={s.inboxPart}>
                <InlinePullRequestLinks pullRequests={pullRequests} linearIssue={linearIssue} separator={separator} onOpenPullRequest={openPullRequest} />
              </View>
            )}
          </View>
        </View>
      </View>
    </>,
  );
}

function groupedChatRow(p: ChatRowParts) {
  const {
    item,
    copy,
    s,
    pullRequests,
    linearIssue,
    hasChips,
    facts,
    branchLine,
    linkedIcon,
    markWord,
    markColor,
    openPullRequest,
    openRow,
    family,
    archiving,
    rowProjectIcon,
    avatarLeft,
    label,
    title,
    computerTag,
    secondLine,
    selectRowAction,
  } = p;
  return chatRowFrame(
    p,
    [s.chat, s.grouped],
    <>
      {(family || avatarLeft !== undefined) && (
        <View style={{ marginLeft: (avatarLeft ?? GROUPED_AVATAR_LEFT) - GROUPED_MARGIN, opacity: archiving ? DISABLED_OPACITY.row : 1 }}>
          {rowProjectIcon}
        </View>
      )}
      <View
        style={{ flex: 1, opacity: archiving ? DISABLED_OPACITY.row : 1 }}
        accessibilityElementsHidden={archiving}
        importantForAccessibility={archiving ? "no-hide-descendants" : "auto"}
      >
        <PullDown sections={p.menu} label={label} title={title} onSelect={selectRowAction} onPress={openRow} style={{ flex: 1 }}>
          <View
            style={[
              s.chatBody,
              avatarLeft !== undefined && { minHeight: SUBCHAT_MIN_HEIGHT },
              hasChips && {
                minHeight: 28,
                paddingTop: 6,
                paddingBottom: 0,
              },
            ]}
          >
            <ChatMarkIcon mark={item.mark} background={item.background} />
            <View style={{ flex: 1, gap: space.xs }}>
              {chatRowTitle(p, hasChips ? 1 : 2)}
              {!hasChips && secondLine && (
                <View
                  style={{
                    flexDirection: "row",
                    gap: space.xs,
                    alignItems: "center",
                  }}
                >
                  {item.chat.pinned && <Icon icon={PinIcon} tone="ink3" size={12} />}
                  {linkedIcon}
                  {computerTag}
                  {!copy?.project.link && !!branchLine && <Icon icon={GitBranchIcon} tone="ink3" size={12} />}
                  {!!branchLine && (
                    <Text numberOfLines={1} style={[s.detail, { flexShrink: 1 }]}>
                      {branchLine}
                    </Text>
                  )}
                  {facts}
                  {!!markWord && <Text style={[s.detail, { color: markColor }]}>{markWord}</Text>}
                  <WaitingLabel computerId={item.hostId} owner={item.path} sessionId={item.chat.id} style={s.detail} />
                </View>
              )}
            </View>
          </View>
        </PullDown>
        {hasChips && (
          <View>
            <ChatPullRequestChips pullRequests={pullRequests} linearIssue={linearIssue} onOpenPullRequest={openPullRequest}>
              {item.chat.pinned && <Icon icon={PinIcon} tone="ink3" size={12} />}
              {linkedIcon}
              {computerTag}
              {facts}
              {!!markWord && (
                <Text numberOfLines={1} style={[s.detail, { flexShrink: 1, color: markColor }]}>
                  {markWord}
                </Text>
              )}
              <WaitingLabel computerId={item.hostId} owner={item.path} sessionId={item.chat.id} style={s.detail} />
            </ChatPullRequestChips>
          </View>
        )}
      </View>
      {chatRowMore(p)}
    </>,
  );
}
