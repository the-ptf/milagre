const { execFile } = require("node:child_process");
const { createGit } = require("./git/client.cjs");
const { createGitDiff } = require("./git-diff.cjs");
const { thisComputer } = require("@milagre/shared/host-computer");
const { scheduled } = require("./process-lanes.cjs");
const { githubImageSource } = require("@milagre/shared/github-image");
const { holdDetails } = require("./pull-request-details.cjs");
const { githubAccount } = require("./github-account.cjs");
const path = require("node:path");

// The PR a Chat's branch opened, read and reviewed through gh: one GraphQL query for everything the PR panel
// shows, and GraphQL mutations (or `gh pr merge` / `gh pr ready`) for every write. Draft comments live in the

const GH_LOGIN = `Sign in to GitHub on ${thisComputer} with \`gh auth login\`, then try again.`;
const GH_MISSING = `Install the GitHub CLI (\`${process.platform === "win32" ? "winget install GitHub.cli" : "brew install gh"}\`) on ${thisComputer} to review PRs here.`;
const OID = /^[0-9a-f]{40}$/;
const MAX_BODY = 65_000;
const FILE_PAGES = 30;
const LIST_PAGES = 10;
const REVISION_READS = 3;
const TOKEN_ARGS = ["auth", "token", "--hostname", "github.com"];
const METHODS = new Set(["squash", "merge", "rebase"]);
const EVENTS = new Set(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
const MAX_IMAGE = 15 * 1024 * 1024;

const DETAIL = (fields) => `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){pullRequest(number:$number){${fields}}}
}`;

// GitHub answers three smaller queries side by side about a quarter sooner than one with every field.
const DETAIL_QUERIES = [
  DETAIL(`id number url title body state isDraft createdAt updatedAt
      author{login}
      baseRefName headRefName headRefOid baseRefOid additions deletions changedFiles
      reviewDecision viewerCanMergeAsAdmin viewerDidAuthor
      autoMergeRequest{mergeMethod}
      labels(first:20){nodes{name color}}
      checks: commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{
        kind: __typename
        ... on CheckRun{name status conclusion detailsUrl startedAt checkSuite{createdAt app{slug} workflowRun{workflow{id name}}}}
        ... on StatusContext{context state targetUrl}
      } pageInfo{hasNextPage endCursor}}}}}}
      reviewRequests(first:20){nodes{requestedReviewer{... on User{login} ... on Team{combinedSlug}}}}
      latestReviews(first:30){nodes{author{login} state commit{oid}}}
      pending: reviews(states:PENDING,first:1){nodes{id comments{totalCount}}}`),
  DETAIL(`headRefOid baseRefOid mergeStateStatus
      commits(last:100){nodes{commit{oid messageHeadline}}}
      files(first:100){nodes{path additions deletions changeType} pageInfo{hasNextPage endCursor}}`),
  DETAIL(`headRefOid baseRefOid reviewThreads(first:100){nodes{id path line originalLine diffSide isResolved isOutdated
        comments(first:50){nodes{id body createdAt author{login} pullRequestReview{state}}}} pageInfo{hasNextPage endCursor}}
      comments(last:50){nodes{id body createdAt author{login}}}`),
];

const FILES_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String!){
  repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid baseRefOid
    files(first:100,after:$after){nodes{path additions deletions changeType} pageInfo{hasNextPage endCursor}}
  }}
}`;

const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String!){
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    reviewThreads(first:100,after:$after){nodes{id path line originalLine diffSide isResolved isOutdated
      comments(first:50){nodes{id body createdAt author{login} pullRequestReview{state}}}} pageInfo{hasNextPage endCursor}}
  }}
}`;

const CHECKS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String!){
  repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid
    checks: commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100,after:$after){nodes{
      kind: __typename
      ... on CheckRun{name status conclusion detailsUrl startedAt checkSuite{createdAt app{slug} workflowRun{workflow{id name}}}}
      ... on StatusContext{context state targetUrl}
    } pageInfo{hasNextPage endCursor}}}}}}
  }}
}`;

const ID_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){pullRequest(number:$number){id headRefOid pending: reviews(states:PENDING,first:1){nodes{id commit{oid}}}}}
}`;

