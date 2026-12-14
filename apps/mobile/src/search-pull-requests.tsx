import { useMemo } from "react";
import { Text, View } from "react-native";
import { filterPullRequests } from "@milagre/shared/pull-request-list";
import { useActivityClock } from "./chat-row-store";
import { useS } from "./navigation-styles";
import { PullRequestRowView } from "./pull-request-row";
import { openPullRequestRow, prefetchPullRequest } from "./pull-request-open";
import { useSession } from "./session";
import { usePullRequests } from "./use-pull-requests";

const LIMIT = 5;

/** The open pull requests matching the Search tab's query, under its Chats and Settings. */
export function SearchPullRequests({ query }: { query: string }) {
  const s = useS();
  const session = useSession();
  const now = useActivityClock(true);
  const data = usePullRequests("open");
  const rows = useMemo(() => filterPullRequests(data.rows, undefined, query).slice(0, LIMIT), [data.rows, query]);
  if (!rows.length) return null;
  return (
    <View>
      <Text style={[s.detail, { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6, fontWeight: "500" }]}>Pull requests</Text>
      {rows.map((row) => (
        <PullRequestRowView
          key={row.url}
          row={row}
          now={now}
          computer={data.names.get(row.computerId) ?? "Computer"}
          onPressIn={() => prefetchPullRequest(row, session.client)}
          onOpen={() => openPullRequestRow(row)}
        />
      ))}
    </View>
  );
}
