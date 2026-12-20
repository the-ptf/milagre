const os = require("node:os");
const { z } = require("zod");
const { background, scheduled } = require("./process-lanes.cjs");
const { createPullRequestListDisk } = require("./pull-request-list-disk.cjs");
const { createPullRequestPages, FULL_ROW } = require("./pull-request-list-pages.cjs");
const { createPullRequestSizes, rollupOf, NAME, PR_URL } = require("./pull-request-list-sizes.cjs");
const { githubAccount } = require("./github-account.cjs");
const { CHECK_ORDER, defaultExec, ghMessage, ghOptions, ghTimeout, latestRuns, retryTransient, toCheck } = require("./pull-request-review.cjs");

// GitHub rejects search queries over 256 characters, and a whole search when one repo in it is unknown, so repos are
// resolved first (that also follows renames) and searched in chunks that fit.
const QUERY_LIMIT = 256;
const LIST_TTL_MS = 30_000;
const QUIET_STALE_MS = 5 * 60_000;
const REPO_TTL_MS = 60 * 60_000;
const CHECKS_TTL_MS = 30_000;
const WATCHED_MS = 10 * 60_000;
const STATE_QUALIFIER = { open: "is:open", merged: "is:merged", closed: "is:closed is:unmerged", all: "" };

const CHECKS_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{kind:__typename
... on CheckRun{name status conclusion detailsUrl startedAt completedAt checkSuite{createdAt app{slug} workflowRun{workflow{id name}}}}
... on StatusContext{context state targetUrl createdAt}}}}}}}}}}`;

const RUNNING = new Set(["IN_PROGRESS", "PENDING", "QUEUED", "WAITING", "REQUESTED", "EXPECTED"]);
const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const SKIPPED = new Set(["SKIPPED", "NEUTRAL", "STALE"]);

function toChecks(rollup) {
  const checks = { state: "none", passed: 0, failed: 0, running: 0, skipped: 0, total: 0 };
  const counts = [...(rollup?.contexts?.checkRunCountsByState ?? []), ...(rollup?.contexts?.statusContextCountsByState ?? [])];
  for (const { state, count } of counts) {
    const n = Number(count) || 0;
    if (!n) continue;
    checks.total += n;
    if (FAILED.has(state)) checks.failed += n;
    else if (RUNNING.has(state)) checks.running += n;
    else if (SKIPPED.has(state)) checks.skipped += n;
    else checks.passed += n;
  }
  checks.state = checks.failed ? "fail" : checks.running ? "running" : checks.passed ? "pass" : "none";
  return checks;
}

const enumOr = (value, allowed) => (allowed.includes(value) ? value : null);
const ROLLUP_STATE = { SUCCESS: "pass", FAILURE: "fail", ERROR: "fail", PENDING: "running", EXPECTED: "running" };

/** A row's sizes and check counts: read with the row (`FULL_ROW`) or after it, from `sized`. */
function sizesOf(node, sized) {
  if (sized) return sized;
  if (node.additions === undefined) return null;
  const rollup = node.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  return { additions: node.additions, deletions: node.deletions, rollup: rollup?.state ?? null, contexts: rollup?.contexts ?? null };
}

function toItem(node, viewer, sized) {
  const reviewers = (node.reviewRequests?.nodes ?? []).map((request) => request?.requestedReviewer?.login).filter(Boolean);
  const author = node.author?.login ? { login: node.author.login, avatarUrl: node.author.avatarUrl || null } : null;
  const sizes = sizesOf(node, sized);
  const rollup = rollupOf(node);
  return {
    url: node.url,
    repo: node.repository?.nameWithOwner ?? "",
    number: node.number,
    title: node.title ?? "",
    state: enumOr(node.state, ["OPEN", "MERGED", "CLOSED"]) ?? "OPEN",
    isDraft: node.isDraft === true,
    author,
    headRefName: node.headRefName ?? "",
    baseRefName: node.baseRefName ?? "",
    additions: Number(sizes?.additions) || 0,
    deletions: Number(sizes?.deletions) || 0,
    createdAt: node.createdAt ?? "",
    updatedAt: node.updatedAt ?? "",
    mergedAt: node.mergedAt ?? null,
    headRefOid: node.headRefOid ?? "",
    mergeable: enumOr(node.mergeable, ["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
    reviewDecision: enumOr(node.reviewDecision, ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]),
    reviewRequested: Boolean(viewer) && reviewers.includes(viewer),
    authored: Boolean(viewer) && author?.login === viewer,
    labels: (node.labels?.nodes ?? []).filter((label) => label?.name).map((label) => ({ name: label.name, color: label.color ?? "" })),
    checks: sizes?.contexts && sizes.rollup === rollup ? toChecks({ contexts: sizes.contexts }) : { ...toChecks(null), state: ROLLUP_STATE[rollup] ?? "none" },
    ...(sizes ? {} : { statsPending: true }),
    projects: [],
    chats: [],
  };
}

/** `owner/name` from an origin id like `github.com/owner/name`; null for other hosts. */
function githubRepo(origin) {
  const match = /^github\.com\/([^/]+)\/([^/]+)$/.exec(origin ?? "");
  return match && NAME.test(match[1]) && NAME.test(match[2]) ? { owner: match[1], name: match[2] } : null;
}

/** Search queries for `repos` that each stay under GitHub's limit. */
function searchQueries(repos, state) {
  const tail = ` is:pr ${STATE_QUALIFIER[state] ?? STATE_QUALIFIER.open} sort:updated-desc`.replace(/\s+/g, " ");
  const queries = [];
  let current = [];
  for (const repo of repos) {
    const next = [...current, `repo:${repo}`];
    if (current.length && next.join(" ").length + tail.length > QUERY_LIMIT) {
      queries.push(current.join(" ") + tail);
      current = [`repo:${repo}`];
    } else current = next;
  }
  if (current.length) queries.push(current.join(" ") + tail);
  return queries;
}

/**
 * Reads the PRs of every Project's GitHub repository through `gh`, on this computer's account. `projects` gives
 * `{ path, name, origin }`; `chatsFor(url)` the Chats that opened or pushed to a PR.
 *
 * Answers come from the last read, kept on disk in `file`, and a read older than half a minute is redone behind them;
 * `onChange(state)` says when a read or the sizes that follow it changed what a list shows. Every `sweepEvery` ms the
 * lists someone asked for in the last ten minutes are read again.
 */
/** What GitHub answered before a query failed part way: gh puts the body it got in the error. */
function partialData(error) {
  try {
    return JSON.parse(String(error.cause?.stdout || "null"))?.data ?? null;
  } catch {
    return null;
  }
}

/** What a list read answers: one item per PR URL in the repositories of `byRepo`, with its size and Chats. */
function answer(state, entry, byRepo, stats, chatsFor = () => []) {
  const items = new Map();
  let hasMore = false;
  let pages = 0;
  for (const query of entry.queries.values()) {
    for (const node of query.rows.values()) {
      const owner = byRepo.get(node.repository?.nameWithOwner?.toLowerCase() ?? "");
      if (!owner || items.has(node.url)) continue;
      const item = toItem(node, entry.viewer, stats.get(node.url));
      item.projects = owner.projects;
      item.chats = chatsFor(item.url);
      items.set(item.url, item);
    }
    hasMore ||= query.sources.some((source) => source.hasNext);
    for (const source of query.sources) pages += source.pages;
  }
  const repos = [...byRepo.values()].map((repo) => repo.repo);
  return {
    viewer: entry.viewer,
    fetchedAt: entry.at,
    repos,
    items: [...items.values()],
    errors: entry.errors,
    ...(entry.refreshFailed ? { refreshFailed: true } : {}),
    ...(state !== "open" ? { pages, ...(hasMore ? { hasMore } : {}) } : {}),
  };
}

/** A page read for an entry a refresh replaced goes into `entry`, the one that replaced it. */
function carryPage(entry, q, query, source) {
  const into = entry?.queries.get(q);
  if (!into || into === query) return;
  for (const [url, node] of query.rows) if (!into.rows.has(url)) into.rows.set(url, node);
  into.sources = into.sources.map((current) => {
    if (current.owner !== source.owner || current.name !== source.name || current.pages >= source.pages) return current;
    return "oldest" in current ? { ...source, recent: current.recent ?? current } : source;
  });
}

/** Calls `forget` when gh signs in as someone else, or out, before anything answers from what it read before. */
function forgetOtherAccounts(account, signedIn, forget) {
  return async () => {
    const current = await account();
    if (current === signedIn.value) return;
    signedIn.value = current;
    forget();
  };
}

/**
 * Canonical repository names for git origins, kept an hour. `stale` answers from names past that hour, when every
 * origin has one, and checks them behind the answer.
 */
function createRepositoryNames({ graphql, repoCache, now, persist, live }) {
  let checking = null;
  async function canonical(origins, stale = false) {
    const at = now();
    const missing = origins.filter((origin) => !(repoCache.get(origin)?.until > at));
    if (stale && missing.length && origins.every((origin) => repoCache.has(origin))) {
      checking ??= background(() => canonical(origins)).finally(() => (checking = null));
      checking.catch(() => {});
      return new Map(origins.map((origin) => [origin, repoCache.get(origin).repo]));
    }
    const generation = live.generation();
    const targets = missing.map((origin) => ({ origin, repo: githubRepo(origin) }));
    for (const { origin, repo } of targets) if (!repo) repoCache.set(origin, { repo: null, until: at + REPO_TTL_MS });
    const asked = targets.filter((target) => target.repo);
    if (asked.length) {
      const fields = asked.map(({ repo }, index) => `r${index}:repository(owner:"${repo.owner}",name:"${repo.name}"){nameWithOwner}`);
      const result = await graphql(`query{${fields.join(" ")}}`, {}).catch((error) => {
        const partial = partialData(error);
        if (partial) return { data: partial };
        if (ghTimeout(error) && asked.every(({ origin }) => repoCache.has(origin))) return null;
        throw error;
      });
      if (result && live(generation))
        asked.forEach(({ origin }, index) => repoCache.set(origin, { repo: result?.data?.[`r${index}`]?.nameWithOwner ?? null, until: at + REPO_TTL_MS }));
      persist();
    }
    return new Map(origins.map((origin) => [origin, repoCache.get(origin)?.repo ?? null]));
  }

  /** The canonical repositories of `projects`, each with the Projects in it. */
  return async function repositories(projects, stale = false) {
    const repoOf = await canonical([...new Set(projects.map((project) => project.origin).filter(Boolean))], stale);
    const byRepo = new Map();
    for (const project of projects) {
      const repo = repoOf.get(project.origin);
      if (!repo) continue;
      const key = repo.toLowerCase();
      if (!byRepo.has(key)) byRepo.set(key, { repo, projects: [] });
      byRepo.get(key).projects.push({ path: project.path, name: project.name, cwd: project.cwd ?? project.path });
    }
    const unresolved = [...repoOf].some(([origin, repo]) => !repo && githubRepo(origin));
    return { byRepo, unresolved };
  };
}

const fingerprint = (entry) =>
  JSON.stringify([Boolean(entry?.refreshFailed), entry?.errors ?? [], [...(entry?.queries.values() ?? [])].flatMap((query) => [...query.rows.values()])]);

function needsFreshWindow(entry, at) {
  return (
    entry.refreshFailed !== false ||
    entry.errors.length > 0 ||
    at - entry.at >= LIST_TTL_MS ||
    [...entry.queries.values()].some((query) => query.sources.some((source) => !("oldest" in source)))
  );
}

function createPullRequestList({
  exec = defaultExec,
  env = process.env,
  now = Date.now,
  cwd = os.homedir(),
  retry,
  file = null,
  onChange = () => {},
  onRead = () => {},
  sweepEvery = 0,
  canSweep = () => true,
  signature,
} = {}) {
  const run = scheduled(exec);
  const disk = createPullRequestListDisk({ file });
  const saved = disk.load();
  const { repoCache, lists, stats } = saved;
  const signedIn = { value: saved.account };
  const life = { generation: 0, closed: false };
  const live = Object.assign((generation) => !life.closed && life.generation === generation, { generation: () => life.generation });
  const checks = new Map();
  const reading = new Map();
  const loadingMore = new Map();
  const watched = new Map();

  /** One GraphQL read, asked again with half the page (`first`) each time GitHub fails it on its side. */
  async function graphql(query, variables) {
    try {
      return await retryTransient(async (attempt) => {
        const args = ["api", "graphql", "-f", `query=${query}`];
        for (const [key, value] of Object.entries(variables)) {
          if (Array.isArray(value)) {
            for (const entry of value) args.push("-f", `${key}[]=${entry}`);
          } else {
            const sent = key === "first" ? Math.max(1, value >> attempt) : value;
            args.push(typeof sent === "number" ? "-F" : "-f", `${key}=${sent}`);
          }
        }
        const { stdout } = await run("gh", args, ghOptions(cwd, env));
        return JSON.parse(stdout);
      }, retry);
    } catch (error) {
      throw new Error(ghMessage(error), { cause: error });
    }
  }

  const pages = createPullRequestPages({ graphql, now });
  const sizes = createPullRequestSizes({ graphql, partialData, now, stats });

  async function size(state, entry) {
    const generation = life.generation;
    const landed = await sizes.size(entry, () => live(generation));
    if (landed === null || !live(generation)) return;
    persist();
    if (landed) onChange(state);
  }

  const persist = () => life.closed || disk.save({ account: signedIn.value, repoCache, lists, stats });
  const account = githubAccount(() => run("gh", ["auth", "token", "--hostname", "github.com"], ghOptions(cwd, env)).then((out) => out.stdout), {
    now,
    env,
    ...(signature ? { signature } : {}),
  });
  const sameAccount = forgetOtherAccounts(account, signedIn, () => {
    life.generation++;
    for (const cache of [repoCache, lists, stats, reading, loadingMore]) cache.clear();
    persist();
  });
  const repositories = createRepositoryNames({ graphql, repoCache, now, persist, live });

  /** Reads `state` from GitHub again; one read at a time per state. */
  function refresh(state, projects) {
    const running = reading.get(state);
    if (running) return running;
    const work = (async () => {
      const generation = life.generation;
      const repos = [...(await repositories(projects)).byRepo.values()].map((entry) => entry.repo);
      const before = lists.get(state);
      const queries = new Map();
      const errors = [];
      let viewer = null;
      let incomplete = false;
      let refreshFailed = false;
      await Promise.all(
        searchQueries(repos, state).map(async (q) => {
          const previous = before?.queries.get(q);
          try {
            const read = await pages.readQuery(state, q, previous);
            viewer ??= read.viewer;
            queries.set(q, { at: read.at, rows: read.rows, sources: read.sources });
          } catch (error) {
            refreshFailed = true;
            if (!previous) {
              if (error.partial) {
                const { viewer: seen, ...query } = error.partial;
                queries.set(q, query);
                viewer ??= seen;
              }
              incomplete ||= Boolean(error.partial);
              return void errors.push(error.message);
            }
            queries.set(q, previous);
            const timeout = ghTimeout(error);
            if (!timeout) errors.push(error.message);
            else if (now() - previous.at >= QUIET_STALE_MS) errors.push(`${timeout} Showing the last pull requests loaded.`);
          }
        }),
      );
      if (life.closed) throw new Error("The pull request list closed.");
      if (!live(generation)) return refresh(state, projects);
      const entry = { at: now(), viewer: viewer ?? before?.viewer ?? null, repos, queries, errors, refreshFailed, ...(incomplete ? { incomplete } : {}) };
      lists.set(state, entry);
      persist();
      if (fingerprint(before) !== fingerprint(entry)) onChange(state);
      void size(state, entry);
      void repositories(projects).then(
        ({ byRepo }) => onRead(state, answer(state, entry, byRepo, stats)),
        () => {},
      );
      return entry;
    })().finally(() => reading.get(state) === work && reading.delete(state));
    reading.set(state, work);
    return work;
  }

  /** The next page of every query in `state` that has one. */
  function loadMore(state) {
    const running = loadingMore.get(state);
    if (running) return running;
    const work = (async () => {
      const generation = life.generation;
      const entry = lists.get(state);
      if (!entry) return;
      const failed = [];
      await Promise.all(
        [...entry.queries].flatMap(([q, query]) =>
          query.sources
            .filter((source) => source.hasNext)
            .map(async (source) => {
              try {
                await pages.nextPage(state, q, query.rows, source);
                if (live(generation)) carryPage(lists.get(state), q, query, source);
              } catch (error) {
                failed.push(error.message);
              }
            }),
        ),
      );
      if (!live(generation)) return;
      const current = lists.get(state) ?? entry;
      if (current === entry && failed.length) entry.errors = [...new Set([...entry.errors, ...failed])];
      persist();
      void size(state, current);
    })().finally(() => loadingMore.get(state) === work && loadingMore.delete(state));
    loadingMore.set(state, work);
    return work;
  }

  async function coverMerged(entry, updatedSince) {
    if (entry.refreshFailed || entry.errors.length || entry.incomplete) return false;
    const before = fingerprint(entry);
    const results = await Promise.all(
      [...entry.queries].flatMap(([q, query]) => query.sources.map((source) => pages.readSince(q, query.rows, source, updatedSince).catch(() => false))),
    );
    if (entry !== lists.get("merged")) return false;
    persist();
    if (before !== fingerprint(entry)) onChange("merged");
    return results.every(Boolean);
  }

  /**
   * The list for `state`, at once from the last read when there is one (read again behind it when stale or missing a
   * repository). `force` waits for GitHub; `more` adds the next page of merged, closed or all. A merged date window
   * waits for a fresh first page and every continuation needed to cover it.
   */
  async function list({ projects, state = "open", force = false, more = false, updatedSince, chatsFor = () => [] }) {
    const key = state in STATE_QUALIFIER ? state : "open";
    watched.set(key, { at: now(), projects });
    await sameAccount();
    const recent = key === "merged" && Number.isFinite(updatedSince);
    let entry = lists.get(key);
    if (entry && more) await loadMore(key);
    if (!entry || (force && !more) || (recent && needsFreshWindow(entry, now()))) entry = await refresh(key, projects);
    const covered = recent && (await coverMerged(entry, updatedSince)) ? entry : null;
    const { byRepo, unresolved } = await repositories(projects, !force && !recent);
    entry = lists.get(key) ?? entry;
    const missing = [...byRepo.values()].some(({ repo }) => !entry.repos.includes(repo));
    if (missing || entry.incomplete || now() - entry.at >= LIST_TTL_MS) void background(() => refresh(key, projects)).catch(() => {});
    const result = answer(key, entry, byRepo, stats, chatsFor);
    if (recent) result.coveredSince = covered === entry && !missing && !unresolved ? updatedSince : null;
    return result;
  }

  function sweep() {
    if (!canSweep()) return;
    for (const [key, { at, projects }] of watched) {
      if (now() - at >= WATCHED_MS) watched.delete(key);
      else void background(() => refresh(key, projects)).catch(() => {});
    }
  }
  const sweeping = sweepEvery > 0 ? setInterval(sweep, sweepEvery) : null;
  sweeping?.unref?.();

  /** Every check on a PR's head commit, failures first, for the checks hover card. */
  function checksOf({ repo, number }) {
    const [owner, name] = String(repo ?? "").split("/");
    if (!NAME.test(owner ?? "") || !NAME.test(name ?? "") || !Number.isSafeInteger(number) || number < 1)
      throw new Error("Name a PR as owner/name and number.");
    const key = `${repo}#${number}`;
    const hit = checks.get(key);
    if (hit && now() - hit.at < CHECKS_TTL_MS) return hit.read;
    const fresh = graphql(CHECKS_QUERY, { owner, name, number }).then((result) => {
      const nodes = result?.data?.repository?.pullRequest?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
      return latestRuns(nodes)
        .map((node) => {
          const check = toCheck(node);
          return {
            name: check.name,
            workflow: check.workflow ?? null,
            state: check.outcome,
            url: check.url ?? null,
            startedAt: node?.startedAt ?? node?.createdAt ?? null,
            completedAt: node?.completedAt ?? null,
          };
        })
        .sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state] || a.name.localeCompare(b.name));
    });
    checks.set(key, { at: now(), read: fresh });
    const forget = () => checks.get(key)?.read === fresh && checks.delete(key);
    fresh.then((found) => found.length || forget(), forget);
    return fresh;
  }

  const byUrl = new Map();

  /**
   * The PRs at these URLs, read in one GraphQL query and kept a minute: what the Orchestrator asks about its own tasks,
   * far cheaper than listing every merged PR of every repository.
   */
  async function byUrls(urls) {
    const at = now();
    const wanted = [...new Set((Array.isArray(urls) ? urls : []).filter((url) => typeof url === "string"))]
      .map((url) => ({ url, match: PR_URL.exec(url) }))
      .filter(({ match }) => match && NAME.test(match[1]) && NAME.test(match[2]))
      .slice(0, 60);
    const stale = wanted.filter(({ url }) => !(byUrl.get(url)?.until > at));
    if (stale.length) {
      const fields = stale.map(
        ({ match }, index) => `p${index}:repository(owner:"${match[1]}",name:"${match[2]}"){pullRequest(number:${Number(match[3])}){${FULL_ROW}}}`,
      );
      const result = await graphql(`query{${fields.join(" ")}}`, {}).catch((error) => ({ data: partialData(error) ?? {} }));
      stale.forEach(({ url }, index) => {
        const node = result?.data?.[`p${index}`]?.pullRequest;
        byUrl.set(url, { item: node ? toItem(node, null) : null, until: at + LIST_TTL_MS });
      });
    }
    return wanted.map(({ url }) => byUrl.get(url)?.item).filter(Boolean);
  }

  return {
    list,
    checksOf,
    byUrls,
    sweep,
    close: () => {
      clearInterval(sweeping);
      disk.flush();
      life.closed = true;
    },
  };
}