class ReviewError extends Error {}

function ghOptions(cwd, env) {
  return { cwd, encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } };
}

function defaultExec(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else resolve({ stdout, stderr });
    });
  });
}

// `gh api` says "HTTP 502"; gh's own commands (`gh pr view`, `gh pr merge`) say "non-200 OK status code: 504 Gateway
// Timeout body: <GitHub's HTML error page>". A GraphQL query that runs past GitHub's limit can also come back as a 200
// whose error says it timed out.
const SERVER_STATUS = /(?:\bHTTP |non-200 OK status code: )(50[0234])\b/;
const QUERY_TIMEOUT = /couldn't respond to your request in time|may be the result of a timeout/i;
const RETRY_DELAYS_MS = [1000, 3000];

/**
 * What to say when GitHub failed a gh call on its side (a 5xx or a timed-out query), so the same read can work a moment
 * later; null for any other failure.
 */
function ghTimeout(error) {
  for (let cause = error, depth = 0; cause && depth < 3; cause = cause.cause, depth++) {
    const said = `${cause.stderr ?? ""}\n${cause.message ?? ""}`;
    const status = SERVER_STATUS.exec(said);
    if (status) return `GitHub didn't answer in time (HTTP ${status[1]}).`;
    if (QUERY_TIMEOUT.test(`${said}\n${cause.stdout ?? ""}`)) return "GitHub didn't answer in time.";
  }
  return null;
}

/** Runs a gh read again after GitHub fails it on its side. Reads only: a write that timed out may still have landed. */
async function retryTransient(task, { delays = RETRY_DELAYS_MS, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task(attempt);
    } catch (error) {
      if (attempt >= delays.length || !ghTimeout(error)) throw error;
      await sleep(delays[attempt]);
    }
  }
}

/** What a failed gh call says to the user: sign in, install gh, GitHub timed out, or GitHub's own words. */
function ghMessage(error) {
  if (error?.code === "ENOENT") return GH_MISSING;
  const stderr = String(error?.stderr ?? "");
  const stdout = String(error?.stdout ?? "");
  if (error?.code === 4 || /gh auth login|not logged in|authentication required/i.test(stderr)) return GH_LOGIN;
  const timeout = ghTimeout(error);
  if (timeout) return `${timeout} Try again in a moment.`;
  try {
    const parsed = JSON.parse(stdout);
    const message = parsed?.errors?.[0]?.message;
    if (typeof message === "string" && message) return message;
  } catch {}
  const line = (stderr || stdout || error?.message || "").trim().split("\n").find(Boolean);
  return line ? line.replace(/^(gh: |GraphQL: )/, "").slice(0, 400) : "GitHub didn't answer.";
}

const text = (value) => (typeof value === "string" ? value : "");
const login = (actor) => text(actor?.login) || "ghost";

const STATUS = { ADDED: "added", DELETED: "deleted", RENAMED: "renamed", COPIED: "added" };
const toFile = (node) => ({
  path: text(node.path),
  additions: Number(node.additions) || 0,
  deletions: Number(node.deletions) || 0,
  status: STATUS[node.changeType] ?? "modified",
});

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
function toCheck(node) {
  if (node?.kind === "StatusContext") {
    const state = text(node.state);
    const outcome = FAILED.has(state) ? "fail" : state === "SUCCESS" ? "pass" : "running";
    return { name: text(node.context), outcome, ...(node.targetUrl && { url: node.targetUrl }) };
  }
  const conclusion = text(node?.conclusion);
  const outcome =
    node?.status !== "COMPLETED"
      ? "running"
      : FAILED.has(conclusion)
        ? "fail"
        : conclusion === "SKIPPED"
          ? "skipped"
          : conclusion === "NEUTRAL" || conclusion === "STALE"
            ? "neutral"
            : "pass";
  const workflow = text(node?.checkSuite?.workflowRun?.workflow?.name);
  return { name: text(node?.name), ...(workflow && { workflow }), outcome, ...(node?.detailsUrl && { url: node.detailsUrl }) };
}

