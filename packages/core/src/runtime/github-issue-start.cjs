const { branchSlug } = require("@milagre/shared/branch-policy");
const { githubIssueContext, githubIssueFirstMessage, githubIssueKey, githubIssuePrompt, githubIssueRequest } = require("@milagre/shared/github-issue");
const { isLinkScopeKey, scopeFromKey } = require("@milagre/shared/chat-scopes");
const { createGithubIssues } = require("../github-issues.cjs");

const shared = new WeakMap();
const HIDDEN = new Set(["no-github", "issues-off"]);

/** One GitHub issue reader per runtime: `options.githubIssues` in tests, the host's `gh` otherwise. */
function githubIssuesFor(options) {
  if (options.githubIssues) return options.githubIssues;
  if (!shared.has(options)) shared.set(options, createGithubIssues());
  return shared.get(options);
}

async function listLinkIssues(issues, paths, query, options) {
  const lists = await Promise.all(paths.map((projectPath) => issues.list(projectPath, query, options)));
  const found = lists.filter((list) => !list.error);
  if (!found.length)
    return lists.find((list) => !HIDDEN.has(list.code)) ?? lists[0] ?? { error: "No Project of this Link has a GitHub remote.", code: "no-github" };
  const seen = new Set();
  const all = found.flatMap((list) => list.issues).filter((issue) => !seen.has(githubIssueKey(issue)) && seen.add(githubIssueKey(issue)));
  return { repo: found[0].repo, issues: all };
}

function registerGithubIssues({ commands, options, states, linkStore, linkMembers, environmentReady }) {
  const issues = githubIssuesFor(options);
  commands.handle("github:issues", async (_event, value) => {
    const projectPath = value?.projectPath;
    const link = typeof projectPath === "string" && isLinkScopeKey(projectPath) ? scopeFromKey(projectPath).linkId : null;
    if (typeof projectPath !== "string" || (link ? !linkStore.has(link) : !states.has(projectPath)))
      throw new Error("Open the Project before listing its issues.");
    const members = link ? await linkMembers(link) : null;
    await environmentReady;
    const fresh = { fresh: value?.fresh === true };
    return members ? listLinkIssues(issues, members, value?.query, fresh) : issues.list(projectPath, value?.query, fresh);
  });
}

/** The first message of a Chat started from a GitHub issue, read fresh from GitHub; the text sent stands when gh can't answer. */
async function githubIssueMessage(options, rest, request, cwd = rest.projectPath) {
  const ask = githubIssueRequest(request);
  if (!ask) throw new Error("That GitHub issue isn't valid.");
  const issue = await githubIssuesFor(options)
    .readIssue(cwd, ask)
    .catch((error) => {
      console.warn(`Milagre couldn't read ${ask.repo}#${ask.number} for its card:`, error.message);
      return null;
    });
  if (!issue) return { ...rest, context: undefined };
  const files = Array.isArray(rest.files) ? rest.files : [];
  return {
    ...rest,
    body: githubIssueFirstMessage(issue, ask.note),
    prompt: githubIssuePrompt(issue, ask.note) + (files.length ? `\n\nAttached files:\n${files.join("\n")}` : ""),
    context: githubIssueContext(issue, ask.note),
  };
}

/** What a Worktree started from a GitHub issue is named after; throws, with what to do, when gh can't read it. */
async function githubWorktreeIssue(options, projectPath, request) {
  const ask = githubIssueRequest(request);
  if (!ask) throw new Error("That GitHub issue isn't valid.");
  const issue = await githubIssuesFor(options).readIssue(projectPath, ask, { thread: false });
  return { title: issue.title, ticket: String(issue.number), branch: `${issue.number}-${branchSlug(issue.title)}` };
}

module.exports = { registerGithubIssues, githubIssueMessage, githubWorktreeIssue };