/** The `pull_requests_list` agent tool. A connection scoped to some Projects sees only their PRs. */
function pullRequestTools({ read, act, host, scope, inProjectScope, caller }) {
  return [
    read(
      "pull_requests_list",
      "List GitHub pull requests in the repositories of this computer's Projects (open by default), newest first, with checks, review decision, whether the user's review is requested, and the Chats that opened them. Returns the newest 50 unless limit says otherwise, with a count of the rest.",
      { state: z.enum(["open", "merged", "closed", "all"]).default("open"), limit: z.number().int().min(1).max(500).default(50) },
      async ({ state, limit }) => {
        const list = await host.pullRequests({ state });
        const active = scope();
        const items = list.items
          .map((item) => ({
            ...item,
            projects: item.projects.filter((project) => inProjectScope(active, project.path)),
            chats: (item.chats ?? []).filter((chat) => inProjectScope(active, chat.projectPath)),
          }))
          .filter((item) => item.projects.length)
          .toSorted((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
        return { ...(active.projectPaths === "*" ? list : {}), items: items.slice(0, limit), ...(items.length > limit ? { more: items.length - limit } : {}) };
      },
    ),
    act(
      "pr_review_report",
      "Hand a finished pull request review to Milagre: the PR's URL, a short summary and every finding (path, line, severity high/medium/low, title, body, suggestion). Milagre shows them on the PR and can send them to the Chat that fixes it. Works while the review agent is on in Settings › Church.",
      "create",
      {
        url: z.string().min(1).max(300),
        summary: z.string().max(2000).default(""),
        findings: z
          .array(
            z.object({
              path: z.string().min(1).max(500),
              line: z.number().int().positive().optional(),
              severity: z.enum(["high", "medium", "low"]),
              title: z.string().min(1).max(200),
              body: z.string().max(4000).default(""),
              suggestion: z.string().max(4000).optional(),
            }),
          )
          .max(50),
      },
      async (args) => {
        const active = scope();
        if (active.projectPaths !== "*") {
          const list = await host.pullRequests({ state: "open" });
          const pr = list.items.find((item) => item.url === args.url);
          if (!pr?.projects.some((project) => inProjectScope(active, project.path))) throw new Error("This PR is outside the connection's Projects.");
        }
        return host.reviewReport(args, caller ?? null);
      },
    ),
  ];
}

module.exports = { pullRequestTools, createPullRequestList, searchQueries, toChecks, githubRepo };