/**
 * A rerun of a workflow (a push or a PR edit cancels the run it supersedes) leaves its older run in the rollup beside the
 * new one. GitHub's own PR page and `gh pr checks` show the newest run of each check, so the panel does too. A check is
 * the same one when its workflow (or, outside Actions, its app) and name match; a run still queued or running is newer
 * than any finished one, and finished ones go by start time, or by when their check suite was created.
 */
function latestRuns(nodes) {
  const latest = new Map();
  const others = [];
  for (const node of nodes) {
    if (!node || node.kind === "StatusContext") {
      others.push(node);
      continue;
    }
    const suite = node.checkSuite;
    const maker = text(suite?.workflowRun?.workflow?.id) || `app:${text(suite?.app?.slug)}`;
    const key = `${maker}\n${text(node.name)}`;
    const age = node.status !== "COMPLETED" ? Infinity : Date.parse(node.startedAt) || Date.parse(suite?.createdAt) || 0;
    const before = latest.get(key);
    if (!before || age >= before.age) latest.set(key, { node, age });
  }
  return [...others, ...[...latest.values()].map((run) => run.node)];
}

const CHECK_ORDER = { fail: 0, running: 1, pass: 2, neutral: 3, skipped: 4 };

function toReviewers(pr) {
  const head = text(pr.headRefOid);
  const reviewers = new Map();
  for (const review of pr.latestReviews?.nodes ?? []) {
    const state = text(review?.state);
    if (!["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"].includes(state)) continue;
    const stale = state !== "COMMENTED" && Boolean(review.commit?.oid) && review.commit.oid !== head;
    reviewers.set(login(review.author), { login: login(review.author), state, ...(stale && { stale: true }) });
  }
  for (const request of pr.reviewRequests?.nodes ?? []) {
    const who = request?.requestedReviewer;
    // A team goes by its org/slug, the name gh takes to add or remove it.
    const team = text(who?.combinedSlug);
    const name = text(who?.login) || team;
    if (name) reviewers.set(name, { login: name, state: "REQUESTED", ...(team && !who?.login && { team: true }) });
  }
  return [...reviewers.values()];
}

function toComment(node) {
  const pending = node?.pullRequestReview?.state === "PENDING";
  return { id: text(node?.id), author: login(node?.author), body: text(node?.body), createdAt: text(node?.createdAt), ...(pending && { pending: true }) };
}

function toDetail(pr, files) {
  const contexts = pr.checks?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  const method = text(pr.autoMergeRequest?.mergeMethod).toLowerCase();
  const pending = pr.pending?.nodes?.[0];
  return {
    number: pr.number,
    url: text(pr.url),
    title: text(pr.title),
    body: text(pr.body),
    state: ["OPEN", "MERGED", "CLOSED"].includes(pr.state) ? pr.state : "OPEN",
    isDraft: pr.isDraft === true,
    author: login(pr.author),
    createdAt: text(pr.createdAt),
    updatedAt: text(pr.updatedAt),
    baseRefName: text(pr.baseRefName),
    headRefName: text(pr.headRefName),
    headRefOid: text(pr.headRefOid),
    baseRefOid: text(pr.baseRefOid),
    additions: Number(pr.additions) || 0,
    deletions: Number(pr.deletions) || 0,
    changedFiles: Number(pr.changedFiles) || 0,
    mergeStateStatus: text(pr.mergeStateStatus) || "UNKNOWN",
    reviewDecision: ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(pr.reviewDecision) ? pr.reviewDecision : null,
    autoMerge: METHODS.has(method) ? { method } : null,
    viewerCanMergeAsAdmin: pr.viewerCanMergeAsAdmin === true,
    viewerIsAuthor: pr.viewerDidAuthor === true,
    checks: latestRuns(contexts)
      .filter(Boolean)
      .map(toCheck)
      .filter((check) => check.name)
      .toSorted((a, b) => CHECK_ORDER[a.outcome] - CHECK_ORDER[b.outcome]),
    reviewers: toReviewers(pr),
    labels: (pr.labels?.nodes ?? []).filter(Boolean).map((label) => ({ name: text(label.name), color: text(label.color) })),
    commits: (pr.commits?.nodes ?? [])
      .map((node) => ({ oid: text(node?.commit?.oid), headline: text(node?.commit?.messageHeadline) }))
      .filter((commit) => commit.oid),
    files,
    threads: (pr.reviewThreads?.nodes ?? []).filter(Boolean).map((thread) => ({
      id: text(thread.id),
      path: text(thread.path),
      line: Number.isInteger(thread.line) ? thread.line : Number.isInteger(thread.originalLine) && !thread.isOutdated ? thread.originalLine : null,
      side: thread.diffSide === "LEFT" ? "LEFT" : "RIGHT",
      resolved: thread.isResolved === true,
      outdated: thread.isOutdated === true,
      comments: (thread.comments?.nodes ?? []).filter(Boolean).map(toComment),
    })),
    comments: (pr.comments?.nodes ?? []).filter(Boolean).map(toComment),
    pendingReview: pending?.id ? { id: pending.id, count: Number(pending.comments?.totalCount) || 0 } : null,
  };
}

