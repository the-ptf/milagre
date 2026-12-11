import { useReviewAgent } from "../../../review-agent";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, RefreshControl, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { GitMergeIcon, GitPullRequestIcon, SlidersHorizontalIcon } from "../../../icon-data";
import { filterPullRequests, groupPullRequests, sortPullRequests, type PullRequestRow } from "@milagre/shared/pull-request-list";
import { useSession } from "../../../session";
import { usePullRequests } from "../../../use-pull-requests";
import { useOrchestrator } from "../../../use-orchestrator";
import { useOrchestratorClient } from "../../../use-orchestrator-client";
import { useOrchestratorBoard } from "../../../use-orchestrator-board";
import { useActivityClock } from "../../../chat-row-store";
import { openPullRequestRow as open, prefetchPullRequest as prefetch } from "../../../pull-request-open";
import { PullRequestRowSkeleton, PullRequestRowView } from "../../../pull-request-row";
import { PullRequestPane, prRouteOf, usePrPaneWidth } from "../../../pull-request-pane";
import { StartedToast } from "../../../orchestrator-overlays";
import {
  PULL_REQUESTS_DEFAULTS,
  RESET_FILTERS,
  activeFilterCount,
  applyFilterChoice,
  mentionsUrl,
  pullRequestFilterGroups,
  reviewPrompt,
  reviewingUrls,
  type FilterGroup,
  type PullRequestsSettings,
} from "../../../pull-requests-page";
import { Icon } from "../../../icons";
import { EmptyState, ErrorNotice, Group, PageScroll, PullDown, useStyles } from "../../../ui";
import { radius, space, type } from "../../../design-tokens";
import { useTheme } from "../../../theme";
import { RailToolbar } from "../../../side-rail";
import { HeaderAction, HeaderActionGroup } from "../../../primitives/header-action-group";

let remembered = PULL_REQUESTS_DEFAULTS;
const NO_TASKS: never[] = [];
const EMPTY_TEXT = {
  open: "No open pull requests",
  merged: "No merged pull requests",
  closed: "No closed pull requests",
  all: "No pull requests",
};

function EmptyPullRequests({ state, onChoose }: { state: keyof typeof EMPTY_TEXT; onChoose: (id: string) => void }) {
  return (
    <EmptyState
      title={EMPTY_TEXT[state]}
      preview={{ icons: [GitPullRequestIcon, GitPullRequestIcon, GitPullRequestIcon], tone: "green" }}
      action={
        state === "open"
          ? { title: "Show merged", icon: GitMergeIcon, onPress: () => onChoose("state:merged") }
          : { title: "Show open", icon: GitPullRequestIcon, onPress: () => onChoose("state:open") }
      }
    />
  );
}

