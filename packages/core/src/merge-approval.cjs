const { randomUUID } = require("node:crypto");
const { isTurnEnd } = require("@milagre/shared/agent-runs");
const { z } = require("zod");
const { readPullRequestState } = require("./pull-request.cjs");
const { mergeWatchedPullRequest, parsePullRequestUrl, readPullRequestSnapshot, readyToMerge } = require("./routines/pull-request-watch.cjs");

function createMergeApproval({
  chatWorktrees,
  chats,
  agents,
  branch = (cwd, mergeUrl) => readPullRequestState(cwd, undefined, { mergeUrl }),
  read = readPullRequestSnapshot,
  merge = mergeWatchedPullRequest,
}) {
  const pending = new Map();
  const stopping = new Set();

  async function request(chatId, url, requestId) {
    const startedAt = chats.runs[chatId]?.startedAt;
    const active = () => pending.get(chatId) === requestId && startedAt != null && chats.runs[chatId]?.startedAt === startedAt && agents.isTurnActive(chatId);
    if (!active() || chats.activeTurn(chatId)?.guard?.runner) throw new Error("Request merge approval from the active Chat working on this PR.");
    const target = parsePullRequestUrl(url);
    if (!target || !Number.isSafeInteger(target.number)) throw new Error("Use the full GitHub pull request URL.");
    const roots = await chatWorktrees(chatId);
    const matches = await Promise.all(roots.map(({ path }) => branch(path, url)));
    const pr = matches.find((match) => match.pr?.url === url)?.pr;
    if (pr?.state !== "OPEN" || pr.isDraft !== false) throw new Error("This URL must be an open, non-draft PR for a branch in this Chat.");
    const snapshot = await read(target, { confirming: true });
    if (!readyToMerge(snapshot)) throw new Error("Resolve pending checks, reviews and conflicts before asking to merge.");
    if (!active()) throw new Error("The turn changed. Do not merge.");
    const decision = await agents.askApproval(
      chatId,
      {
        requestId,
        kind: "merge",
        tool: "Merge approval",
        title: `Merge ${target.repo.replace(/^github\.com\//, "")}#${target.number} into ${snapshot.baseRef}?`,
        description: `${pr.title} · Squash ${snapshot.headOid.slice(0, 7)}`,
        allowForChat: false,
      },
      { everyMode: true },
    );
    if (decision !== "allow") return "Merge not approved. Leave the PR open. Do not merge or ask again unless the owner requests it.";
    const fresh = await read(target, { confirming: true });
    if (!readyToMerge(fresh) || fresh.headOid !== snapshot.headOid || fresh.baseRef !== snapshot.baseRef || !active())
      throw new Error("The PR or turn changed. Do not merge. Review the PR and request fresh approval when it is ready.");
    try {
      await merge({ ...target, head: snapshot.headOid });
    } catch (error) {
      throw new Error(`Merge unconfirmed. Check GitHub before requesting a new approval. Do not retry the merge directly. ${error.message}`, { cause: error });
    }
    return `The owner approved and GitHub merged ${url}. Report the merge. Only name the destination branch if you verify it on GitHub. Do not merge again.`;
  }

  const tool = (chatId) => ({
    name: "request_merge_approval",
    description:
      "Pass the full pull request link as url only when the owner's approval is the last step for this Chat's ready GitHub PR. Waits for the owner in Chat and squash merges the approved commit if still ready. Never merge separately.",
    input: {
      url: z
        .string()
        .regex(/^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/)
        .describe("Full GitHub PR URL, e.g. https://github.com/owner/repo/pull/42"),
    },
    readOnly: false,
    async run({ url }) {
      if (stopping.has(chatId)) throw new Error("This turn is stopping. Do not merge.");
      if (pending.has(chatId)) throw new Error("This Chat already has a merge request in progress.");
      const requestId = `merge:${randomUUID()}`;
      pending.set(chatId, requestId);
      try {
        return await request(chatId, url, requestId);
      } finally {
        if (pending.get(chatId) === requestId) pending.delete(chatId);
      }
    },
  });
  return {
    tool,
    isRequest: (id) => typeof id === "string" && id.startsWith("merge:"),
    cancel(chatId) {
      if (chats.runs[chatId]) stopping.add(chatId);
      pending.delete(chatId);
    },
    observe(chatId, event) {
      if (!isTurnEnd(event)) return;
      stopping.delete(chatId);
      pending.delete(chatId);
    },
    respond(chatId, requestId, decision) {
      if (pending.get(chatId) !== requestId || (decision !== "approve-merge" && decision !== "deny")) return false;
      return agents.respondToPermission(chatId, requestId, decision === "approve-merge" ? "allow" : "deny");
    },
  };
}

module.exports = { createMergeApproval };
