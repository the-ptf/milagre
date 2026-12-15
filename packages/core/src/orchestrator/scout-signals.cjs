const { scheduled } = require("../process-lanes.cjs");
const { defaultExec, ghOptions } = require("../pull-request-review.cjs");

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_PR_DAYS = 3;
const REVIEW_WAIT_DAYS = 1;
const ISSUES_MAX = 5;
const LOG_LINES = 60;
const LOG_CHARS = 4000;
const LOGS_MAX = 2;
const SUMMARY_CHARS = 300;
const FAILING_RUN = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"]);
const FAILING_STATE = new Set(["FAILURE", "ERROR"]);
const RUN_ID = /\/actions\/runs\/(\d+)/;

const CI_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){defaultBranchRef{name target{... on Commit{committedDate url statusCheckRollup{state contexts(first:50){nodes{kind:__typename
... on CheckRun{name conclusion detailsUrl title summary}
... on StatusContext{context state targetUrl description}}}}}}}}}`;

const clip = (value, max) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, max);
const logTail = (log) => log.trimEnd().split("\n").slice(-LOG_LINES).join("\n").slice(-LOG_CHARS);

function failingChecks(rollup) {
  const checks = [];
  for (const node of rollup?.contexts?.nodes ?? []) {
    if (node?.kind === "StatusContext" ? FAILING_STATE.has(node.state) : FAILING_RUN.has(node?.conclusion))
      checks.push(
        node.kind === "StatusContext"
          ? { name: clip(node.context, 120), url: node.targetUrl ?? null, summary: clip(node.description, SUMMARY_CHARS) }
          : { name: clip(node.name, 120), url: node.detailsUrl ?? null, summary: clip(node.summary || node.title, SUMMARY_CHARS) },
      );
  }
  return checks;
}

const prProblem = (item, at) => {
  if (item.checks?.state === "fail" || item.checks?.failed > 0) return "its checks are failing";
  if (item.reviewDecision === "CHANGES_REQUESTED") return "changes were requested";
  if (item.mergeable === "CONFLICTING") return "it has merge conflicts";
  const idle = Math.floor((at - Date.parse(item.updatedAt)) / DAY_MS);
  return idle >= STALE_PR_DAYS ? `no update for ${idle} days` : null;
};

const reviewProblem = (item, at) => {
  const waiting = Math.floor((at - Date.parse(item.updatedAt)) / DAY_MS);
  return waiting >= REVIEW_WAIT_DAYS ? `your review has been waiting ${waiting} day${waiting === 1 ? "" : "s"}` : null;
};

/**
 * What is worth a look in a Project's repository this morning, read through `gh` and the host's PR list: a failing
 * default branch with the failed log's tail, the owner's PRs and review requests that need attention, and issues
 * assigned to them. Every read that fails (no gh, no remote, rate limit) leaves its signals out; `collect` never throws.
 */
function createScoutSignals({ exec = scheduled(defaultExec), env = process.env, now = Date.now, pullRequests = async () => [], issues = null }) {
  const gh = async (cwd, args) => (await exec("gh", args, ghOptions(cwd, env))).stdout;

  async function failedLog(cwd, runId) {
    try {
      return logTail(await gh(cwd, ["run", "view", runId, "--log-failed"])) || null;
    } catch {
      return null;
    }
  }

  async function ci(projectPath) {
    try {
      const data = JSON.parse(await gh(projectPath, ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=${CI_QUERY}`])).data;
      const branch = data?.repository?.defaultBranchRef;
      const commit = branch?.target;
      if (!FAILING_STATE.has(commit?.statusCheckRollup?.state)) return [];
      const checks = failingChecks(commit.statusCheckRollup);
      const tried = new Set();
      for (const check of checks) {
        if (tried.size >= LOGS_MAX) break;
        const runId = RUN_ID.exec(check.url ?? "")?.[1];
        if (!runId || tried.has(runId)) continue;
        tried.add(runId);
        const log = await failedLog(projectPath, runId);
        if (log) check.log = log;
      }
      return [{ kind: "ci", branch: branch.name, since: commit.committedDate ?? null, url: commit.url ?? null, checks }];
    } catch {
      return [];
    }
  }

  async function prs(projectPath) {
    try {
      const at = now();
      const found = [];
      for (const item of await pullRequests()) {
        if (item.state !== "OPEN" || !item.projects?.some((project) => project.path === projectPath)) continue;
        const base = { number: item.number, title: item.title, url: item.url };
        if (item.authored && !item.isDraft) {
          const problem = prProblem(item, at);
          if (problem) found.push({ kind: "pr", ...base, problem });
        } else if (item.reviewRequested && !item.authored) {
          const problem = reviewProblem(item, at);
          if (problem) found.push({ kind: "review", ...base, problem });
        }
      }
      return found;
    } catch {
      return [];
    }
  }

  async function assigned(projectPath) {
    try {
      const { issues: found = [] } = (await issues?.list(projectPath, "assignee:@me")) ?? {};
      return found.slice(0, ISSUES_MAX).map((issue) => ({ kind: "issue", number: issue.number, title: issue.title, url: issue.url }));
    } catch {
      return [];
    }
  }

  return { collect: async (projectPath) => (await Promise.all([ci(projectPath), prs(projectPath), assigned(projectPath)])).flat() };
}

module.exports = { createScoutSignals };