function number(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new ReviewError("That isn't a PR number.");
  return value;
}

function body(value, { required = true } = {}) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (required && !trimmed) throw new ReviewError("Write something first.");
  if (trimmed.length > MAX_BODY) throw new ReviewError("That comment is too long for GitHub.");
  return trimmed;
}

function nodeId(value) {
  if (typeof value !== "string" || !/^[\w-]{4,200}$/.test(value)) throw new ReviewError("That review item no longer exists.");
  return value;
}

/** Label names or reviewer logins to add or remove, checked before they reach gh. */
function names(value, pattern, what) {
  const list = value ?? [];
  if (!Array.isArray(list) || list.length > 100 || !list.every((item) => typeof item === "string" && pattern.test(item))) {
    throw new ReviewError(`That isn't a ${what}.`);
  }
  return list;
}
const LABEL = /^[^\0\n]{1,100}$/;
// gh reads list flags as CSV: quoted, a label's commas and quotes stay part of its name.
const csv = (value) => `"${value.replaceAll('"', '""')}"`;
const REVIEWER = /^[\w.-]{1,100}(\/[\w.-]{1,100})?$/;

function filePath(value) {
  if (typeof value !== "string" || !value || value.includes("\0") || value.startsWith("/") || value.split("/").includes("..")) {
    throw new ReviewError("That file isn't in this PR.");
  }
  return value;
}

async function guard(task) {
  try {
    return await task();
  } catch (error) {
    return { ok: false, message: error instanceof ReviewError ? error.message : ghMessage(error) };
  }
}

const MOVED = "This PR has new commits since you opened it. Look them over, then try again.";
const PENDING_MOVED = "Your pending comments are on an older commit than the one on screen. Submit or discard them on GitHub, then try again.";

function seenHead(head) {
  if (!OID.test(head)) throw new ReviewError(MOVED);
  return head;
}

function range(base, head) {
  if (!OID.test(base) || !OID.test(head)) throw new ReviewError("This PR's commits aren't known yet. Refresh and try again.");
  return { base, head };
}

/** The PR with every review thread and check past the first 100 pulled in, as files are; null once its head moved. */
async function pageLists(graphql, cwd, prNumber, pr) {
  const more = { ...pr, reviewThreads: { nodes: [...(pr.reviewThreads?.nodes ?? [])] } };
  let page = pr.reviewThreads?.pageInfo;
  for (let i = 1; page?.hasNextPage && page.endCursor && i < LIST_PAGES; i++) {
    const next = (await graphql(cwd, THREADS_QUERY, { number: prNumber, after: page.endCursor }))?.repository?.pullRequest?.reviewThreads;
    more.reviewThreads.nodes.push(...(next?.nodes ?? []));
    page = next?.pageInfo;
  }
  const rollup = pr.checks?.nodes?.[0]?.commit?.statusCheckRollup;
  if (!rollup?.contexts) return more;
  const contexts = { nodes: [...(rollup.contexts.nodes ?? [])] };
  page = rollup.contexts.pageInfo;
  for (let i = 1; page?.hasNextPage && page.endCursor && i < LIST_PAGES; i++) {
    const read = (await graphql(cwd, CHECKS_QUERY, { number: prNumber, after: page.endCursor }))?.repository?.pullRequest;
    if (read?.headRefOid !== pr.headRefOid) return null;
    const next = read.checks?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
    contexts.nodes.push(...(next?.nodes ?? []));
    page = next?.pageInfo;
  }
  return { ...more, checks: { nodes: [{ commit: { statusCheckRollup: { contexts } } }] } };
}

