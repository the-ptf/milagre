import { Linking } from "react-native";
import { allComputers } from "./all-computers";
import type { Client } from "./client";
import { openPullRequest } from "./pr-nav";
import { prefetchDetail } from "./pr-store";
import { prRouteOf } from "./pull-request-pane";
import type { PullRequestRow } from "@milagre/shared/pull-request-list";

/** Starts reading a PR's detail as the finger lands, so the sheet opens filled. */
export function prefetchPullRequest(row: PullRequestRow, connected: Client | null) {
  const route = prRouteOf(row);
  if (route?.cwd) prefetchDetail(!route.host || route.host === connected?.url ? connected : allComputers.clientFor(route.host), route.cwd, row.number);
}

/** Opens a PR in Milagre's sheet when a Project has its repository, otherwise on GitHub. */
export function openPullRequestRow(row: PullRequestRow, reviewHost?: string) {
  const route = prRouteOf(row, reviewHost);
  if (route) openPullRequest(route);
  else void Linking.openURL(row.url).catch(() => {});
}
