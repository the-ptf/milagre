import { useReviewAgent } from "../../../review-agent";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GitMergeIcon, GitPullRequestIcon } from "../../../icon-data";
import { filterPullRequests, pullRequestParents, pullRequestStackLinks, sortPullRequests } from "@milagre/shared/pull-request-list";
import { useSession } from "../../../session";
import { showListedPullRequests, usePullRequests } from "../../../use-pull-requests";
import { useActivityClock } from "../../../chat-row-store";
import { openPullRequestRow as open, prefetchPullRequest as prefetch } from "../../../pull-request-open";
import { PullRequestRowDivider, PullRequestRowSkeleton, PullRequestRowView } from "../../../pull-request-row";
import { useDetailPaneWidth } from "../../../detail-pane";
import { PullRequestPane, prRouteOf } from "../../../pull-request-pane";
import { PullRequestFilterChips } from "../../../pr-filter-chips";
import {
  PULL_REQUESTS_DEFAULTS,
  RESET_FILTERS,
  applyFilterChoice,
  filtersChanged,
  pullRequestChipMenus,
  type PullRequestsSettings,
} from "../../../pull-requests-page";
import { EmptyState, ErrorNotice, PageScroll, useStyles } from "../../../ui";
import { space } from "../../../design-tokens";

let remembered = PULL_REQUESTS_DEFAULTS;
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
  const [selected, setSelected] = useState<string | null>(null);
  const paneWidth = useDetailPaneWidth();
  const { enabled: report } = useReviewAgent(session.client);
  const data = usePullRequests(settings.filters.state, !!report);
  const scrolled = useRef({ offset: 0, height: 0, content: 0 });
  const nearEnd = () => scrolled.current.offset + scrolled.current.height > scrolled.current.content - 600;
  const { hasMore, more, settled } = data;
  useEffect(() => {
    if (hasMore && nearEnd()) void more();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asks again only when a read or page settles.
  }, [settled]);
  useEffect(() => showListedPullRequests(data.rows), [data.rows]);
  const now = useActivityClock(true);
  const bottomInset = Math.max(useSafeAreaInsets().bottom, space.lg);
  const rows = useMemo(() => sortPullRequests(filterPullRequests(data.rows, settings.filters), settings.sort), [data.rows, settings]);
  const parents = useMemo(() => pullRequestParents(data.rows), [data.rows]);
  const links = useMemo(() => pullRequestStackLinks(rows, parents), [rows, parents]);
  const chips = useMemo(() => pullRequestChipMenus(settings, data.rows), [settings, data.rows]);
  const changed = filtersChanged(settings);
  const choose = (id: string) => setSettings((current) => applyFilterChoice(current, id));
  useEffect(() => {
    remembered = settings;
  }, [settings]);

  const noComputer = !data.computers;
  const listEmpty = !noComputer && !data.older && data.loaded && !data.rows.length && !data.error;
  const filtered = data.rows.length > 0 && !rows.length;
  const picked = paneWidth !== null && selected ? data.rows.find((row) => row.url === selected) : undefined;
  const pickedRoute = picked ? prRouteOf(picked, data.counts?.get(picked.url)?.source) : null;
  return (
    <View collapsable={false} style={[styles.screen, { flexDirection: "row" }]}>
      <PageScroll
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 0, paddingTop: 0, gap: 0, paddingBottom: bottomInset }}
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
        {noComputer ? null : <PullRequestFilterChips chips={chips} changed={changed} onSelect={choose} />}
        <View style={{ paddingHorizontal: space.gutter, gap: space.lg }}>
          {data.error ? <ErrorNotice message={data.error} retry={() => void data.refresh()} retryTitle="Reload" /> : null}
        </View>
        {noComputer ? (
          <View style={{ padding: space.gutter }}>
            <EmptyState icon={GitPullRequestIcon} title="Connect to a computer">
              Open a computer from the list to see its Projects&apos; pull requests.
            </EmptyState>
          </View>
        ) : data.older && !data.rows.length ? (
          <View style={{ padding: space.gutter }}>
            <EmptyState icon={GitPullRequestIcon} title="Update Milagre on your computer">
              Its Milagre is older than the Pull requests page.
            </EmptyState>
          </View>
        ) : !data.loaded && !data.rows.length ? (
          [0, 1, 2, 3].map((slot) => (
            <Fragment key={`skeleton-${slot}`}>
              {slot ? <PullRequestRowDivider /> : null}
              <PullRequestRowSkeleton />
            </Fragment>
          ))
        ) : listEmpty ? (
          <View style={{ padding: space.gutter, paddingTop: space.xxxl }}>
            <EmptyPullRequests state={settings.filters.state} onChoose={choose} />
          </View>
        ) : filtered ? (
          <View style={{ padding: space.gutter, paddingTop: space.xxxl }}>
            <EmptyState
              icon={GitPullRequestIcon}
              title="No pull requests match"
              action={changed ? { title: "Reset filters", onPress: () => choose(RESET_FILTERS) } : undefined}
            />
          </View>
        ) : (
          rows.map((row, index) => (
            <Fragment key={row.url}>
              {index ? <PullRequestRowDivider /> : null}
              <PullRequestRowView
                row={row}
                now={now}
                computer={data.names.get(row.computerId) ?? "Computer"}
                findings={row.state === "OPEN" ? data.counts?.get(row.url) : undefined}
                stackedOn={parents.get(row.url)?.number}
                link={{ up: !!links[index - 1], down: !!links[index] }}
                selected={!!picked && row.url === picked.url}
                onPressIn={() => prefetch(row, session.client)}
                onOpen={() => (paneWidth !== null && prRouteOf(row) ? setSelected(row.url) : open(row, data.counts?.get(row.url)?.source))}
              />
            </Fragment>
          ))
        )}
      </PageScroll>
      {pickedRoute && paneWidth !== null && <PullRequestPane route={pickedRoute} width={paneWidth} onClose={() => setSelected(null)} />}
    </View>
  );
}
