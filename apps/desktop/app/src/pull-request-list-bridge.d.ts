import type { PullRequestList, PullRequestListCheck, PullRequestListState } from "@milagre/shared/pull-request-list";

/** The Pull requests page's reads on one computer. */
export type PullRequestListBridge = {
  /** Every PR in the repositories of this computer's Projects, from the host's last read at once; `force` waits for GitHub, `more` adds the next page of merged, closed or all. */
  listPullRequests: (request?: {
    state?: PullRequestListState;
    force?: boolean;
    more?: boolean;
    updatedSince?: number;
    projectPaths?: string[];
  }) => Promise<PullRequestList>;
  /** Every check on a PR's head commit, failures first; cached 30 s. */
  readPullRequestChecks: (request: { repo: string; number: number }) => Promise<PullRequestListCheck[]>;
  /** A PR list or the sizes and checks read after it changed on the host; read `listPullRequests` again. */
  onPullRequestListChanged: (callback: (change: { state: PullRequestListState }) => void) => () => void;
};

export type BridgeBase = import("@milagre/shared/agents-pill").AgentStartBridge &
  PullRequestListBridge &
  import("@milagre/shared/fleet").FleetBridge &
  import("@milagre/shared/angelo-babysit").AngeloBabysitBridge;