export default function PullRequestsScreen() {
  const styles = useStyles();
  const session = useSession();
  const [settings, setSettings] = useState<PullRequestsSettings>(remembered);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const [toast, setToast] = useState<{ id: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const paneWidth = usePrPaneWidth();
  const { enabled: report } = useReviewAgent(session.client);
  const data = usePullRequests(settings.filters.state, !!report);
  const scrolled = useRef({ offset: 0, height: 0, content: 0 });
  const nearEnd = () => scrolled.current.offset + scrolled.current.height > scrolled.current.content - 600;
  const { hasMore, more, settled } = data;
  useEffect(() => {
    if (hasMore && nearEnd()) void more();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asks again only when a read or page settles.
  }, [settled]);
  const now = useActivityClock(true);
  const bottomInset = Math.max(useSafeAreaInsets().bottom, space.lg);
  const home = useOrchestratorClient();
  const orchestrator = useOrchestrator(home.client);
  const enabled = !!orchestrator.snapshot?.settings.enabled;
  const color = orchestrator.snapshot?.settings.mascotColor ?? "";
  const allTasks = orchestrator.snapshot?.tasks ?? NO_TASKS;
  const requested = useMemo(() => data.rows.filter((row) => row.reviewRequested).map((row) => row.url), [data.rows]);
  const reviewTasks = useMemo(
    () => (enabled ? allTasks.filter((task) => requested.some((url) => mentionsUrl(task.prompt, url))) : NO_TASKS),
    [enabled, allTasks, requested],
  );
  const board = useOrchestratorBoard(reviewTasks, home.hostId);
  const reviewing = useMemo(() => reviewingUrls(requested, board.items), [requested, board.items]);
  const groups = useMemo(() => groupPullRequests(sortPullRequests(filterPullRequests(data.rows, settings.filters), settings.sort)), [data.rows, settings]);
  const menu = useMemo(() => pullRequestFilterGroups(settings, data.rows), [settings, data.rows]);
  const count = activeFilterCount(settings);
  const choose = useCallback((id: string) => setSettings((current) => applyFilterChoice(current, id)), []);
  useEffect(() => {
    remembered = settings;
  }, [settings]);
  const hideToast = useCallback(() => setToast(null), []);

  async function reviewForMe(row: PullRequestRow) {
    const store = orchestrator.store;
    if (!store) return;
    setError("");
    setSending((current) => new Set(current).add(row.url));
    try {
      const task = await store.send(reviewPrompt(row, { report: !!report }));
      if (Platform.OS === "ios") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (task && "id" in task) setToast({ id: task.id });
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Couldn't send this to Angelo.");
    } finally {
      setSending((current) => {
        const next = new Set(current);
        next.delete(row.url);
        return next;
      });
    }
  }

  const noComputer = !data.computers;
  const listEmpty = !noComputer && !data.older && data.loaded && !data.rows.length && !data.error && !error;
  const filtered = data.rows.length > 0 && !groups.length;
  const picked = paneWidth !== null && selected ? data.rows.find((row) => row.url === selected) : undefined;
  const pickedRoute = picked ? prRouteOf(picked, data.counts?.get(picked.url)?.source) : null;
  return (
    <View style={[styles.screen, { flexDirection: "row" }]}>
      <View style={{ flex: 1 }}>
        <FiltersButton groups={menu} count={count} onSelect={choose} />
        {listEmpty ? (
          <View style={{ flex: 1, justifyContent: "center", padding: space.xl }}>
            <EmptyPullRequests state={settings.filters.state} onChoose={choose} />
          </View>
        ) : (
          <PageScroll
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: space.lg, paddingBottom: bottomInset }}
            scrollEventThrottle={100}
            onLayout={({ nativeEvent }) => void (scrolled.current.height = nativeEvent.layout.height)}
            onContentSizeChange={(_width, height) => void (scrolled.current.content = height)}
            onScroll={({ nativeEvent }) => {
              const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
              scrolled.current = { offset: contentOffset.y, height: layoutMeasurement.height, content: contentSize.height };
              if (data.hasMore && nearEnd()) void data.more();
            }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  setRefreshing(true);
                  void data.refresh().finally(() => setRefreshing(false));
                }}
              />
            }
          >
            {data.error ? <ErrorNotice message={data.error} retry={() => void data.refresh()} retryTitle="Reload" /> : null}
            {error ? <ErrorNotice message={error} /> : null}
            {noComputer ? (
              <EmptyState icon={GitPullRequestIcon} title="Connect to a computer">
                Open a computer from the list to see its Projects&apos; pull requests.
              </EmptyState>
            ) : data.older && !data.rows.length ? (
              <EmptyState icon={GitPullRequestIcon} title="Update Milagre on your computer">
                Its Milagre is older than the Pull requests page.
              </EmptyState>
            ) : !data.loaded && !data.rows.length ? (
              <Group inset="full">
                {[0, 1, 2, 3].map((index) => (
                  <PullRequestRowSkeleton key={index} />
                ))}
              </Group>
            ) : !data.rows.length ? (
              <EmptyPullRequests state={settings.filters.state} onChoose={choose} />
            ) : filtered ? (
              <EmptyState
                icon={GitPullRequestIcon}
                title="No pull requests match"
                action={count ? { title: "Reset filters", onPress: () => choose(RESET_FILTERS) } : undefined}
              />
            ) : (
              groups.map((group) => (
                <Group key={group.id} title={group.label} inset="full">
                  {group.items.map((row) => (
                    <PullRequestRowView
                      key={row.url}
                      row={row}
                      now={now}
                      computer={data.names.get(row.computerId) ?? "Computer"}
                      review={
                        enabled && row.reviewRequested && row.state === "OPEN"
                          ? {
                              color,
                              reviewing: sending.has(row.url) || reviewing.has(row.url),
                              onPress: () => void reviewForMe(row),
                            }
                          : null
                      }
                      findings={row.state === "OPEN" ? data.counts?.get(row.url) : undefined}
                      selected={!!picked && row.url === picked.url}
                      onPressIn={() => prefetch(row, session.client)}
                      onOpen={() => (paneWidth !== null && prRouteOf(row) ? setSelected(row.url) : open(row, data.counts?.get(row.url)?.source))}
                    />
                  ))}
                </Group>
              ))
            )}
          </PageScroll>
        )}
        {toast ? (
          <StartedToast
            key={toast.id}
            text="Sent to Angelo"
            color={color}
            bottom={bottomInset + space.md}
            onHide={hideToast}
            onUndo={() => {
              setToast(null);
              void orchestrator.store?.act("orchestrator:task:undo", [toast.id], { optimisticDrop: toast.id }).catch(() => {});
            }}
            onOpen={() => {
              setToast(null);
              router.push({ pathname: "/orchestrator-task", params: { id: toast.id } });
            }}
          />
        ) : null}
      </View>
      {pickedRoute && paneWidth !== null && <PullRequestPane route={pickedRoute} width={paneWidth} onClose={() => setSelected(null)} />}
    </View>
  );
}

