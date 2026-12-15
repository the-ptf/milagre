const { projectOfKey } = require("@milagre/shared/agent-runs");
const { chatStatus, pullRequestDetail } = require("./task-status.cjs");

const PULL_REQUESTS_MS = 1200;

const chatTitle = (session) => String(session.title || session.generatedTitle || session.summary?.titleLine || "Chat").slice(0, 80);

/** The Chats working or waiting on the owner right now, outside Angelo's tasks and its own Chats, the ones that need them first. */
function liveChats({ busy, runs, sessionOf, projectName }) {
  const chats = [];
  for (const key of busy) {
    const session = sessionOf(key);
    if (!session || session.archived || session.orchestrator?.taskId) continue;
    chats.push({ title: chatTitle(session), project: projectName(projectOfKey(key)), status: chatStatus(session, runs[key], true) });
  }
  const needsYou = (chat) => (chat.status.startsWith("needs you") ? 0 : 1);
  return chats.toSorted((a, b) => needsYou(a) - needsYou(b));
}

/**
 * Open pull requests in the owner's Projects, newest first, each with what stands between it and merging. Null when
 * the list isn't known: no answer, or a read that failed, which can come back with no items and only `errors`.
 */
function openPullRequests(list) {
  if (!Array.isArray(list?.items) || (Array.isArray(list.errors) && list.errors.length)) return null;
  const items = list.items
    .filter((item) => item.state === "OPEN")
    .toSorted((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
    .map((item) => ({
      repo: item.repo,
      title: String(item.title ?? "").slice(0, 100),
      status: [pullRequestDetail(item.url, new Map([[item.url, item]])), item.reviewRequested && "their review is requested", item.authored && "theirs"]
        .filter(Boolean)
        .join(", "),
    }));
  return { total: items.length, items };
}

/**
 * What a call's first reply reads beyond Angelo's tasks: this computer's running Chats and the Pull requests page's
 * open PRs, from its cache when it has one. Missing PRs never hold back the Chats.
 */
async function readBoard({ busy, runs = {}, sessionOf, projectName, pullRequests, withTimeout }) {
  const list = pullRequests ? await withTimeout(pullRequests(), PULL_REQUESTS_MS).catch(() => null) : null;
  return { chats: liveChats({ busy, runs, sessionOf, projectName }), pullRequests: openPullRequests(list) };
}

module.exports = { readBoard, liveChats, openPullRequests };
