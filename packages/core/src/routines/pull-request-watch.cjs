const { defaultExec, ghMessage, ghOptions, retryTransient } = require("../pull-request-review.cjs");
const { currentChecks } = require("../pull-request.cjs");

// Babysit PRs: read a watched PR's state through gh and compare two readings to decide what is new and whether

const BABYSIT_MARKER = "<!-- milagre-babysit -->";

const VIEW_FIELDS = "state,isDraft,reviewDecision,mergeStateStatus,mergeable,statusCheckRollup,headRefName,headRefOid,baseRefName,comments,reviews";
const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    headRefOid updatedAt reviewDecision mergeStateStatus
    reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:50){nodes{id body author{login}}}}}
  }}
}`;

const FAILED = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const FAILED_STATUS = new Set(["FAILURE", "ERROR"]);
const PENDING_STATUS = new Set(["PENDING", "EXPECTED"]);
const COMMENT_PREVIEW = 200;

const text = (value) => (typeof value === "string" ? value : "");
const login = (actor) => text(actor?.login) || "ghost";

function parsePullRequestUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  const match = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/.exec(url.pathname);
  if (!match || !/^https?:$/.test(url.protocol)) return null;
  return { repo: `${url.host}/${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function splitRepo(repo) {
  const [host, owner, name] = String(repo).split("/");
  if (!host || !owner || !name) throw new Error(`Not a host/owner/repo: ${repo}`);
  return { host, owner, name };
}

function classifyChecks(rollup) {
  const failing = new Set();
  const names = new Set();
  let pending = 0;
  for (const check of currentChecks(rollup)) {
    if (!check || typeof check !== "object") continue;
    if (typeof check.context === "string" && typeof check.state === "string") {
      names.add(check.context);
      if (FAILED_STATUS.has(check.state)) failing.add(text(check.context));
      else if (PENDING_STATUS.has(check.state)) pending += 1;
      continue;
    }
    names.add(text(check.name));
    if (check.status !== "COMPLETED") pending += 1;
    else if (FAILED.has(text(check.conclusion))) failing.add(text(check.name));
  }
  return { failingChecks: [...failing].filter(Boolean), pendingChecks: pending, totalChecks: names.size };
}

const mergeStateReady = (state) => ["CLEAN", "HAS_HOOKS"].includes(state);

function verifyMergeRead(view, pr) {
  if (
    !view.updatedAt ||
    pr?.updatedAt !== view.updatedAt ||
    !view.headRefOid ||
    pr.headRefOid !== view.headRefOid ||
    pr.reviewDecision === undefined ||
    text(pr.reviewDecision) !== text(view.reviewDecision) ||
    !mergeStateReady(pr.mergeStateStatus)
  )
    throw new Error("GitHub couldn't confirm this PR is still ready. Check it again before merging.");
}

async function readThreads(gh, { host, owner, name, number }, confirming) {
  const args = ["api", "graphql", "--hostname", host, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`, "-f", `query=${THREADS_QUERY}`];
  const threads = [];
  const seen = new Set();
  let after;
  for (;;) {
    const reply = JSON.parse(await gh(after ? [...args, "-f", `after=${after}`] : args));
    if (reply?.errors?.length) throw new Error(text(reply.errors[0]?.message) || "GitHub didn't answer.");
    const pr = reply?.data?.repository?.pullRequest;
    if (confirming) verifyMergeRead(confirming, pr);
    const page = pr?.reviewThreads;
    if (
      !Array.isArray(page?.nodes) ||
      typeof page.pageInfo?.hasNextPage !== "boolean" ||
      page.nodes.some((thread) => !text(thread?.id) || typeof thread.isResolved !== "boolean")
    )
      throw new Error("GitHub returned incomplete review threads.");
    threads.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return threads;
    after = text(page.pageInfo.endCursor);
    if (!after || seen.has(after)) throw new Error("GitHub could not finish listing review threads.");
    seen.add(after);
  }
}

async function readPullRequestSnapshot({ repo, number }, { exec = defaultExec, env = process.env, settings, retry, confirming = false } = {}) {
  const { host, owner, name } = splitRepo(repo);
  const options = ghOptions(undefined, env);
  async function gh(args) {
    try {
      return (await retryTransient(() => exec("gh", args, options), retry)).stdout;
    } catch (error) {
      throw new Error(ghMessage(error), { cause: error });
    }
  }

  const fields = confirming ? `${VIEW_FIELDS},updatedAt` : VIEW_FIELDS;
  const view = JSON.parse(await gh(["pr", "view", String(number), "-R", repo, "--json", fields]));
  const threads = await readThreads(gh, { host, owner, name, number }, confirming ? view : null);

  const comments = new Map();
  const add = (id, body, author, threadId, review = false) => {
    if (id && !comments.has(id)) comments.set(id, { id, body, author, threadId, ...(review ? { review: true } : {}) });
  };
  for (const node of view.comments ?? []) add(text(node?.id), text(node?.body), login(node?.author), null);
  for (const node of view.reviews ?? []) if (text(node?.body).trim()) add(text(node?.id), text(node.body), login(node?.author), null, true);
  const unresolvedThreads = [];
  for (const thread of threads) {
    const threadId = text(thread?.id);
    if (thread?.isResolved === false && threadId) unresolvedThreads.push(threadId);
    for (const node of thread?.comments?.nodes ?? []) add(text(node?.id), text(node?.body), login(node?.author), threadId);
  }

  const mergeState = text(view.mergeStateStatus);
  const headRef = text(view.headRefName);
  const baseRef = text(view.baseRefName);
  let behindBy = 0;
  if (mergeState !== "BEHIND" && settings?.wake?.includes("behind") && headRef && baseRef) {
    try {
      const out = await gh(["api", `repos/${owner}/${name}/compare/${baseRef}...${headRef}`, "--hostname", host, "--jq", ".behind_by"]);
      behindBy = Number.parseInt(out.trim(), 10) || 0;
    } catch {}
  }

  return {
    state: text(view.state) || "OPEN",
    isDraft: view.isDraft === true,
    reviewDecision: text(view.reviewDecision) || null,
    mergeable: text(view.mergeable),
    mergeState,
    headRef,
    headOid: text(view.headRefOid),
    baseRef,
    behindBy,
    ...classifyChecks(view.statusCheckRollup),
    comments: [...comments.values()],
    unresolvedThreads,
  };
}

const isBehind = (snapshot) => snapshot?.mergeState === "BEHIND" || snapshot?.behindBy > 0;

function diffSnapshots(prev, next, settings) {
  const wake = new Set(settings?.wake ?? []);
  const base = next.baseRef || "the base branch";
  const changes = [];

  if (prev && wake.has("comments")) {
    const known = new Set(prev.comments.map((entry) => entry.id));
    for (const entry of next.comments) {
      if (known.has(entry.id) || entry.body.includes(BABYSIT_MARKER)) continue;
      const what = entry.review || entry.threadId ? "Review comment" : "Comment";
      changes.push({ id: `comment:${entry.id}`, text: `${what} from @${entry.author}: ${entry.body.slice(0, COMMENT_PREVIEW)}` });
    }
  }
  if (wake.has("checks")) {
    const failing = new Set(prev?.failingChecks ?? []);
    for (const name of next.failingChecks) if (!failing.has(name)) changes.push({ id: `check:${name}`, text: `Check failed: ${name}` });
  }
  if (wake.has("conflicts") && next.mergeable === "CONFLICTING" && prev?.mergeable !== "CONFLICTING") {
    changes.push({ id: "conflict", text: `Merge conflicts with ${base}` });
  }
  if (prev && wake.has("behind") && isBehind(next) && !isBehind(prev)) {
    changes.push({ id: "behind", text: `Branch is behind ${base}` });
  }

  let stop = null;
  if (next.state !== "OPEN") stop = "closed";
  else if (settings?.stopWhenGreen && prev && isGreen(next)) stop = "green";
  return { changes, stop };
}

/** Whether an open PR has nothing left between it and merging: no conflicts, failing or pending checks, open threads or requested changes, and at least one check or an approval. */
function isGreen(snapshot) {
  return Boolean(
    snapshot?.state === "OPEN" &&
    !snapshot.isDraft &&
    snapshot.mergeable !== "CONFLICTING" &&
    snapshot.failingChecks?.length === 0 &&
    snapshot.pendingChecks === 0 &&
    snapshot.unresolvedThreads?.length === 0 &&
    (snapshot.reviewDecision === "APPROVED" || snapshot.reviewDecision === null) &&
    (snapshot.totalChecks > 0 || snapshot.reviewDecision === "APPROVED"),
  );
}

async function mergeWatchedPullRequest({ repo, number, head }, { exec = defaultExec, env = process.env } = {}) {
  const { host, owner, name } = splitRepo(repo);
  if (!/^[a-f0-9]{40}$/i.test(head) || ![host, owner, name].every((part) => /^[a-z0-9][a-z0-9_.-]*$/i.test(part)) || !Number.isSafeInteger(number))
    throw new Error("The watched PR needs a valid repository, number and head commit.");
  const args = ["api", "--hostname", host, "--method", "PUT", `repos/${owner}/${name}/pulls/${number}/merge`, "-f", "merge_method=squash", "-f", `sha=${head}`];
  const result = await exec("gh", args, ghOptions(undefined, env)).catch((error) => {
    throw new Error(ghMessage(error), { cause: error });
  });
  const response = JSON.parse(result.stdout);
  if (response.merged !== true) throw new Error(response.message || "GitHub did not merge this PR.");
}

function readyToMerge(snapshot) {
  return Boolean(snapshot?.headOid) && mergeStateReady(snapshot.mergeState) && isGreen(snapshot);
}

module.exports = {
  readyToMerge,
  mergeStateReady,
  mergeWatchedPullRequest,
  parsePullRequestUrl,
  readPullRequestSnapshot,
  diffSnapshots,
  isGreen,
  BABYSIT_MARKER,
};