function FiltersButton({ groups, count, onSelect }: { groups: FilterGroup[]; count: number; onSelect: (id: string) => void }) {
  const { colors } = useTheme();
  const label = count ? `Filters, ${count} on` : "Filters";
  const sections = [
    {
      items: groups.map((group) => ({
        id: group.id,
        title: group.title,
        subtitle: group.value,
        submenu: group.choices.map((choice) => ({ id: choice.id, title: choice.title, checked: choice.checked })),
      })),
    },
    ...(count ? [{ items: [{ id: RESET_FILTERS, title: "Reset filters" }] }] : []),
  ];
  const badge = count ? (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        minWidth: 16,
        height: 16,
        paddingHorizontal: space.xs,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.ink,
      }}
    >
      <Text style={{ color: colors.onInk, fontSize: type.caption2, fontWeight: "600" }}>{count}</Text>
    </View>
  ) : null;
  const rail = (
    <HeaderActionGroup>
      <PullDown label={label} title="Filters" sections={sections} onSelect={onSelect}>
        <HeaderAction label={label} icon={SlidersHorizontalIcon} />
        {badge}
      </PullDown>
    </HeaderActionGroup>
  );
  return (
    <RailToolbar rail={rail}>
      {Platform.OS === "ios" ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="slider.horizontal.3" accessibilityLabel={label} title="Filters">
            {count ? <Stack.Toolbar.Badge>{String(count)}</Stack.Toolbar.Badge> : null}
            {groups.map((group) => (
              <Stack.Toolbar.Menu key={group.id} title={group.title}>
                {group.choices.map((choice) => (
                  <Stack.Toolbar.MenuAction key={choice.id} isOn={choice.checked} onPress={() => onSelect(choice.id)}>
                    {choice.title}
                  </Stack.Toolbar.MenuAction>
                ))}
              </Stack.Toolbar.Menu>
            ))}
            {count ? (
              <Stack.Toolbar.MenuAction icon="xmark.circle" onPress={() => onSelect(RESET_FILTERS)}>
                Reset filters
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.View>
            <PullDown label={label} title="Filters" sections={sections} onSelect={onSelect}>
              <View style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
                <Icon icon={SlidersHorizontalIcon} tone="ink" size={20} />
                {badge}
              </View>
            </PullDown>
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      )}
    </RailToolbar>
  );
}