async function localCommits(git, cwd, head) {
  if (!/^[0-9a-f]{40}$/.test(head)) return 0;
  const counted = await git.read.run(cwd, ["rev-list", "--count", `${head}..HEAD`]);
  const count = counted.ok ? Number(counted.stdout.trim()) : 0;
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

/** Folders of one repository share its Git directory, and so its held PRs. */
function repositoriesOf(git) {
  const found = new Map();
  return (cwd) => {
    if (!found.has(cwd))
      found.set(
        cwd,
        git.read.run(cwd, ["rev-parse", "--git-common-dir"]).then((result) => (result.ok ? path.resolve(cwd, result.stdout.trim()) : null)),
      );
    return found.get(cwd);
  };
}

/** One revision's detail: parts read while the PR moved are read again, so files, checks and head always agree. */
/** The commit a review is sent for: the one the viewer saw, refused when the PR or its pending review is on another. */
function reviewedHead(found, head) {
  const seen = head === undefined ? found.head : seenHead(head);
  if (found.head !== seen) throw new ReviewError(MOVED);
  if (found.pending && head !== undefined && found.pendingHead !== seen) throw new ReviewError(PENDING_MOVED);
  return seen;
}

async function readDetail(graphql, cwd, prNumber) {
  for (let attempt = 0; attempt < REVISION_READS; attempt++) {
    const detail = await readRevision(graphql, cwd, prNumber);
    if (detail) return detail;
  }
  throw new ReviewError("This PR keeps changing. Refresh in a moment.");
}

async function readRevision(graphql, cwd, prNumber) {
  const parts = await Promise.all(DETAIL_QUERIES.map(async (query) => (await graphql(cwd, query, { number: prNumber }))?.repository?.pullRequest));
  const pr = parts.every(Boolean) ? Object.assign({}, ...parts) : null;
  if (!pr) throw new ReviewError(`PR #${prNumber} isn't in this repository.`);
  const same = (part) => part?.headRefOid === parts[0].headRefOid && part?.baseRefOid === parts[0].baseRefOid;
  if (!parts.every(same)) return null;
  const files = (pr.files?.nodes ?? []).filter(Boolean).map(toFile);
  let page = pr.files?.pageInfo;
  for (let i = 1; page?.hasNextPage && page.endCursor && i < FILE_PAGES; i++) {
    const next = (await graphql(cwd, FILES_QUERY, { number: prNumber, after: page.endCursor }))?.repository?.pullRequest;
    if (!same(next)) return null;
    files.push(...(next.files?.nodes ?? []).filter(Boolean).map(toFile));
    page = next.files?.pageInfo;
  }
  const listed = await pageLists(graphql, cwd, prNumber, pr);
  return listed && toDetail(listed, files);
}

/** Commits ahead of the PR count from each asking folder's HEAD, so they stay out of the copy every folder shares. */
function withLocalCommits(detail, git) {
  return async (request = {}) => {
    const result = await detail(request);
    if (!result?.ok || result.pr?.state !== "OPEN") return result;
    const commits = await localCommits(git, request.cwd, result.pr.headRefOid);
    return commits ? { ...result, pr: { ...result.pr, localCommits: commits } } : result;
  };
}

function createPullRequestReview({
  exec = scheduled(defaultExec),
  env = process.env,
  diff = createGitDiff({ env }),
  git = createGit({ env }),
  fetch = globalThis.fetch,
  retry,
  file = null,
} = {}) {
  const gh = async (cwd, args) => (await exec("gh", args, ghOptions(cwd, env))).stdout;

  // gh fills {owner} and {repo} from the folder's repository (its default remote), as `gh pr view` does.
  async function graphql(cwd, query, fields = {}) {
    const args = ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=${query}`];
    for (const [key, value] of Object.entries(fields)) args.push(typeof value === "number" || typeof value === "boolean" ? "-F" : "-f", `${key}=${value}`);
    const parsed = JSON.parse(await retryTransient(() => gh(cwd, args), retry));
    if (parsed?.errors?.length) throw new ReviewError(text(parsed.errors[0]?.message) || "GitHub didn't answer.");
    return parsed.data;
  }

  // A mutation's variables are named in its own query; gh sends them as typed fields.
  async function mutate(cwd, mutation, input) {
    const args = ["api", "graphql", "-f", `query=${mutation}`];
    for (const [key, value] of Object.entries(input)) args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
    const parsed = JSON.parse(await gh(cwd, args));
    if (parsed?.errors?.length) throw new ReviewError(text(parsed.errors[0]?.message) || "GitHub didn't answer.");
    return parsed.data;
  }

  async function ids(cwd, prNumber) {
    const pr = (await graphql(cwd, ID_QUERY, { number: prNumber }))?.repository?.pullRequest;
    if (!pr?.id) throw new ReviewError(`PR #${prNumber} isn't in this repository.`);
    const [pending] = pr.pending?.nodes ?? [];
    return { id: pr.id, head: text(pr.headRefOid), pending: pending?.id ?? null, pendingHead: text(pending?.commit?.oid) };
  }

  async function pendingReview(cwd, prNumber) {
    const found = await ids(cwd, prNumber);
    if (found.pending) return found.pending;
    const data = await mutate(
      cwd,
      "mutation($pr:ID!,$commit:GitObjectID!){addPullRequestReview(input:{pullRequestId:$pr,commitOID:$commit}){pullRequestReview{id}}}",
      { pr: found.id, commit: found.head },
    );
    return nodeId(data?.addPullRequestReview?.pullRequestReview?.id);
  }

  async function haveCommits(cwd, oids) {
    const missing = [];
    for (const oid of oids) if (!(await git.read.run(cwd, ["cat-file", "-e", `${oid}^{commit}`])).ok) missing.push(oid);
    if (!missing.length) return true;
    await git.write.run(cwd, ["fetch", "--no-tags", "--quiet", "--no-write-fetch-head", "origin", ...missing], { profile: "NETWORK" });
    for (const oid of missing) if (!(await git.read.run(cwd, ["cat-file", "-e", `${oid}^{commit}`])).ok) return false;
    return true;
  }

  async function attachment(cwd, url) {
    const source = githubImageSource(url);
    if (!source) throw new ReviewError("That isn't a GitHub image.");
    if (source.resolve) {
      const { endpoint, namespace, parts } = source.resolve;
      const namespaces = namespace ? [namespace] : ["refs/heads", "refs/tags"];
      const refs = [];
      for (const space of namespaces) {
        const listed = JSON.parse(await gh(cwd, ["api", `${endpoint}/git/matching-refs/${space.slice(5)}/${encodeURIComponent(parts[0])}`]));
        if (!Array.isArray(listed)) throw new ReviewError("GitHub didn't send this image.");
        refs.push(...listed.map((item) => item.ref));
      }
      let resolved = false;
      for (let length = parts.length - 1; length > 0 && !resolved; length--) {
        for (const space of namespaces) {
          const ref = `${space}/${parts.slice(0, length).join("/")}`;
          if (!refs.includes(ref)) continue;
          source.url = `${endpoint}/contents/${parts.slice(length).map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`;
          resolved = true;
          break;
        }
      }
      if (!resolved && (namespace || !/^[0-9a-f]{4,39}$/i.test(parts[0]))) throw new ReviewError("GitHub didn't send this image.");
    }
    const token = (await gh(cwd, TOKEN_ARGS)).trim();
    const headers = token ? { Authorization: `token ${token}` } : {};
    if (source.kind === "repository") headers.Accept = "application/vnd.github.raw+json";
    try {
      let image = await fetch(source.url, { redirect: "manual", headers, signal: AbortSignal.timeout(20_000) });
      let redirects = 0;
      while (image.status >= 300 && image.status < 400) {
        const location = image.headers.get("location");
        if (++redirects > 3 || !location?.startsWith("https://")) throw new ReviewError("GitHub didn't send this image.");
        const target = new URL(location);
        if (target.username || target.password) throw new ReviewError("GitHub didn't send this image.");
        image = await fetch(location, {
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
          ...(source.kind === "repository" && target.origin === "https://api.github.com" ? { headers } : {}),
        });
      }
      let type = image.headers.get("content-type")?.split(";")[0].trim() ?? "";
      if (source.kind === "repository" && type === "application/vnd.github.raw+json") type = source.mime;
      if (!image.ok || !type.startsWith("image/") || !image.body) throw new ReviewError("GitHub didn't send this image.");
      if (Number(image.headers.get("content-length")) > MAX_IMAGE) {
        await image.body.cancel();
        throw new ReviewError("This image is too large to show here.");
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of image.body) {
        size += chunk.length;
        if (size > MAX_IMAGE) throw new ReviewError("This image is too large to show here.");
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      return `data:${type};base64,${bytes.toString("base64")}`;
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new ReviewError("GitHub didn't send this image.");
      throw error;
    }
  }

  const methods = {
    detail: ({ cwd, number: n } = {}) => guard(async () => ({ ok: true, pr: await readDetail(graphql, cwd, number(n)) })),

    image: ({ cwd, url } = {}) => guard(async () => ({ ok: true, dataUrl: await attachment(cwd, url) })),

    diffFiles: ({ cwd, base, head } = {}) =>
      guard(async () => {
        const commits = range(base, head);
        if (!(await haveCommits(cwd, [commits.base, commits.head]))) {
          return { isRepo: true, base: null, files: [], message: "Fetch this PR's commits to see its diff here." };
        }
        return diff.listDiffFiles({ cwd, mode: "range", range: commits });
      }),

    diffFile: ({ cwd, base, head, path, oldPath } = {}) =>
      guard(async () => {
        const commits = range(base, head);
        if (!(await haveCommits(cwd, [commits.base, commits.head]))) return { patch: "", binary: false, tooLarge: false };
        return diff.readDiffFile({ cwd, mode: "range", range: commits, path, oldPath });
      }),

    comment: ({ cwd, number: n, path, line, startLine, side = "RIGHT", body: written } = {}) =>
      guard(async () => {
        const review = await pendingReview(cwd, number(n));
        if (!Number.isSafeInteger(line) || line <= 0) throw new ReviewError("Pick a line to comment on.");
        const input = { review, path: filePath(path), line, side: side === "LEFT" ? "LEFT" : "RIGHT", body: body(written) };
        const multi = Number.isSafeInteger(startLine) && startLine > 0 && startLine < line;
        await mutate(
          cwd,
          multi
            ? "mutation($review:ID!,$path:String!,$line:Int!,$start:Int!,$side:DiffSide!,$body:String!){addPullRequestReviewThread(input:{pullRequestReviewId:$review,path:$path,line:$line,startLine:$start,side:$side,startSide:$side,body:$body}){thread{id}}}"
            : "mutation($review:ID!,$path:String!,$line:Int!,$side:DiffSide!,$body:String!){addPullRequestReviewThread(input:{pullRequestReviewId:$review,path:$path,line:$line,side:$side,body:$body}){thread{id}}}",
          multi ? { ...input, start: startLine } : input,
        );
        return { ok: true };
      }),

    reply: ({ cwd, number: n, threadId, body: written } = {}) =>
      guard(async () => {
        const review = await pendingReview(cwd, number(n));
        await mutate(
          cwd,
          "mutation($thread:ID!,$review:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,pullRequestReviewId:$review,body:$body}){comment{id}}}",
          { thread: nodeId(threadId), review, body: body(written) },
        );
        return { ok: true };
      }),

    deleteComment: ({ cwd, commentId } = {}) =>
      guard(async () => {
        await mutate(cwd, "mutation($id:ID!){deletePullRequestReviewComment(input:{id:$id}){clientMutationId}}", { id: nodeId(commentId) });
        return { ok: true };
      }),

    submit: ({ cwd, number: n, event, body: written, head } = {}) =>
      guard(async () => {
        if (!EVENTS.has(event)) throw new ReviewError("Choose Comment, Approve or Request changes.");
        const found = await ids(cwd, number(n));
        const seen = reviewedHead(found, head);
        const summary = body(written, { required: false });
        if (!found.pending && event !== "APPROVE" && !summary) throw new ReviewError("Write a comment or add one to a line first.");
        if (found.pending) {
          await mutate(
            cwd,
            "mutation($review:ID!,$event:PullRequestReviewEvent!,$body:String!){submitPullRequestReview(input:{pullRequestReviewId:$review,event:$event,body:$body}){pullRequestReview{id}}}",
            { review: found.pending, event, body: summary },
          );
        } else {
          await mutate(
            cwd,
            "mutation($pr:ID!,$commit:GitObjectID!,$event:PullRequestReviewEvent!,$body:String!){addPullRequestReview(input:{pullRequestId:$pr,commitOID:$commit,event:$event,body:$body}){pullRequestReview{id}}}",
            { pr: found.id, commit: seen, event, body: summary },
          );
        }
        return { ok: true };
      }),

    resolve: ({ cwd, threadId, resolved = true } = {}) =>
      guard(async () => {
        const name = resolved === false ? "unresolveReviewThread" : "resolveReviewThread";
        await mutate(cwd, `mutation($id:ID!){${name}(input:{threadId:$id}){thread{id}}}`, { id: nodeId(threadId) });
        return { ok: true };
      }),

    labels: ({ cwd } = {}) =>
      guard(async () => {
        const listed = JSON.parse(await gh(cwd, ["label", "list", "--json", "name,color,description", "--limit", "1000"]));
        return {
          ok: true,
          labels: (Array.isArray(listed) ? listed : [])
            .map((label) => ({ name: text(label?.name), color: text(label?.color), description: text(label?.description) }))
            .filter((label) => label.name),
        };
      }),

    setLabels: ({ cwd, number: n, add, remove } = {}) =>
      guard(async () => {
        const flags = [
          ...names(add, LABEL, "label").map((name) => `--add-label=${csv(name)}`),
          ...names(remove, LABEL, "label").map((name) => `--remove-label=${csv(name)}`),
        ];
        if (flags.length) await gh(cwd, ["pr", "edit", String(number(n)), ...flags]);
        return { ok: true };
      }),

    reviewerCandidates: ({ cwd } = {}) =>
      guard(async () => {
        const out = await gh(cwd, ["api", "repos/{owner}/{repo}/assignees", "--paginate", "--jq", ".[].login"]);
        return {
          ok: true,
          logins: out
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
        };
      }),

    requestReviewers: ({ cwd, number: n, add, remove } = {}) =>
      guard(async () => {
        const flags = [
          ...names(add, REVIEWER, "GitHub user").map((name) => `--add-reviewer=${name}`),
          ...names(remove, REVIEWER, "GitHub user").map((name) => `--remove-reviewer=${name}`),
        ];
        if (flags.length) await gh(cwd, ["pr", "edit", String(number(n)), ...flags]);
        return { ok: true };
      }),

    merge: ({ cwd, number: n, method = "squash", auto = false, admin = false, disableAuto = false, head } = {}) =>
      guard(async () => {
        const ref = String(number(n));
        if (disableAuto) await gh(cwd, ["pr", "merge", ref, "--disable-auto"]);
        else {
          if (!METHODS.has(method)) throw new ReviewError("Choose squash, merge or rebase.");
          const bound = head === undefined ? [] : ["--match-head-commit", seenHead(head)];
          try {
            await gh(cwd, ["pr", "merge", ref, `--${method}`, ...bound, ...(auto ? ["--auto"] : []), ...(admin && !auto ? ["--admin"] : [])]);
          } catch (error) {
            if (bound.length && /head (branch|commit|sha)|not match|was modified/i.test(ghMessage(error))) throw new ReviewError(MOVED);
            throw error;
          }
        }
        return { ok: true };
      }),

    ready: ({ cwd, number: n, draft = false } = {}) =>
      guard(async () => {
        await gh(cwd, ["pr", "ready", String(number(n)), ...(draft ? ["--undo"] : [])]);
        return { ok: true };
      }),
  };
  const held = holdDetails(methods, { file, repoOf: repositoriesOf(git), account: githubAccount(() => gh(undefined, TOKEN_ARGS)) });
  return { ...held, detail: withLocalCommits(held.detail, git) };
}

module.exports = {
  createPullRequestReview,
  ghMessage,
  ghTimeout,
  retryTransient,
  ghOptions,
  defaultExec,
  toCheck,
  latestRuns,
  CHECK_ORDER,
  GH_LOGIN,
  GH_MISSING,
};
